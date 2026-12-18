import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Roadlog's navigation engine for the iPhone app, written in Swift. It follows the web app's engine
/// (js/nav/*, js/routing.js, js/tracker.js, js/reports.js) rule for rule; the test suite runs both
/// on the same drives and checks they agree.
///
/// One drive at a time. Use from one thread (the app uses the main actor).
public final class Engine {
    private let client: RoutingClient
    /// The route service's answers since the last planRoutes (planning and reroutes only), for drive recordings.
    public let responseLog: ResponseLog
    private let defaults: UserDefaults
    private var lastSet: RouteSet?
    private var drive: Drive?

    private final class Drive {
        var route: Route
        let destName: String
        let nav: Navigator
        let guide = Guidance()
        let camera = DriveCamera()
        let glide = Glide()
        let speed = SpeedWatch()
        let tracker: Tracker
        let reports: Reports
        var alerted = Set<String>()
        var last: NavSnapshot?
        init(route: Route, destName: String, nav: Navigator, tracker: Tracker, reports: Reports) {
            self.route = route; self.destName = destName; self.nav = nav; self.tracker = tracker; self.reports = reports
        }
    }

    public init(session: URLSession = .shared, defaults: UserDefaults = .standard) {
        let log = ResponseLog(); responseLog = log
        var c = RoutingClient(session: session); c.log = log
        client = c; self.defaults = defaults
    }

    static func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }

    // MARK: Routing (js/routing.js)

    /// One retry on network trouble, like routing.routes().
    func routes(_ q: RouteRequest, tries: Int = 2) async throws -> RouteSet {
        var err: Error = RoutingError("network", "Could not reach the routing service")
        for i in 0..<tries {
            do { return try await client.route(q) } catch let e as RoutingError {
                err = e
                if !["network", "timeout"].contains(e.code) || i == tries - 1 { break }
                try? await Task.sleep(nanoseconds: 800_000_000)
            }
        }
        throw err
    }

    func rerouteRoutes(from: [Double], to: [Double], heading: Double?, stops: [[Double]], avoid: [String]) async throws -> RouteSet {
        do { return try await routes(RouteRequest(origin: from, destination: to, stops: stops, alternatives: true, heading: heading, avoid: avoid), tries: 1) }
        catch let e as RoutingError where e.code == "no_route" && heading?.isFinite == true {
            return try await routes(RouteRequest(origin: from, destination: to, stops: stops, alternatives: true, avoid: avoid), tries: 1)
        }
    }

    /// Marks the fastest and the shortest route (ties go to the earlier route).
    static func labelRoutes(_ set: inout RouteSet) {
        for i in set.routes.indices { set.routes[i].labels = [] }
        guard !set.routes.isEmpty else { return }
        func pick(_ v: (Route) -> Double) -> Int { var b = 0; for i in set.routes.indices where v(set.routes[i]) < v(set.routes[b]) { b = i }; return b }
        set.routes[pick(\.durationS)].labels.append("fastest")
        if set.routes.count > 1 { set.routes[pick(\.distanceM)].labels.append("shortest") }
    }

    static func slim(_ r: Route) -> PlannedRoute {
        PlannedRoute(distanceM: r.distanceM, durationS: r.durationS, summary: r.summary, provider: r.provider, trafficAware: r.trafficAware,
                     geometry: r.geometry, stops: r.stops, labels: r.labels, roundTrip: r.roundTrip,
                     steps: r.steps.map { RouteStep(type: $0.type, modifier: $0.modifier, name: $0.name, atM: $0.atM, lanes: $0.lanes, text: Wording.stepText($0)) })
    }

    // MARK: Public API

    /// Routes from `from` to `to` ([lat, lon]). Live traffic when a Mapbox token is set, else OSRM.
    /// A round trip goes to `to` (after any stops) and back to `from`. Throws RoutingError.
    public func planRoutes(from: [Double], to: [Double], stops: [[Double]] = [], avoid: [String] = [], roundTrip: Bool = false, heading: Double? = nil) async throws -> RoutePlan {
        responseLog.reset(); responseLog.capture(true)
        defer { responseLog.capture(false) }
        var set: RouteSet
        if roundTrip {
            let all = stops + [to]
            guard all.count <= Config.maxStops else { throw RoutingError("too_many_stops", "A round trip can have at most \(Config.maxStops - 1) stops") }
            set = try await routes(RouteRequest(origin: from, destination: from, stops: all, alternatives: true, avoid: avoid))
            set.roundTrip = true
            for i in set.routes.indices { set.routes[i].roundTrip = true }
        } else {
            set = try await routes(RouteRequest(origin: from, destination: to, stops: stops, alternatives: true, heading: heading, avoid: avoid))
        }
        Self.labelRoutes(&set)
        lastSet = set
        return RoutePlan(routes: set.routes.map(Self.slim))
    }

    @discardableResult
    public func startDrive(routeIndex: Int = 0, destinationName: String) throws -> PlannedRoute {
        guard let set = lastSet, set.routes.indices.contains(routeIndex) else { throw RoutingError("invalid", "No planned route") }
        let route = set.routes[routeIndex]
        drive = Drive(route: route, destName: destinationName, nav: try Navigator(route: route), tracker: Tracker(startT: Self.nowMs()), reports: Reports(defaults: defaults))
        drive!.glide.setRoute(drive!.nav.route)
        return Self.slim(route)
    }

    /// Feed one GPS fix. Returns what the screen and voice need, or nil when no drive is running.
    public func update(_ fix: Fix) -> DriveUpdate? {
        guard let d = drive else { return nil }
        let now = fix.t.isFinite ? fix.t : Self.nowMs()
        let f = NavFix(lat: fix.lat, lon: fix.lon, acc: fix.acc, speed: fix.speed.flatMap { $0 >= 0 ? $0 : nil }, heading: fix.heading.flatMap { $0 >= 0 ? $0 : nil }, t: fix.t)
        d.tracker.push(f)
        let st = d.nav.update(f, nowMs: now)
        let g = d.guide.update(st, speedMps: f.speed)
        let say = [Wording.cueText(g.cue, d.destName)].filter { !$0.isEmpty }
        d.last = st
        let limit = st.alongM.isFinite ? d.nav.route.limitAt(st.alongM) : nil
        let over = d.speed.update(speedMs: f.speed, limitMph: limit, gpsOk: st.gps == "ok", t: now).over
        var alerts: [ReportAlert] = []
        if st.gps == "ok" && st.alongM.isFinite {
            for a in Reports.ahead(route: d.nav.route, alongM: st.alongM, reports: d.reports.active(), maxM: 800) where !d.alerted.contains(a.report.id) {
                d.alerted.insert(a.report.id)
                alerts.append(ReportAlert(type: a.report.type, label: ReportType(rawValue: a.report.type)?.label ?? a.report.type, aheadM: jsRound(a.aheadM)))
                break
            }
        }
        let step = st.step.map { NavStep(type: $0.type, modifier: $0.modifier, name: $0.name, lanes: $0.lanes, text: Wording.stepText($0, d.destName)) }
        let state = NavState(gps: st.gps, routeState: st.routeState, alongM: st.alongM, remainingM: st.remainingM, remainingS: st.remainingS,
                             arrived: st.arrived, reroute: st.reroute != nil, stopsPassed: st.stopsPassed, stepIndex: st.stepIndex,
                             toManeuverM: st.toManeuverM, step: step, etaMs: st.etaMs, snapped: st.snapped)
        d.glide.fix(lat: f.lat, lon: f.lon, speedMps: f.speed, t: now, alongM: st.gps == "ok" && st.routeState == "on_route" ? st.alongM : nil)
        let g0 = d.nav.route.geometry, si = min(max(0, st.segIndex), g0.count - 2)
        let camera = d.camera.update(speedMps: f.speed, heading: f.heading, toManeuverM: st.toManeuverM, stepType: st.step?.type, modifier: st.step?.modifier,
                                     routeBearing: Geo.bearing(g0[si], g0[si + 1]), t: now)
        return DriveUpdate(state: state, say: say, limitMph: limit, over: over, alerts: alerts, summary: d.tracker.summary(now), camera: camera)
    }

    /// New route from here to the same destination, keeping the stops not yet reached and the avoid choices.
    public func reroute(from: [Double], heading: Double?) async throws -> PlannedRoute? {
        guard let d = drive else { return nil }
        let passed = d.last?.stopsPassed ?? 0
        let stops = Array(d.route.stops.dropFirst(max(0, min(passed, d.route.stops.count))))
        responseLog.capture(true)
        defer { responseLog.capture(false) }
        let set = try await rerouteRoutes(from: from, to: d.route.geometry[d.route.geometry.count - 1], heading: heading, stops: stops, avoid: d.route.avoidRequested)
        guard drive === d, let r = set.routes.first else { return nil }
        d.route = r
        try d.nav.setRoute(r)
        d.guide.reset()
        d.glide.setRoute(d.nav.route)
        return Self.slim(r)
    }

    /// Where to draw the car at time t (ms since 1970), gliding between fixes.
    public func carAt(_ t: Double) -> CarPosition? { drive?.glide.at(t) }

    @discardableResult public func endDrive() -> TripSummary? {
        defer { drive = nil }
        return drive?.tracker.summary(Self.nowMs())
    }

    public func addReport(_ type: ReportType, lat: Double, lon: Double, heading: Double? = nil) -> AddReportResult {
        Reports(defaults: defaults).add(type: type.rawValue, lat: lat, lon: lon, heading: heading)
    }
    public func activeReports() -> [Report] { Reports(defaults: defaults).active() }

    // MARK: Search along the route and leave-by planner (js/nav/along.js, js/nav/leaveby.js)

    /// The route being driven, or else the planned route routeIndex.
    private func routeFor(_ routeIndex: Int) -> Route? {
        if let d = drive { return d.route }
        guard let set = lastSet, set.routes.indices.contains(routeIndex) else { return nil }
        return set.routes[routeIndex]
    }
    /// How far along the drive's route the car is now (0 before a drive).
    public var alongNowM: Double { let a = drive?.last?.alongM ?? 0; return a.isFinite ? a : 0 }

    public func corridorAhead(routeIndex: Int = 0, fromM: Double, aheadM: Double = Along.aheadM, sampleM: Double = Along.sampleM) -> [[Double]] {
        guard let r = routeFor(routeIndex) else { return [] }
        return Along.corridor(r, fromM: fromM, aheadM: aheadM, sampleM: sampleM)
    }
    public func placesAlongRoute(routeIndex: Int = 0, _ places: [Place], fromM: Double, bufferM: Double = Along.bufferM, aheadM: Double = Along.aheadM) -> [PlaceAlong] {
        guard let r = routeFor(routeIndex) else { return [] }
        return Along.placesAlong(r, places, fromM: fromM, bufferM: bufferM, aheadM: aheadM)
    }
    public func stopsWithPlace(routeIndex: Int = 0, fromM: Double, lat: Double, lon: Double, alongM: Double) -> StopsWithPlace? {
        guard let r = routeFor(routeIndex) else { return nil }
        return Along.stopsWithPlace(r, fromM: fromM, lat: lat, lon: lon, alongM: alongM)
    }

    /// Real added time for the first few places: one route without a new stop, then one per place with
    /// it put in road order, one request at a time. Cheapest first; failed ones last with their error.
    public func addedTimes(routeIndex: Int = 0, from origin: [Double], heading: Double? = nil, places: [PlaceAlong], fromM: Double) async throws -> (base: Route, results: [AlongResult]) {
        guard let r = routeFor(routeIndex), let dest = r.geometry.last else { throw RoutingError("invalid", "No route") }
        let now = Self.nowMs()
        let remaining = Along.remainingStops(r, fromM: fromM).map { $0.stop }
        guard let base = try await routes(RouteRequest(origin: origin, destination: dest, stops: remaining, alternatives: false, heading: heading, avoid: r.avoidRequested)).routes.first
        else { throw RoutingError("no_route", "No route") }
        var out: [AlongResult] = []
        for p in places.prefix(Along.maxDetours) {
            try Task.checkCancellation()
            let plan = Along.stopsWithPlace(r, fromM: fromM, lat: p.place.lat, lon: p.place.lon, alongM: p.alongM)
            do {
                let w = try await routes(RouteRequest(origin: origin, destination: dest, stops: plan.stops, alternatives: false, heading: heading, avoid: r.avoidRequested))
                guard let wr = w.routes.first else { throw RoutingError("no_route", "No route") }
                out.append(AlongResult(place: p, plan: plan, cost: Along.detourCost(base: base, withStop: wr, now: now)))
            } catch let e as RoutingError {
                if e.code == "aborted" { throw e }
                out.append(AlongResult(place: p, plan: plan, cost: nil, error: e.code))
            }
        }
        out.sort { a, b in
            if (a.error == nil) != (b.error == nil) { return a.error == nil }
            let x = a.cost?.addedS ?? 0, y = b.cost?.addedS ?? 0
            return x != y ? x < y : a.place.aheadM < b.place.aheadM
        }
        return (base, out)
    }

    public static func planLeave(arriveBy: Double, routeS: Double, forecast: Bool = false, personal: PersonalEstimate? = nil) throws -> LeavePlan {
        try LeaveBy.planLeave(arriveBy: arriveBy, routeS: routeS, forecast: forecast, personal: personal)
    }
    public static func planArrive(departAt: Double, routeS: Double, forecast: Bool = false, personal: PersonalEstimate? = nil) throws -> LeavePlan {
        try LeaveBy.planArrive(departAt: departAt, routeS: routeS, forecast: forecast, personal: personal)
    }

    /// Arrive by a time (ms): plans with a traffic forecast for the first-guess departure when traffic is
    /// set up, else the plain route time. personal(departure ms, routeS) gives your own usual time or nil.
    public func leaveBy(arriveBy: Double, from origin: [Double], to destination: [Double], stops: [[Double]] = [], avoid: [String] = [],
                        personal: @escaping @Sendable (Double, Double) -> PersonalEstimate? = { _, _ in nil }) async throws -> LeavePlan {
        let now = Self.nowMs()
        guard let first = try await routes(RouteRequest(origin: origin, destination: destination, stops: stops, alternatives: false, avoid: avoid)).routes.first
        else { throw RoutingError("no_route", "No route") }
        var routeS = first.durationS, forecast = false
        let guess = arriveBy - first.durationS * 1000
        if first.trafficAware && guess - now >= LeaveBy.minLeadS * 1000 {
            if let set = try? await routes(RouteRequest(origin: origin, destination: destination, stops: stops, alternatives: false, avoid: avoid, departAt: guess)),
               set.departAt == guess, let f = set.routes.first { routeS = f.durationS; forecast = true }
        }
        var plan = try LeaveBy.planLeave(arriveBy: arriveBy, routeS: routeS, forecast: forecast, personal: personal(guess, routeS))
        plan.late = (plan.latestLeaveAt ?? 0) < LeaveBy.floorMin(now)
        plan.tight = (plan.leaveAt ?? 0) < LeaveBy.floorMin(now)
        return plan
    }

    /// Leave at a time (ms): arrival estimate, with a traffic forecast for that departure when traffic
    /// is set up and the time is at least a minute away.
    public func arriveFrom(departAt: Double, from origin: [Double], to destination: [Double], stops: [[Double]] = [], avoid: [String] = [],
                           personal: @escaping @Sendable (Double, Double) -> PersonalEstimate? = { _, _ in nil }) async throws -> LeavePlan {
        let ahead = departAt - Self.nowMs() >= LeaveBy.minLeadS * 1000
        let set = try await routes(RouteRequest(origin: origin, destination: destination, stops: stops, alternatives: false, avoid: avoid, departAt: ahead ? departAt : nil))
        guard let r = set.routes.first else { throw RoutingError("no_route", "No route") }
        return try LeaveBy.planArrive(departAt: departAt, routeS: r.durationS, forecast: ahead && set.departAt == departAt, personal: personal(departAt, r.durationS))
    }
}
