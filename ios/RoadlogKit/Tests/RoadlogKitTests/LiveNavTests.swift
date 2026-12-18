import XCTest
@testable import RoadlogKit

final class LiveNavTests: XCTestCase {
    private func update(gps: String = "ok", arrived: Bool = false, text: String? = "Turn left onto Main St",
                        type: String? = "turn", modifier: String? = "left", toM: Double? = 400) throws -> DriveUpdate {
        var step: [String: Any] = [:]
        if let text { step["text"] = text }
        if let type { step["type"] = type }
        if let modifier { step["modifier"] = modifier }
        var state: [String: Any] = ["gps": gps, "routeState": "on_route", "alongM": 100, "remainingM": 5000, "remainingS": 420,
                                    "arrived": arrived, "reroute": false, "stopsPassed": 0, "etaMs": 1_766_000_000_000.0, "step": step]
        if let toM { state["toManeuverM"] = toM }
        let json: [String: Any] = ["state": state, "say": [], "over": false, "alerts": [],
                                   "summary": ["elapsedS": 60, "movingS": 60, "distanceM": 900, "maxSpeedMs": 20, "avgSpeedMs": 15, "currentMs": 15, "movingAvgMs": 15, "samples": 1, "used": 1, "rejected": [String: Int]()]]
        return try JSONDecoder().decode(DriveUpdate.self, from: JSONSerialization.data(withJSONObject: json))
    }

    func testContentFromUpdate() throws {
        let c = LiveNav.content(from: try update(), destination: "Olathe Medical Center")
        XCTAssertEqual(c.instruction, "Turn left onto Main St")
        XCTAssertEqual(c.symbol, "arrow.turn.up.left")
        XCTAssertEqual(c.toManeuverM, 400)
        XCTAssertEqual(c.remainingS, 420)
        XCTAssertFalse(c.gpsLost)
    }

    func testGpsLostAndArrived() throws {
        let lost = LiveNav.content(from: try update(gps: "lost"), destination: "X")
        XCTAssertTrue(lost.gpsLost)
        XCTAssertTrue(lost.instruction.hasPrefix("GPS signal lost"))
        let done = LiveNav.content(from: try update(arrived: true), destination: "Home")
        XCTAssertEqual(done.instruction, "Arrived at Home")
        XCTAssertNil(done.toManeuverM)
        XCTAssertEqual(done.symbol, "flag.checkered")
        let plain = LiveNav.content(from: try update(text: nil, type: nil, modifier: nil), destination: "Home")
        XCTAssertEqual(plain.instruction, "Continue to Home")
        XCTAssertEqual(plain.symbol, "arrow.up")
    }

    func testSymbols() {
        XCTAssertEqual(LiveNav.symbol(type: "turn", modifier: "right"), "arrow.turn.up.right")
        XCTAssertEqual(LiveNav.symbol(type: "fork", modifier: "slight left"), "arrow.up.left")
        XCTAssertEqual(LiveNav.symbol(type: "roundabout", modifier: "right"), "arrow.triangle.turn.up.right.circle")
        XCTAssertEqual(LiveNav.symbol(type: "arrive", modifier: nil), "mappin.circle.fill")
        XCTAssertEqual(LiveNav.symbol(type: "continue", modifier: "uturn"), "arrow.uturn.down")
    }

    func testDistanceText() {
        XCTAssertEqual(LiveNav.distanceText(100), "350 ft")
        XCTAssertEqual(LiveNav.distanceText(1609.344 * 2.34), "2.3 mi")
        XCTAssertEqual(LiveNav.distanceText(1609.344 * 12.6), "13 mi")
        XCTAssertEqual(LiveNav.distanceText(nil), "–")
    }

    func testThrottle() throws {
        var th = LiveNav.Throttle(minGapS: 1, refreshS: 15)
        var c = LiveNav.content(from: try update(toM: 1609.344), destination: "X")
        XCTAssertTrue(th.shouldPush(c, at: 0))                 // first one always
        c.toManeuverM = 1600; XCTAssertFalse(th.shouldPush(c, at: 0.5))  // still "1.0 mi"
        c.toManeuverM = 1400; XCTAssertFalse(th.shouldPush(c, at: 0.8))  // "0.9 mi" but under the 1 s gap
        XCTAssertTrue(th.shouldPush(c, at: 1.2))               // shown distance changed
        c.remainingS = 300; XCTAssertFalse(th.shouldPush(c, at: 5))       // nothing the driver reads changed
        XCTAssertTrue(th.shouldPush(c, at: 16.5))              // periodic refresh for the arrival time
        c.instruction = "Turn right"; XCTAssertTrue(th.shouldPush(c, at: 16.6)) // new instruction: right away
        c.gpsLost = true; XCTAssertTrue(th.shouldPush(c, at: 16.7))
    }

    func testStarting() throws {
        let route = try JSONDecoder().decode(PlannedRoute.self, from: Data("""
        {"distanceM":5000,"durationS":600,"trafficAware":false,"geometry":[[0,0],[0,1]],"stops":[],"labels":[],"roundTrip":false,
         "steps":[{"type":"depart","text":"Head north on Elm St"}]}
        """.utf8))
        let c = LiveNav.starting(route: route, destination: "X", now: Date(timeIntervalSince1970: 1000))
        XCTAssertEqual(c.instruction, "Head north on Elm St")
        XCTAssertEqual(c.symbol, "location.north.fill")
        XCTAssertEqual(c.etaMs, 1_600_000)
        XCTAssertEqual(c.remainingM, 5000)
    }
}
