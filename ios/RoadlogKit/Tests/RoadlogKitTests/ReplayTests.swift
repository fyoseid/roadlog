import XCTest
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import RoadlogKit

/// Build-order step 2: every drive recorded on the iPhone (Resources/drives/*.json) is played back
/// through the Swift engine, which must say exactly what the phone said after every fix and use every
/// recorded route answer. tests/recorded-drives.test.js does the same with the web engine.
final class ReplayTests: XCTestCase {
    func testRecordedDrivesSayWhatThePhoneSaid() async throws {
        let dir = try XCTUnwrap(Bundle.module.url(forResource: "drives", withExtension: nil))
        let files = try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil).filter { $0.pathExtension == "json" }
        XCTAssertFalse(files.isEmpty)
        let saved = Config.mapboxToken
        defer { Config.mapboxToken = saved; StubProtocol.queue = nil }
        for file in files.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
            let rec = try JSONDecoder().decode(DriveRecording.self, from: Data(contentsOf: file))
            let name = file.lastPathComponent
            Config.mapboxToken = rec.traffic ? "replay" : ""
            StubProtocol.queue = rec.responses.map { ($0.status, Data($0.body.utf8)) }
            let engine = Engine(session: StubProtocol.session(), defaults: UserDefaults(suiteName: "replay-\(UUID().uuidString)")!)
            let p = rec.plan
            _ = try await engine.planRoutes(from: p.from, to: p.to, stops: p.stops, avoid: p.avoid, roundTrip: p.roundTrip)
            try engine.startDrive(routeIndex: p.routeIndex, destinationName: p.destName)
            var cues = 0
            for (i, ev) in rec.events.enumerated() {
                if let r = ev.reroute { _ = try? await engine.reroute(from: r.from, heading: r.heading); continue }  // a failed reroute failed on the phone too
                guard let f = ev.fix else { continue }
                let u = engine.update(Fix(lat: f.lat, lon: f.lon, acc: f.acc, speed: f.speed, heading: f.heading, t: f.t))
                XCTAssertEqual(u?.say ?? [], ev.said ?? [], "\(name) event \(i)")
                cues += ev.said?.count ?? 0
            }
            XCTAssertEqual(StubProtocol.queue?.count, 0, "\(name): every recorded route answer was used")
            XCTAssertGreaterThan(cues, 0, name)
        }
    }

    func testRecordingRoundTripsThroughJSONAndKeepsRouteAnswers() async throws {
        StubProtocol.queue = nil
        StubProtocol.body = try Data(contentsOf: XCTUnwrap(Bundle.module.url(forResource: "golden", withExtension: "json")))
        let golden = try XCTUnwrap(JSONSerialization.jsonObject(with: StubProtocol.body) as? [String: Any])
        let sc = (golden["scenarios"] as! [[String: Any]])[0]
        StubProtocol.body = try JSONSerialization.data(withJSONObject: sc["response"]!)
        StubProtocol.status = 200
        let engine = Engine(session: StubProtocol.session(), defaults: UserDefaults(suiteName: "rec-\(UUID().uuidString)")!)
        let plan = sc["plan"] as! [String: Any]
        _ = try await engine.planRoutes(from: plan["from"] as! [Double], to: plan["to"] as! [Double])
        XCTAssertEqual(engine.responseLog.responses.count, 1)
        XCTAssertEqual(engine.responseLog.responses[0].status, 200)
        var rec = DriveRecording(startedAt: 1, traffic: false, plan: .init(from: [39, -94], to: [39.1, -94], destName: "Work"), responses: engine.responseLog.responses)
        rec.add(fix: Fix(lat: 39, lon: -94, acc: 5, speed: nil, heading: 90, t: 2), said: ["Head north"])
        rec.add(reroute: [39, -94.1], heading: nil)
        let back = try JSONDecoder().decode(DriveRecording.self, from: rec.json())
        XCTAssertEqual(back, rec)
    }
}
