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

    let location = LocationService()
    let speech = SpeechService()
    let trips = TripStore()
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
    }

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
        destination = item; results = []; mode = .preview
        await plan()
    }

    func plan() async {
        guard let engine, let dest = destination?.placemark.coordinate else { return }
        guard let here = location.last?.coordinate else { message = "Waiting for your location…"; return }
        planning = true; routes = []; selected = 0; message = nil
        defer { planning = false }
        do {
            let plan = try await engine.planRoutes(from: [here.latitude, here.longitude], to: [dest.latitude, dest.longitude], roundTrip: roundTrip)
            routes = plan.routes
            if let r = route { fit(r) }
        } catch let e as RoutingError where e.code == "no_route" {
            message = "No driving route found to this place."
        } catch {
            message = "The route service isn't reachable right now."
        }
    }

    func cancelPreview() { mode = .browse; destination = nil; routes = []; message = nil; camera = .userLocation(fallback: .automatic) }

    // MARK: Driving

    func start(demo: Bool = false) {
        guard let engine, route != nil else { return }
        do {
            activeRoute = try engine.startDrive(routeIndex: selected, destinationName: roundTrip ? "your start" : (destination?.name ?? "your destination"))
        } catch { message = "Couldn't start: \(error)"; return }
        isDemo = demo; drive = nil; driveStart = Date(); mode = .driving
        UIApplication.shared.isIdleTimerDisabled = true
        camera = .userLocation(followsHeading: true, fallback: .automatic)
        if demo { startDemo() } else { location.beginDrive() }
        if let first = activeRoute?.steps.first?.text { speech.say(first) }
    }

    func end(arrived: Bool) {
        demoTimer?.invalidate(); demoTimer = nil
        location.endDrive(); speech.stop()
        UIApplication.shared.isIdleTimerDisabled = false
        let summary = engine?.endDrive()
        if arrived, !isDemo, let s = summary, let dest = destination?.placemark.coordinate {
            let trip = Trip(destName: destination?.name ?? "Destination", lat: dest.latitude, lon: dest.longitude, departedAt: driveStart,
                            elapsedS: s.elapsedS, distanceM: s.distanceM, maxSpeedMs: s.maxSpeedMs, roundTrip: roundTrip)
            trips.add(trip); lastTrip = trip
        } else if arrived, let s = summary {
            lastTrip = Trip(destName: destination?.name ?? "Destination", lat: 0, lon: 0, departedAt: driveStart, elapsedS: s.elapsedS, distanceM: s.distanceM, maxSpeedMs: s.maxSpeedMs)
        }
        mode = arrived ? .arrived : .browse
        if !arrived { destination = nil; routes = [] }
        camera = .userLocation(fallback: .automatic)
    }

    func doneArrived() { mode = .browse; destination = nil; routes = []; activeRoute = nil; lastTrip = nil }

    private func handleFix(_ fix: Fix, fromDemo: Bool) {
        guard mode == .driving, fromDemo == isDemo, let engine else { return }
        guard let u = engine.update(fix) else { return }
        drive = u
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
            do {
                guard let r = try await engine.reroute(from: [fix.lat, fix.lon], heading: fix.heading) else { return }
                activeRoute = r; speech.say("Route updated")
            }
            catch { show("Couldn't update the route. Keep following the road.") }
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
