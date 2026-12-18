import XCTest
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import RoadlogKit

/// The Swift engine must do exactly what the web app's engine does. scripts/ios-golden.mjs runs the
/// web app's engine on a set of drives (GPS noise, gaps, jumps, wrong way, off route and reroute, stops,
/// round trip, reports, speeding, errors) and records every result in golden.json. This replays the
/// same drives through the Swift engine and compares every output, fix by fix.
final class GoldenTests: XCTestCase {
    func testMatchesWebEngineOnEveryRecordedDrive() async throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "golden", withExtension: "json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let scenarios = try XCTUnwrap(root["scenarios"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(scenarios.count, 10)
        let saved = Config.mapboxToken
        Config.mapboxToken = "golden-test"      // the web build has a token, so it takes the traffic (Mapbox) path
        defer { Config.mapboxToken = saved }
        var compared = 0
        for sc in scenarios { compared += try await replay(sc) }
        XCTAssertGreaterThan(compared, 500, "fix-by-fix outputs compared")
    }

    private func replay(_ sc: [String: Any]) async throws -> Int {
        let name = sc["name"] as? String ?? "?"
        let exp = sc["expected"] as! [String: Any]
        StubProtocol.body = try JSONSerialization.data(withJSONObject: sc["response"]!)
        StubProtocol.status = (sc["status"] as? Int) ?? 200
        StubProtocol.requests = []
        let defaults = UserDefaults(suiteName: "golden-\(UUID().uuidString)")!
        let engine = Engine(session: StubProtocol.session(), defaults: defaults)
        for r in sc["reports"] as? [[String: Any]] ?? [] {
            XCTAssertTrue(engine.addReport(ReportType(rawValue: r["type"] as! String)!, lat: num(r["lat"])!, lon: num(r["lon"])!).ok, name)
        }
        let plan = sc["plan"] as! [String: Any]
        let p: RoutePlan
        do {
            p = try await engine.planRoutes(from: plan["from"] as! [Double], to: plan["to"] as! [Double], stops: plan["stops"] as? [[Double]] ?? [],
                                            roundTrip: plan["roundTrip"] as? Bool ?? false)
        } catch let e as RoutingError {
            XCTAssertEqual(e.code, exp["error"] as? String, "\(name): error")
            return 0
        }
        XCTAssertNil(exp["error"], "\(name): web engine failed but Swift planned a route")
        assertSame(try jsonValue(p), exp["plan"], "\(name) plan")
        let started = try engine.startDrive(routeIndex: sc["routeIndex"] as? Int ?? 0, destinationName: sc["destName"] as? String ?? "Work")
        assertSame(try jsonValue(started), exp["start"], "\(name) start")
        let outputs = exp["outputs"] as! [Any]
        let events = sc["events"] as! [[String: Any]]
        XCTAssertEqual(outputs.count, events.count, name)
        for (i, ev) in events.enumerated() {
            if let f = ev["fix"] as? [String: Any] {
                let fix = Fix(lat: num(f["lat"]) ?? .nan, lon: num(f["lon"]) ?? .nan, acc: num(f["acc"]) ?? .nan, speed: num(f["speed"]), heading: num(f["heading"]), t: num(f["t"]) ?? .nan)
                var got = try jsonValue(engine.update(fix)) as! [String: Any]
                var summary = got["summary"] as! [String: Any]
                summary["elapsedS"] = nil; summary["avgSpeedMs"] = nil
                got["summary"] = summary
                got["car"] = try jsonValue(engine.carAt(fix.t + 500))
                assertSame(got, outputs[i], "\(name) #\(i)")
            } else if let r = ev["reroute"] as? [String: Any] {
                let got = try await engine.reroute(from: r["from"] as! [Double], heading: num(r["heading"]))
                assertSame(["reroute": try jsonValue(got)], outputs[i], "\(name) #\(i) reroute")
                let last = StubProtocol.requests.last?.absoluteString ?? ""
                let stops = (plan["stops"] as? [[Double]])?.count ?? 0
                if stops > 0 { XCTAssertEqual(last.split(separator: "?")[0].split(separator: ";").count, 2, "\(name): passed stop dropped on reroute") }
            }
        }
        var end = try jsonValue(engine.endDrive()) as! [String: Any]
        end["elapsedS"] = nil; end["avgSpeedMs"] = nil
        assertSame(end, exp["end"], "\(name) end")
        return events.count
    }

    private func num(_ v: Any?) -> Double? {
        if let s = v as? String, s == "NaN" { return .nan }
        return (v as? NSNumber)?.doubleValue ?? (v as? Double)
    }

    private func jsonValue<T: Encodable>(_ v: T?) throws -> Any {
        guard let v else { return NSNull() }
        return try JSONSerialization.jsonObject(with: JSONEncoder().encode(v), options: [.fragmentsAllowed])
    }

    /// Deep comparison. Missing and null are the same; numbers may differ only by float rounding.
    private func assertSame(_ a: Any?, _ b: Any?, _ path: String, file: StaticString = #filePath, line: UInt = #line) {
        let a = (a is NSNull) ? nil : a, b = (b is NSNull) ? nil : b
        switch (a, b) {
        case (nil, nil): return
        case let (x as [String: Any], y as [String: Any]):
            for k in Set(x.keys).union(y.keys) { assertSame(x[k], y[k], "\(path).\(k)", file: file, line: line) }
        case let (x as [Any], y as [Any]):
            guard x.count == y.count else { return XCTFail("\(path): \(x.count) items, web engine has \(y.count)", file: file, line: line) }
            for i in x.indices { assertSame(x[i], y[i], "\(path)[\(i)]", file: file, line: line) }
        case let (x as String, y as String):
            XCTAssertEqual(x, y, path, file: file, line: line)
        case let (x as NSNumber, y as NSNumber):
            let dx = x.doubleValue, dy = y.doubleValue
            if dx != dy && abs(dx - dy) > 1e-7 + 1e-9 * max(abs(dx), abs(dy)) { XCTFail("\(path): \(dx) vs web \(dy)", file: file, line: line) }
        default:
            XCTFail("\(path): \(String(describing: a)) vs web \(String(describing: b))", file: file, line: line)
        }
    }
}
