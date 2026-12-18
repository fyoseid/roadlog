import SwiftUI
import MapKit
import RoadlogKit

/// App state and drive loop. Every GPS fix goes through the navigation engine (RoadlogKit.Engine), which
/// decides progress, rerouting, arrival, spoken cues, speed-limit warnings and report alerts.
@MainActor
final class AppModel: ObservableObject {
    enum Mode: Equatable { case browse, preview, driving, arrived }

    @Published var mode: Mode = .browse
    @Published var query = ""
    @Published var results: [MKMapItem] = []
    @Published var destination: MKMapItem?
    @Published var routes: [PlannedRoute] = []
    @Published var selected = 0
    @Published var roundTrip = false
    @Published var planning = false
    @Published var message: String?
    @Published var drive: DriveUpdate?
    @Published var activeRoute: PlannedRoute?
    @Published var banner: String?
    @Published var reports: [Report] = []
    @Published var lastTrip: Trip?
    @Published var isDemo = false
    @Published var muted = false { didSet { speech.muted = muted; if muted { speech.stop() } } }
    @Published var camera: MapCameraPosition = .userLocation(fallback: .automatic)
    // Stops on the way, in driving order (added from "Find a stop").
    @Published var stops: [StopPlace] = []
    // Find a stop along the route (build-order step 6)
    @Published var alongCategory: StopCategory = .gas
    @Published var alongOptions: [AlongOption] = []
    @Published var alongBusy = false
    @Published var alongNote: String?
    // Plan a time (build-order step 7)
    @Published var timeMode: TimeMode = .arriveBy
    @Published var timeDate = Date().addingTimeInterval(3600)
    @Published var timePlan: LeavePlan?
    @Published var timeBusy = false
    @Published var timeNote: String?
    // Where you left the car (step 8)
    @Published var parked: ParkedCar?
    // Drive recorder (step 2): saves real drives so they can be replayed in the tests.
    @Published var recordDrives = UserDefaults.standard.bool(forKey: "roadlog.recordDrives") {
        didSet { UserDefaults.standard.set(recordDrives, forKey: "roadlog.recordDrives") }
    }
    @Published var recordedDrives: [URL] = []
    private var recording: DriveRecording?
    private var plannedFrom: [Double]?
    private let parkedStore = ParkedCarStore()

    let location = LocationService()
    let speech = SpeechService()
    let trips = TripStore()
    let liveActivity = LiveActivityService()
    private var engine: Engine? = Engine()
    private var rerouting = false
    private var lastRerouteAt = Date.distantPast
    private var driveStart = Date()
    private var demoTimer: Timer?
    private var bannerTask: Task<Void, Never>?

    init() {
        location.onFix = { [weak self] fix in Task { @MainActor in self?.handleFix(fix, fromDemo: false) } }
        location.start()
        refreshReports()
        parked = parkedStore.load()
        refreshRecordings()
        liveActivity.endStale()
    }

    private var liveDestinationName: String { roundTrip ? "your start" : (destination?.name ?? "your destination") }

    var route: PlannedRoute? { routes.indices.contains(selected) ? routes[selected] : nil }
    var history: DestinationHistory? {
        guard let c = destination?.placemark.coordinate else { return nil }
        return trips.history(lat: c.latitude, lon: c.longitude)
    }

    // MARK: Search

    func search() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { results = []; return }
        let req = MKLocalSearch.Request()
        req.naturalLanguageQuery = q
        if let here = location.last?.coordinate { req.region = MKCoordinateRegion(center: here, latitudinalMeters: 40_000, longitudinalMeters: 40_000) }
        do { results = try await MKLocalSearch(request: req).start().mapItems }
        catch { results = []; message = "Search isn't available right now." }
    }

    // MARK: Route preview

    func choose(_ item: MKMapItem) async {
        destination = item; results = []; mode = .preview; stops = []; resetTools()
        await plan()
    }

    func plan() async {
        guard let engine, let dest = destination?.placemark.coordinate else { return }
        guard let here = location.last?.coordinate else { message = "Waiting for your location…"; return }
        planning = true; routes = []; selected = 0; message = nil; resetTools()
        plannedFrom = [here.latitude, here.longitude]
        defer { planning = false }
        do {
            let plan = try await engine.planRoutes(from: [here.latitude, here.longitude], to: [dest.latitude, dest.longitude],
                                                   stops: stops.map { [$0.lat, $0.lon] }, roundTrip: roundTrip)
            routes = plan.routes
            if let r = route { fit(r) }
        } catch let e as RoutingError where e.code == "no_route" {
            message = "No driving route found to this place."
        } catch {
            message = "The route service isn't reachable right now."
        }
    }

    func cancelPreview() { mode = .browse; destination = nil; routes = []; stops = []; resetTools(); message = nil; camera = .userLocation(fallback: .automatic) }

    // MARK: Find a stop along the route (engine: RoadlogKit Along; places: Apple's search, free)

    func resetTools() { alongOptions = []; alongNote = nil; timePlan = nil; timeNote = nil }

    func removeStop(_ s: StopPlace) { stops.removeAll { $0.id == s.id }; Task { await plan() } }

    /// Searches Apple's map data around the road ahead (one search every ~6 km, up to 40 km), keeps the
    /// places close to the route, then asks the route service what each of the nearest five really adds.
    func findAlong() async {
        guard let engine, let r = route else { return }
        guard let here = location.last?.coordinate else { alongNote = "Waiting for your location…"; return }
        if stops.count >= Config.maxStops - (roundTrip ? 1 : 0) { alongNote = "Remove a stop to add another."; return }
        alongBusy = true; alongOptions = []; alongNote = nil
        defer { alongBusy = false }
        let cat = alongCategory
        let pts = engine.corridorAhead(routeIndex: selected, fromM: 0, aheadM: Along.aheadM, sampleM: Along.sampleM)
        var centers = stride(from: 0, to: pts.count, by: 12).map { pts[$0] }
        if let last = pts.last, centers.last != last { centers.append(last) }
        var places: [Place] = [], seen = Set<String>()
        for c in centers.prefix(8) {
            let req = MKLocalPointsOfInterestRequest(center: CLLocationCoordinate2D(latitude: c[0], longitude: c[1]), radius: 3500)
            req.pointOfInterestFilter = MKPointOfInterestFilter(including: cat.poi)
            guard let items = try? await MKLocalSearch(request: req).start().mapItems else { continue }
            for item in items {
                let co = item.placemark.coordinate, name = item.name ?? cat.label
                let id = "\(name)|\(String(format: "%.5f,%.5f", co.latitude, co.longitude))"
                if seen.insert(id).inserted { places.append(Place(id: id, name: name, lat: co.latitude, lon: co.longitude, category: cat.label, address: item.placemark.title)) }
            }
        }
        var near = engine.placesAlongRoute(routeIndex: selected, places, fromM: 0)
        // A round trip takes extra stops only on the way out, before the turnaround.
        if roundTrip, let turn = r.stops.indices.last {
            near = near.filter { (engine.stopsWithPlace(routeIndex: selected, fromM: 0, lat: $0.place.lat, lon: $0.place.lon, alongM: $0.alongM)?.insertAt ?? turn + 1) <= turn }
        }
        guard !near.isEmpty else { alongNote = "No \(cat.label.lowercased()) found near the road ahead."; return }
        do {
            let (_, results) = try await engine.addedTimes(routeIndex: selected, from: [here.latitude, here.longitude], places: Array(near.prefix(Along.maxDetours)), fromM: 0)
            alongOptions = results.map { AlongOption(result: $0) }
        } catch {
            alongNote = "The route service isn't reachable right now."
        }
    }

    /// Adds the stop where the engine put it in road order, then plans the route again with it.
    func addStop(_ o: AlongOption) async {
        guard o.error == nil else { return }
        let at = min(max(0, o.insertAt), stops.count)
        stops.insert(StopPlace(name: o.name, lat: o.lat, lon: o.lon), at: at)
        await plan()
    }

    // MARK: Plan a time (engine: RoadlogKit LeaveBy)

    func planTime() async {
        guard let engine, let dest = destination?.placemark.coordinate else { return }
        guard let here = location.last?.coordinate else { timeNote = "Waiting for your location…"; return }
        let when = timeDate.timeIntervalSince1970 * 1000
        guard when > Date().timeIntervalSince1970 * 1000 else { timeNote = "Pick a time in the future."; return }
        timeBusy = true; timePlan = nil; timeNote = nil
        defer { timeBusy = false }
        // Your own trips count only for a plain one-way drive to this place.
        let past = roundTrip || !stops.isEmpty ? [] : trips.pastTrips(lat: dest.latitude, lon: dest.longitude)
        let personal: @Sendable (Double, Double) -> PersonalEstimate? = { ms, _ in LeaveBy.predict(past, when: Date(timeIntervalSince1970: ms / 1000)) }
        let target = roundTrip ? [here.latitude, here.longitude] : [dest.latitude, dest.longitude]
        var via = stops.map { [$0.lat, $0.lon] }
        if roundTrip { via.append([dest.latitude, dest.longitude]) }
        do {
            timePlan = timeMode == .arriveBy
                ? try await engine.leaveBy(arriveBy: when, from: [here.latitude, here.longitude], to: target, stops: via, personal: personal)
                : try await engine.arriveFrom(departAt: when, from: [here.latitude, here.longitude], to: target, stops: via, personal: personal)
        } catch {
            timeNote = "Couldn't work out an estimate right now."
        }
    }

    // MARK: Driving

    func start(demo: Bool = false) {
        guard let engine, route != nil else { return }
        do {
            activeRoute = try engine.startDrive(routeIndex: selected, destinationName: roundTrip ? "your start" : (destination?.name ?? "your destination"))
        } catch { message = "Couldn't start: \(error)"; return }
        isDemo = demo; drive = nil; driveStart = Date(); mode = .driving
        recording = nil
        if recordDrives, !demo, let from = plannedFrom, let d = destination?.placemark.coordinate {
            recording = DriveRecording(startedAt: Date().timeIntervalSince1970 * 1000, traffic: RoutingClient.trafficConfigured,
                                       plan: .init(from: from, to: [d.latitude, d.longitude], stops: stops.map { [$0.lat, $0.lon] }, roundTrip: roundTrip,
                                                   routeIndex: selected, destName: roundTrip ? "your start" : (destination?.name ?? "your destination")),
                                       responses: engine.responseLog.responses)
        }
        UIApplication.shared.isIdleTimerDisabled = true
        camera = .userLocation(followsHeading: true, fallback: .automatic)
        if let r = activeRoute { liveActivity.start(route: r, destination: liveDestinationName, demo: demo) }
        if demo { startDemo() } else { location.beginDrive() }
        if let first = activeRoute?.steps.first?.text { speech.say(first) }
    }

    func end(arrived: Bool) {
        demoTimer?.invalidate(); demoTimer = nil
        location.endDrive(); speech.stop()
        liveActivity.end(final: arrived ? drive.map { LiveNav.content(from: $0, destination: liveDestinationName) } : nil)
        UIApplication.shared.isIdleTimerDisabled = false
        saveRecording()
        let summary = engine?.endDrive()
        if arrived, !isDemo, let s = summary, let dest = destination?.placemark.coordinate {
            let trip = Trip(destName: destination?.name ?? "Destination", lat: dest.latitude, lon: dest.longitude, departedAt: driveStart,
                            elapsedS: s.elapsedS, distanceM: s.distanceM, maxSpeedMs: s.maxSpeedMs, roundTrip: roundTrip)
            trips.add(trip); lastTrip = trip
            let fix = location.last.map { Fix(lat: $0.coordinate.latitude, lon: $0.coordinate.longitude, acc: $0.horizontalAccuracy, speed: nil, heading: nil, t: $0.timestamp.timeIntervalSince1970 * 1000) }
            // A round trip ends where it started, so the car is there too.
            if let p = ParkedCar.at(fix: fix, destination: roundTrip ? nil : [dest.latitude, dest.longitude], placeName: roundTrip ? "Your start" : (destination?.name ?? "Destination"),
                                    now: Date().timeIntervalSince1970 * 1000) {
                parkedStore.save(p); parked = p
            }
        } else if arrived, let s = summary {
            lastTrip = Trip(destName: destination?.name ?? "Destination", lat: 0, lon: 0, departedAt: driveStart, elapsedS: s.elapsedS, distanceM: s.distanceM, maxSpeedMs: s.maxSpeedMs)
        }
        mode = arrived ? .arrived : .browse
        if !arrived { destination = nil; routes = [] }
        camera = .userLocation(fallback: .automatic)
    }

    // MARK: Drive recorder

    private static var drivesDir: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("drives", isDirectory: true)
    }
    /// Writes the drive being recorded to Documents/drives/drive-<date>.json, with every route answer.
    private func saveRecording() {
        guard var rec = recording, let engine else { return }
        recording = nil
        guard rec.events.contains(where: { $0.fix != nil }) else { return }
        rec.responses = engine.responseLog.responses
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd-HHmm"; f.locale = Locale(identifier: "en_US_POSIX")
        let url = Self.drivesDir.appendingPathComponent("drive-\(f.string(from: driveStart)).json")
        do {
            try FileManager.default.createDirectory(at: Self.drivesDir, withIntermediateDirectories: true)
            try rec.json().write(to: url, options: .atomic)
            refreshRecordings()
        } catch { show("Couldn't save the drive recording.") }
    }
    func refreshRecordings() {
        let files = (try? FileManager.default.contentsOfDirectory(at: Self.drivesDir, includingPropertiesForKeys: nil)) ?? []
        recordedDrives = files.filter { $0.pathExtension == "json" }.sorted { $0.lastPathComponent > $1.lastPathComponent }
    }
    func deleteRecording(_ url: URL) { try? FileManager.default.removeItem(at: url); refreshRecordings() }

    func clearParked() { parkedStore.clear(); parked = nil }

    /// Walking directions back to the car in Apple Maps.
    func walkToCar() {
        guard let p = parked else { return }
        let item = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: p.lat, longitude: p.lon)))
        item.name = "Your car"
        item.openInMaps(launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeWalking])
    }

    /// The text for "Share ETA" while driving, or nil when there is no arrival time yet (or in a demo).
    var shareETAText: String? {
        guard !isDemo, let end = activeRoute?.geometry.last, end.count >= 2 else { return nil }
        let name = roundTrip ? "my starting point" : (destination?.name ?? "")
        return ShareETA.text(destName: name, lat: end[0], lon: end[1], etaMs: drive?.state.etaMs, now: Date().timeIntervalSince1970 * 1000)
    }

    func doneArrived() { mode = .browse; destination = nil; routes = []; activeRoute = nil; lastTrip = nil }

    private func handleFix(_ fix: Fix, fromDemo: Bool) {
        guard mode == .driving, fromDemo == isDemo, let engine else { return }
        guard let u = engine.update(fix) else { return }
        if !fromDemo { recording?.add(fix: fix, said: u.say) }
        drive = u
        liveActivity.update(u)
        if let cam = u.camera {
            // Driving camera from the engine: closer near turns, wider at speed, heading-up with 3D tilt.
            let center = u.state.snapped.map { CLLocationCoordinate2D(latitude: $0[0], longitude: $0[1]) } ?? CLLocationCoordinate2D(latitude: fix.lat, longitude: fix.lon)
            withAnimation(.linear(duration: fromDemo ? 0.25 : 0.9)) {
                camera = .camera(MapCamera(centerCoordinate: center, distance: cam.distanceM, heading: cam.bearing, pitch: cam.pitch))
            }
        }
        for line in u.say { speech.say(line) }
        for a in u.alerts { show("\(ReportType(rawValue: a.type)?.icon ?? "⚠️") \(a.label) reported ahead · \(Fmt.distance(a.aheadM)) · unverified"); speech.say("\(a.label) reported ahead") }
        if u.state.arrived { speech.say("You have arrived"); end(arrived: true); return }
        if u.state.reroute, !isDemo { reroute(from: fix) }
    }

    private func reroute(from fix: Fix) {
        guard !rerouting, Date().timeIntervalSince(lastRerouteAt) > 12, let engine else { return }
        rerouting = true; lastRerouteAt = Date()
        show("Finding a new route…")
        Task {
            defer { rerouting = false }
            // Recorded when the new route takes effect (or fails), so a replay switches routes at the same fix.
            do {
                let r = try await engine.reroute(from: [fix.lat, fix.lon], heading: fix.heading)
                recording?.add(reroute: [fix.lat, fix.lon], heading: fix.heading)
                guard let r else { return }
                activeRoute = r; speech.say("Route updated")
            }
            catch { recording?.add(reroute: [fix.lat, fix.lon], heading: fix.heading); show("Couldn't update the route. Keep following the road.") }
        }
    }

    /// Simulated drive along the route at 4x speed, for trying the app without driving.
    private func startDemo() {
        guard let geo = activeRoute?.geometry, geo.count > 1 else { return }
        var i = 0, t = Date().timeIntervalSince1970 * 1000
        let pts = densify(geo, stepM: 15)
        demoTimer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] timer in
            Task { @MainActor in
                guard let self, self.mode == .driving, i < pts.count else { timer.invalidate(); return }
                t += 1000
                let p = pts[i], q = pts[min(i + 1, pts.count - 1)]
                let heading = atan2(q[1] - p[1], q[0] - p[0]) * 180 / .pi
                self.handleFix(Fix(lat: p[0], lon: p[1], acc: 5, speed: 15, heading: (heading + 360).truncatingRemainder(dividingBy: 360), t: t), fromDemo: true)
                i += 1
            }
        }
    }

    // MARK: Reports (stored on this phone; see docs/REPORTS.md)

    func report(_ type: ReportType) {
        guard let engine else { return }
        let c = location.last?.coordinate
        guard let c else { show("Couldn't place the report: no location."); return }
        let heading: Double? = location.last.flatMap { $0.course >= 0 ? $0.course : nil }
        let r: AddReportResult? = engine.addReport(type, lat: c.latitude, lon: c.longitude, heading: heading)
        if r?.ok == true { show(r?.merged == true ? "\(type.label) already reported here. Thanks for confirming." : "\(type.label) reported. Saved on this phone.") }
        else { show(r?.code == "too_soon" ? "Please wait a few seconds between reports." : "Couldn't save the report.") }
        refreshReports()
    }

    func refreshReports() { reports = engine?.activeReports() ?? [] }

    // MARK: Helpers

    func show(_ text: String) {
        banner = text
        bannerTask?.cancel()
        bannerTask = Task { try? await Task.sleep(for: .seconds(5)); if !Task.isCancelled { banner = nil } }
    }

    private func fit(_ r: PlannedRoute) {
        let lats = r.geometry.map { $0[0] }, lons = r.geometry.map { $0[1] }
        guard let a = lats.min(), let b = lats.max(), let c = lons.min(), let d = lons.max() else { return }
        camera = .region(MKCoordinateRegion(center: .init(latitude: (a + b) / 2, longitude: (c + d) / 2),
                                            span: .init(latitudeDelta: (b - a) * 1.5 + 0.005, longitudeDelta: (d - c) * 1.5 + 0.005)))
    }

    private func densify(_ geo: [[Double]], stepM: Double) -> [[Double]] {
        var out: [[Double]] = []
        for k in 0..<(geo.count - 1) {
            let a = CLLocation(latitude: geo[k][0], longitude: geo[k][1]), b = CLLocation(latitude: geo[k + 1][0], longitude: geo[k + 1][1])
            let n = max(1, Int(a.distance(from: b) / stepM))
            for j in 0..<n { let f = Double(j) / Double(n); out.append([geo[k][0] + (geo[k + 1][0] - geo[k][0]) * f, geo[k][1] + (geo[k + 1][1] - geo[k][1]) * f]) }
        }
        out.append(geo[geo.count - 1])
        return out
    }
}

struct StopPlace: Identifiable, Equatable {
    let id = UUID()
    var name: String
    var lat: Double
    var lon: Double
}

enum TimeMode: String, CaseIterable, Identifiable {
    case arriveBy = "Arrive by", departAt = "Leave at"
    var id: String { rawValue }
}

/// What people stop for on the way, mapped to Apple's place categories.
enum StopCategory: String, CaseIterable, Identifiable {
    case gas, ev, coffee, food, grocery, parking, pharmacy, restroom
    var id: String { rawValue }
    var label: String {
        switch self {
        case .gas: return "Gas"; case .ev: return "EV charging"; case .coffee: return "Coffee"; case .food: return "Food"
        case .grocery: return "Groceries"; case .parking: return "Parking"; case .pharmacy: return "Pharmacy"; case .restroom: return "Restrooms"
        }
    }
    var poi: [MKPointOfInterestCategory] {
        switch self {
        case .gas: return [.gasStation]; case .ev: return [.evCharger]; case .coffee: return [.cafe, .bakery]
        case .food: return [.restaurant, .foodMarket]; case .grocery: return [.foodMarket, .store]; case .parking: return [.parking]
        case .pharmacy: return [.pharmacy]; case .restroom: return [.restroom]
        }
    }
}

/// One place on the way, with what stopping there costs.
struct AlongOption: Identifiable {
    let id: String
    let name: String
    let address: String?
    let lat: Double
    let lon: Double
    let aheadM: Double
    let insertAt: Int
    let addedS: Double?
    let addedM: Double?
    let etaMs: Double?
    let trafficAware: Bool
    let error: String?
    init(result r: AlongResult) {
        id = r.place.id; name = r.place.name; address = r.place.place.address; lat = r.place.place.lat; lon = r.place.place.lon
        aheadM = r.place.aheadM; insertAt = r.plan.insertAt
        addedS = r.cost?.addedS; addedM = r.cost?.addedM; etaMs = r.cost?.etaMs; trafficAware = r.cost?.trafficAware ?? false; error = r.error
    }
}
