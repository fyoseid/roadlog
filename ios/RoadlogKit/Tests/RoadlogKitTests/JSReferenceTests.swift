#if canImport(JavaScriptCore)
import XCTest
@testable import RoadlogKit

/// Apple platforms only: runs the web app's engine inside JavaScriptCore (as the first iPhone build did)
/// next to the Swift engine on the same drive, as a live cross-check on top of the recorded drives.
@MainActor
final class JSReferenceTests: XCTestCase {
    func testSwiftAndJavaScriptEnginesAgreeLive() async throws {
        let M = 1.0 / 111_195
        func P(_ k: Double) -> [Double] { [-94, 39 + k * M] }
        func step(_ type: String, _ k: Double, _ mod: String? = nil) -> [String: Any] {
            var m: [String: Any] = ["type": type, "location": P(k), "bearing_after": 0]
            if let mod { m["modifier"] = mod }
            return ["maneuver": m, "distance": 0, "duration": 0, "name": "Main St", "intersections": [["location": P(k)]]]
        }
        let body: [String: Any] = ["code": "Ok", "routes": [["distance": 2000, "duration": 160, "geometry": ["coordinates": (0...20).map { P(Double($0) * 100) }],
            "legs": [["distance": 2000, "duration": 160, "steps": [step("depart", 0), step("turn", 1200, "left"), step("arrive", 2000)]]]]]]
        StubProtocol.body = try JSONSerialization.data(withJSONObject: body)
        StubProtocol.status = 200
        let saved = Config.mapboxToken; Config.mapboxToken = "x"; defer { Config.mapboxToken = saved }
        let js = try JSReferenceEngine(session: StubProtocol.session(), defaults: UserDefaults(suiteName: UUID().uuidString)!)
        let sw = Engine(session: StubProtocol.session(), defaults: UserDefaults(suiteName: UUID().uuidString)!)
        let a = try await js.planRoutes(from: [39, -94], to: [39 + 2000 * M, -94])
        let b = try await sw.planRoutes(from: [39, -94], to: [39 + 2000 * M, -94])
        XCTAssertEqual(a.routes, b.routes)
        try js.startDrive(destinationName: "Work"); try sw.startDrive(destinationName: "Work")
        var t = Date().timeIntervalSince1970 * 1000
        for k in stride(from: 0.0, through: 2030, by: 15) {
            t += 1000
            let fix = Fix(lat: 39 + min(k, 2000) * M, lon: -94 + sin(k) * 3 * M, acc: 5, speed: 15, heading: 0, t: t)
            let x = try js.update(fix), y = try XCTUnwrap(sw.update(fix))
            XCTAssertEqual(x.state, y.state, "at \(k) m")
            XCTAssertEqual(x.say, y.say, "at \(k) m")
            XCTAssertEqual(x.over, y.over)
        }
    }
}
#endif
