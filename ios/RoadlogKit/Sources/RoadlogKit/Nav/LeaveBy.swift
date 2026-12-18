import Foundation

/// Leave-by and arrive-by planner (build-order step 7). Port of js/nav/leaveby.js; GoldenTests checks
/// it gives the same answers. Combines the route's estimate (a traffic forecast for that time when
/// Mapbox is set up) with your own trips to the same place, says which is which, and always answers
/// with a range labelled as an estimate.
public enum LeaveBy {
    public static let marginForecast = 0.10, marginPlain = 0.20, minMarginS = 120.0, minLeadS = 60.0
    public static func weight(_ confidence: String) -> Double {
        switch confidence { case "high": return 0.67; case "medium": return 0.5; default: return 0.34 }
    }
    static let minute = 60000.0
    static func floorMin(_ t: Double) -> Double { (t / minute).rounded(.down) * minute }
    static func ceilMin(_ t: Double) -> Double { (t / minute).rounded(.up) * minute }

    public static func estimate(routeS: Double, forecast: Bool = false, personal: PersonalEstimate? = nil) throws -> DriveEstimate {
        guard routeS > 0 else { throw RoutingError("bad_input", "routeS must be a positive number of seconds") }
        let margin = max(minMarginS, routeS * (forecast ? marginForecast : marginPlain))
        let kind = forecast ? "traffic_forecast" : "route"
        var sources = [EstimateSource(kind: kind, driveS: jsRound(routeS))]
        var driveS = routeS, lowS = routeS, highS = routeS + margin
        if let p = personal, p.n > 0, p.medianS > 0 {
            let w = weight(p.confidence)
            driveS = w * p.medianS + (1 - w) * routeS
            lowS = w * p.lowS + (1 - w) * routeS
            highS = w * p.highS + (1 - w) * (routeS + margin)
            sources.append(EstimateSource(kind: "your_trips", driveS: p.medianS, lowS: p.lowS, highS: p.highS, n: p.n, confidence: p.confidence, scope: p.scope))
        }
        driveS = jsRound(driveS); lowS = jsRound(min(lowS, driveS)); highS = jsRound(max(highS, driveS))
        return DriveEstimate(driveS: driveS, lowS: lowS, highS: highS, basis: sources.count > 1 ? "both" : kind, sources: sources, estimate: true)
    }

    /// Arrive by a time (ms): leaveAt is safe even on a slow day, latestLeaveAt is fine on a typical day.
    public static func planLeave(arriveBy: Double, routeS: Double, forecast: Bool = false, personal: PersonalEstimate? = nil) throws -> LeavePlan {
        let e = try estimate(routeS: routeS, forecast: forecast, personal: personal)
        let leaveAt = floorMin(arriveBy - e.highS * 1000)
        return LeavePlan(mode: "arrive_by", arriveBy: arriveBy, leaveAt: leaveAt, latestLeaveAt: max(leaveAt, floorMin(arriveBy - e.driveS * 1000)), estimate: e)
    }

    /// Leave at a time (ms): typical arrival, with a good-day to slow-day range.
    public static func planArrive(departAt: Double, routeS: Double, forecast: Bool = false, personal: PersonalEstimate? = nil) throws -> LeavePlan {
        let e = try estimate(routeS: routeS, forecast: forecast, personal: personal)
        return LeavePlan(mode: "depart_at", departAt: departAt, arriveAt: ceilMin(departAt + e.driveS * 1000),
                         earliestArriveAt: ceilMin(departAt + e.lowS * 1000), latestArriveAt: ceilMin(departAt + e.highS * 1000), estimate: e)
    }
}

/// Your own usual time to a place (stats predictTrip on the web; the app's trip history on iPhone).
public struct PersonalEstimate: Codable, Equatable, Sendable {
    public var n: Int
    public var medianS: Double
    public var lowS: Double
    public var highS: Double
    public var confidence: String
    public var scope: String
    public init(n: Int, medianS: Double, lowS: Double, highS: Double, confidence: String, scope: String) {
        self.n = n; self.medianS = medianS; self.lowS = lowS; self.highS = highS; self.confidence = confidence; self.scope = scope
    }
}

public struct EstimateSource: Codable, Equatable, Sendable {
    public var kind: String            // traffic_forecast | route | your_trips
    public var driveS: Double
    public var lowS: Double? = nil
    public var highS: Double? = nil
    public var n: Int? = nil
    public var confidence: String? = nil
    public var scope: String? = nil
}

public struct DriveEstimate: Codable, Equatable, Sendable {
    public var driveS: Double
    public var lowS: Double
    public var highS: Double
    public var basis: String           // traffic_forecast | route | both
    public var sources: [EstimateSource]
    public var estimate: Bool
}

public struct LeavePlan: Equatable, Sendable, Encodable {
    public var mode: String            // arrive_by | depart_at
    public var arriveBy: Double? = nil
    public var leaveAt: Double? = nil
    public var latestLeaveAt: Double? = nil
    public var departAt: Double? = nil
    public var arriveAt: Double? = nil
    public var earliestArriveAt: Double? = nil
    public var latestArriveAt: Double? = nil
    public var estimate: DriveEstimate
    /// The safe leave time has already passed / even the typical one has.
    public var tight = false
    public var late = false

    enum K: String, CodingKey { case mode, arriveBy, leaveAt, latestLeaveAt, departAt, arriveAt, earliestArriveAt, latestArriveAt, driveS, lowS, highS, basis, sources, estimate }
    public func encode(to e: Encoder) throws {
        var c = e.container(keyedBy: K.self)
        try c.encode(mode, forKey: .mode)
        for (k, v) in [(K.arriveBy, arriveBy), (.leaveAt, leaveAt), (.latestLeaveAt, latestLeaveAt), (.departAt, departAt), (.arriveAt, arriveAt), (.earliestArriveAt, earliestArriveAt), (.latestArriveAt, latestArriveAt)] {
            try c.encodeIfPresent(v, forKey: k)
        }
        try c.encode(estimate.driveS, forKey: .driveS); try c.encode(estimate.lowS, forKey: .lowS); try c.encode(estimate.highS, forKey: .highS)
        try c.encode(estimate.basis, forKey: .basis); try c.encode(estimate.sources, forKey: .sources); try c.encode(estimate.estimate, forKey: .estimate)
    }
}

/// One of your past trips to a place, for personal estimates.
public struct PastTrip: Sendable {
    public var departedAt: Date
    public var durationS: Double
    public init(departedAt: Date, durationS: Double) { self.departedAt = departedAt; self.durationS = durationS }
}

extension LeaveBy {
    public static let minTripsForPattern = 3

    /// Port of js/stats.js predictTrip: how long the drive usually takes you, from your own trips to the
    /// same place. Prefers trips at the same part of the day and day type; else all of them. Median,
    /// middle-half range, confidence low (3-4 trips), medium (5-9), high (10+). nil under 3 trips.
    public static func predict(_ trips: [PastTrip], when: Date, calendar: Calendar = .current) -> PersonalEstimate? {
        func daypart(_ h: Int) -> String { h < 5 ? "night" : h < 11 ? "morning" : h < 16 ? "midday" : h < 20 ? "evening" : "night" }
        func weekend(_ d: Date) -> Bool { let w = calendar.component(.weekday, from: d); return w == 1 || w == 7 }
        let all = trips.filter { $0.durationS.isFinite && $0.durationS > 0 }
        let part = daypart(calendar.component(.hour, from: when)), wk = weekend(when)
        let same = all.filter { daypart(calendar.component(.hour, from: $0.departedAt)) == part && weekend($0.departedAt) == wk }
        let use = same.count >= minTripsForPattern ? same : all
        guard use.count >= minTripsForPattern else { return nil }
        let d = use.map(\.durationS).sorted()
        func q(_ p: Double) -> Double {
            let i = Double(d.count - 1) * p, lo = Int(i.rounded(.down)), hi = Int(i.rounded(.up))
            return d[lo] + (d[hi] - d[lo]) * (i - Double(lo))
        }
        return PersonalEstimate(n: use.count, medianS: jsRound(q(0.5)), lowS: jsRound(q(0.25)), highS: jsRound(q(0.75)),
                                confidence: use.count >= 10 ? "high" : use.count >= 5 ? "medium" : "low",
                                scope: same.count >= minTripsForPattern ? "same_time" : "all")
    }
}
