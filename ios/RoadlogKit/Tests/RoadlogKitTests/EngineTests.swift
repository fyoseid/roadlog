import XCTest
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import RoadlogKit

/// Serves a fixed routing response, so tests need no network.
final class StubProtocol: URLProtocol {
    nonisolated(unsafe) static var body = Data()
    nonisolated(unsafe) static var status = 200
    nonisolated(unsafe) static var requests: [URL] = []
    /// When not nil, answers are taken from here in order (status 0 = network error) instead of body/status.
    nonisolated(unsafe) static var queue: [(Int, Data)]? = nil
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.requests.append(request.url!)
        var status = Self.status, body = Self.body
        if Self.queue != nil {
            guard !Self.queue!.isEmpty else { client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet)); return }
            (status, body) = Self.queue!.removeFirst()
            if status <= 0 { client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost)); return }
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}

    static func session() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        return URLSession(configuration: config)
    }
}

/// Straight 2 km north with a left turn at 1.2 km (same fixture as tests/ios-engine.test.js).
private let M = 1.0 / 111_195
private func P(_ k: Double) -> [Double] { [-94, 39 + k * M] }
private func step(_ type: String, _ k: Double, modifier: String? = nil) -> [String: Any] {
    var m: [String: Any] = ["type": type, "location": P(k), "bearing_after": 0]
    if let modifier { m["modifier"] = modifier }
    return ["maneuver": m, "distance": 0, "duration": 0, "name": "Main St", "intersections": [["location": P(k)]]]
}
private let osrm: [String: Any] = ["code": "Ok", "routes": [[
    "distance": 2000, "duration": 160,
    "geometry": ["coordinates": (0...20).map { P(Double($0) * 100) }],
    "legs": [["distance": 2000, "duration": 160, "steps": [step("depart", 0), step("turn", 1200, modifier: "left"), step("arrive", 2000)]]],
]]]

/// The Swift engine on its own: plan, drive, voice, arrival, reports, errors.
final class EngineTests: XCTestCase {
    var engine: Engine!
    var defaults: UserDefaults!

    override func setUp() {
        StubProtocol.body = try! JSONSerialization.data(withJSONObject: osrm)
        StubProtocol.status = 200
        StubProtocol.requests = []
        Config.mapboxToken = ""
        defaults = UserDefaults(suiteName: "RoadlogKitTests-\(UUID().uuidString)")!
        engine = Engine(session: StubProtocol.session(), defaults: defaults)
    }

    func testPlanDriveCuesAndArrival() async throws {
        let plan = try await engine.planRoutes(from: [39, -94], to: [39 + 2000 * M, -94])
        XCTAssertEqual(StubProtocol.requests.count, 1)
        XCTAssertTrue(StubProtocol.requests[0].absoluteString.hasPrefix(Config.osrmRouter), "no token: free router")
        XCTAssertEqual(plan.routes.count, 1)
        XCTAssertEqual(plan.routes[0].distanceM, 2000, accuracy: 5)
        XCTAssertEqual(plan.routes[0].steps.map(\.type), ["depart", "turn", "arrive"])
        XCTAssertEqual(plan.routes[0].labels, ["fastest"])

        try engine.startDrive(destinationName: "Work")
        var t = Date().timeIntervalSince1970 * 1000
        var said: [String] = []
        var last: DriveUpdate?
        for k in stride(from: 0.0, through: 2000, by: 15) {
            t += 1000
            last = engine.update(Fix(lat: 39 + k * M, lon: -94, acc: 5, speed: 15, heading: 0, t: t))
            said += last!.say
        }
        for _ in 0..<3 where last?.state.arrived != true {
            t += 1000
            last = engine.update(Fix(lat: 39 + 2000 * M, lon: -94, acc: 5, speed: 0, heading: 0, t: t))
            said += last!.say
        }
        XCTAssertEqual(last?.state.gps, "ok")
        XCTAssertEqual(last?.state.arrived, true)
        XCTAssertTrue(said.contains { $0.localizedCaseInsensitiveContains("left") }, said.joined(separator: " | "))
        let summary = engine.endDrive()
        XCTAssertGreaterThan(summary?.distanceM ?? 0, 1900)
        XCTAssertNil(engine.update(Fix(lat: 39, lon: -94, acc: 5, speed: 0, heading: 0, t: t + 1000)), "no drive after end")
    }

    func testReportsPersistAndWarnAhead() async throws {
        let added = engine.addReport(.crash, lat: 39 + 1500 * M, lon: -94)
        XCTAssertTrue(added.ok)
        XCTAssertNotNil(defaults.string(forKey: "roadlog.roadlog.reports.v1"))
        XCTAssertEqual(engine.activeReports().count, 1)
        XCTAssertEqual(engine.addReport(.police, lat: 39.5, lon: -94.5).code, nil, "a new store has no rate limit yet")
        XCTAssertEqual(engine.addReport(.crash, lat: 39 + 1510 * M, lon: -94).merged, true, "same type close by confirms the first")
        XCTAssertEqual(engine.activeReports().count, 2)

        _ = try await engine.planRoutes(from: [39, -94], to: [39 + 2000 * M, -94])
        try engine.startDrive(destinationName: "Work")
        var t = Date().timeIntervalSince1970 * 1000
        var alerts: [ReportAlert] = []
        for k in stride(from: 0.0, through: 1000, by: 15) {
            t += 1000
            alerts += engine.update(Fix(lat: 39 + k * M, lon: -94, acc: 5, speed: 15, heading: 0, t: t))!.alerts
        }
        XCTAssertEqual(alerts.map(\.type), ["crash"])
    }

    func testReportRulesRateLimitAndNotThere() {
        var clock = 1_000_000.0
        let r = Reports(defaults: defaults, now: { clock })
        XCTAssertEqual(r.add(type: "nope", lat: 39, lon: -94).code, "bad_type")
        XCTAssertEqual(r.add(type: "police", lat: 0, lon: 0).code, "no_location")
        let first = r.add(type: "police", lat: 39, lon: -94)
        XCTAssertTrue(first.ok)
        XCTAssertEqual(r.add(type: "crash", lat: 39.1, lon: -94).code, "too_soon")
        clock += 10_000
        XCTAssertTrue(r.add(type: "crash", lat: 39.1, lon: -94).ok)
        XCTAssertEqual(r.notThere(first.report!.id), true, "your own report goes at once")
        clock += 121 * 60_000
        XCTAssertEqual(r.active().count, 0, "crash reports expire after 2 hours")
    }

    func testServerErrorBecomesRoutingError() async throws {
        StubProtocol.status = 500
        StubProtocol.body = Data("{}".utf8)
        do {
            _ = try await engine.planRoutes(from: [39, -94], to: [39.01, -94])
            XCTFail("expected an error")
        } catch let e as RoutingError {
            XCTAssertEqual(e.code, "network")
            XCTAssertEqual(StubProtocol.requests.count, 2, "one retry on network trouble")
        }
    }

    func testDepartAtAsksMapboxForAForecast() {
        XCTAssertEqual(Provider.departParam(1799073320000), "&depart_at=2027-01-04T14:35:20Z")
        XCTAssertEqual(Provider.departParam(nil), "")
        let saved = Config.mapboxToken; Config.mapboxToken = "pk.test"; defer { Config.mapboxToken = saved }
        let u = Provider.url(kind: "mapbox", origin: [39, -94], destination: [39.1, -94], stops: [], alternatives: false, heading: nil, avoid: [], departAt: 1799073320000)!.absoluteString
        XCTAssertTrue(u.contains("&depart_at=2027-01-04T14:35:20Z&access_token="), u)
        let o = Provider.url(kind: "osrm", origin: [39, -94], destination: [39.1, -94], stops: [], alternatives: false, heading: nil, avoid: [], departAt: 1799073320000)!.absoluteString
        XCTAssertFalse(o.contains("depart_at"))
    }

    func testPersonalEstimateLikeWebPredictTrip() {
        var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: "UTC")!
        let mon8 = Date(timeIntervalSince1970: 1799053200)   // Mon 2027-01-04 08:00 UTC
        let day = 86400.0
        XCTAssertNil(LeaveBy.predict([PastTrip(departedAt: mon8, durationS: 600), PastTrip(departedAt: mon8, durationS: 700)], when: mon8, calendar: cal))
        let mornings = [600.0, 660, 720, 780, 1200].enumerated().map { PastTrip(departedAt: mon8.addingTimeInterval(Double($0.offset) * day), durationS: $0.element) }
        let evening = (0..<3).map { PastTrip(departedAt: mon8.addingTimeInterval(Double($0) * day + 10 * 3600), durationS: 2000) }
        let p = LeaveBy.predict(mornings + evening, when: mon8, calendar: cal)!
        XCTAssertEqual(p.scope, "same_time"); XCTAssertEqual(p.n, 5); XCTAssertEqual(p.confidence, "medium")
        XCTAssertEqual([p.medianS, p.lowS, p.highS], [720, 660, 780])
        let night = LeaveBy.predict(mornings + evening, when: mon8.addingTimeInterval(-6 * 3600), calendar: cal)!
        XCTAssertEqual(night.scope, "all"); XCTAssertEqual(night.n, 8)
    }

    func testParkedCarAndShareETA() {
        let now = 1799073320000.0
        let good = ParkedCar.at(fix: Fix(lat: 38.85, lon: -94.83, acc: 12, speed: 0, heading: nil, t: now), destination: [38.86, -94.84], placeName: "Clinic", now: now)!
        XCTAssertEqual([good.lat, good.lon], [38.85, -94.83]); XCTAssertFalse(good.approximate)
        let rough = ParkedCar.at(fix: Fix(lat: 38.85, lon: -94.83, acc: 120, speed: 0, heading: nil, t: now), destination: [38.86, -94.84], placeName: "Clinic", now: now)!
        XCTAssertEqual([rough.lat, rough.lon], [38.86, -94.84]); XCTAssertTrue(rough.approximate)
        XCTAssertNil(ParkedCar.at(fix: nil, destination: nil, placeName: "", now: now))
        let store = ParkedCarStore(defaults: UserDefaults(suiteName: "park-\(UUID().uuidString)")!)
        XCTAssertNil(store.load()); store.save(good); XCTAssertEqual(store.load(), good); store.clear(); XCTAssertNil(store.load())

        let t = ShareETA.text(destName: "Olathe Medical Center", lat: 38.8536, lon: -94.8325, etaMs: now + 12 * 60000 + 20000, now: now,
                              timeZone: TimeZone(identifier: "America/Chicago")!, locale: Locale(identifier: "en_US_POSIX"))!
        XCTAssertTrue(t.hasPrefix("I'm on my way to Olathe Medical Center. I should get there around 8:47"), t)
        XCTAssertTrue(t.contains("(about 12 min)"), t)
        XCTAssertTrue(t.hasSuffix("Map: https://maps.apple.com/?ll=38.85360,-94.83250&q=Olathe%20Medical%20Center"), t)
        XCTAssertNil(ShareETA.text(destName: "x", lat: 0, lon: 0, etaMs: nil, now: now))
        XCTAssertTrue(ShareETA.text(destName: "", lat: 0, lon: 0, etaMs: now + 2 * 3600000, now: now)!.contains("about 2 h 0 min"))
    }

    func testWording() {
        func s(_ type: String, _ mod: String? = nil, name: String = "", ref: String = "", exit: Int? = nil, exits: String = "", dest: String = "") -> Step {
            Step(index: 0, type: type, providerType: type, modifier: mod, location: [0, 0], atM: 0, distanceM: 0, durationS: 0, name: name, ref: ref,
                 destinations: dest, exits: exits, roundaboutExit: exit, bearingAfter: 90, lanes: nil, stopIndex: nil, stopName: nil)
        }
        XCTAssertEqual(Wording.stepText(s("depart", name: "Main St")), "Head east on Main St")
        XCTAssertEqual(Wording.stepText(s("turn", "slight_left", name: "I-35", ref: "I 35")), "Bear left onto I-35 (I 35)")
        XCTAssertEqual(Wording.stepText(s("roundabout", name: "Elm", exit: 2)), "At the roundabout, take the 2nd exit onto Elm")
        XCTAssertEqual(Wording.stepText(s("roundabout", exit: 11)), "At the roundabout, take the 11th exit")
        XCTAssertEqual(Wording.stepText(s("off_ramp", "right", exits: "215;216", dest: "Olathe")), "Take exit 215 on the right toward Olathe")
        XCTAssertEqual(Wording.stepText(s("arrive", "left"), "Work"), "Arrive at Work, on the left")
        XCTAssertEqual(Wording.spokenDist(100), "300 feet")
        XCTAssertEqual(Wording.spokenDist(800), "half a mile")
        XCTAssertEqual(Wording.spokenDist(1450), "a quarter mile", "same quirk as the web app near one mile")
        XCTAssertEqual(Wording.spokenDist(5000), "3 miles")
        let lanes = [Lane(dirs: ["left"], valid: true), Lane(dirs: ["left"], valid: true), Lane(dirs: ["straight"], valid: false)]
        XCTAssertEqual(Wording.laneHint(lanes), "Use the left two lanes")
        XCTAssertEqual(Wording.laneHint([Lane(dirs: ["s"], valid: false), Lane(dirs: ["s"], valid: true), Lane(dirs: ["s"], valid: false)]), "Use the middle lane")
        XCTAssertEqual(Wording.laneHint([Lane(dirs: ["s"], valid: true), Lane(dirs: ["s"], valid: false), Lane(dirs: ["s"], valid: true)]), "")
    }
}
