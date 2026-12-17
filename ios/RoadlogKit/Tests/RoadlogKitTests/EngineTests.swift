import XCTest
@testable import RoadlogKit

/// Serves a fixed routing response to the engine, so tests need no network.
final class StubProtocol: URLProtocol {
    nonisolated(unsafe) static var body = Data()
    nonisolated(unsafe) static var status = 200
    nonisolated(unsafe) static var requests: [URL] = []
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.requests.append(request.url!)
        let response = HTTPURLResponse(url: request.url!, statusCode: Self.status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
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

@MainActor
final class EngineTests: XCTestCase {
    var engine: Engine!
    var defaults: UserDefaults!

    override func setUp() async throws {
        StubProtocol.body = try JSONSerialization.data(withJSONObject: osrm)
        StubProtocol.status = 200
        StubProtocol.requests = []
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        defaults = UserDefaults(suiteName: "RoadlogKitTests-\(UUID().uuidString)")!
        engine = try Engine(session: URLSession(configuration: config), defaults: defaults)
    }

    func testPlanDriveCuesAndArrival() async throws {
        let plan = try await engine.planRoutes(from: [39, -94], to: [39 + 2000 * M, -94])
        XCTAssertEqual(StubProtocol.requests.count, 1)
        XCTAssertEqual(plan.routes.count, 1)
        XCTAssertEqual(plan.routes[0].distanceM, 2000, accuracy: 5)
        XCTAssertEqual(plan.routes[0].steps.map(\.type), ["depart", "turn", "arrive"])

        try engine.startDrive(destinationName: "Work")
        var t = Date().timeIntervalSince1970 * 1000
        var said: [String] = []
        var last: DriveUpdate?
        for k in stride(from: 0.0, through: 2000, by: 15) {
            t += 1000
            last = try engine.update(Fix(lat: 39 + k * M, lon: -94, acc: 5, speed: 15, heading: 0, t: t))
            said += last!.say
        }
        for _ in 0..<3 where last?.state.arrived != true {
            t += 1000
            last = try engine.update(Fix(lat: 39 + 2000 * M, lon: -94, acc: 5, speed: 0, heading: 0, t: t))
            said += last!.say
        }
        XCTAssertEqual(last?.state.gps, "ok")
        XCTAssertEqual(last?.state.arrived, true)
        XCTAssertTrue(said.contains { $0.localizedCaseInsensitiveContains("left") }, said.joined(separator: " | "))
        let summary = try engine.endDrive()
        XCTAssertGreaterThan(summary?.distanceM ?? 0, 1900)
    }

    func testReportsPersistAndWarnAhead() async throws {
        let added = try engine.addReport(.crash, lat: 39 + 1500 * M, lon: -94)
        XCTAssertTrue(added.ok)
        XCTAssertNotNil(defaults.string(forKey: "roadlog.roadlog.reports.v1"))
        XCTAssertEqual(try engine.activeReports().count, 1)

        _ = try await engine.planRoutes(from: [39, -94], to: [39 + 2000 * M, -94])
        try engine.startDrive(destinationName: "Work")
        var t = Date().timeIntervalSince1970 * 1000
        var alerts: [ReportAlert] = []
        for k in stride(from: 0.0, through: 1000, by: 15) {
            t += 1000
            alerts += try engine.update(Fix(lat: 39 + k * M, lon: -94, acc: 5, speed: 15, heading: 0, t: t)).alerts
        }
        XCTAssertEqual(alerts.map(\.type), ["crash"])
    }

    func testServerErrorBecomesEngineError() async throws {
        StubProtocol.status = 500
        StubProtocol.body = Data("{}".utf8)
        do {
            _ = try await engine.planRoutes(from: [39, -94], to: [39.01, -94])
            XCTFail("expected an error")
        } catch let EngineError.js(code, _) {
            XCTAssertNotNil(code)
        }
    }
}
