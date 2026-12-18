import Foundation

/// One position report from the phone. t and nowMs are milliseconds since 1970.
public struct NavFix: Sendable {
    public var lat: Double, lon: Double, acc: Double, speed: Double?, heading: Double?, t: Double
    public init(lat: Double, lon: Double, acc: Double, speed: Double? = nil, heading: Double? = nil, t: Double) {
        self.lat = lat; self.lon = lon; self.acc = acc; self.speed = speed; self.heading = heading; self.t = t
    }
}

public struct NextStop: Equatable, Sendable { public var index: Int; public var toM: Double; public var location: [Double] }

/// What the navigator knows after a fix (js/nav/progress.js snapshot()).
public struct NavSnapshot: Equatable, Sendable {
    public var alongM: Double
    public var remainingM: Double
    public var remainingS: Double
    public var etaMs: Double?
    public var stepIndex: Int
    public var toManeuverM: Double
    public var step: Step?
    public var nextStep: Step?
    public var stopsPassed: Int
    public var nextStop: NextStop?
    public var snapped: [Double]?
    public var offsetM: Double?
    public var segIndex: Int
    public var fixAgeMs: Double?
    /// on_route | uncertain | off_route
    public var routeState: String
    /// ok | weak | lost
    public var gps: String
    public var arrived: Bool
    public var fixAccepted: Bool
    /// off_route | wrong_way, or nil
    public var reroute: String?
}

/// Provider-independent navigation progress (port of createNavigator in js/nav/progress.js).
public final class Navigator {
    public private(set) var route: Route
    private var measuredM = 0.0
    private let cfg: NavConfig
    private let offRouteFixes: Int, wrongWayFixes: Int, offRouteMinS: Double
    private var alongM = 0.0, segIndex = 0, offCount = 0, wrongCount = 0
    private var lastFixAt: Double?, firstUpdateAt: Double?, lastProgressAt: Double?
    private var lastMatch: Match?, lastFix: [Double]?
    private var gps = "weak"
    private var rejectedJump = false
    private var offSince: Double?
    private var skewMs = 0.0, skewKnown = false, skewCand: [(t: Double, now: Double, off: Double)] = [], lastInRangeAt = -Double.infinity
    private var fixAgeMs: Double?

    public init(route: Route, config: NavConfig = NavConfig()) throws {
        cfg = config
        offRouteFixes = max(1, config.offRouteFixes)
        wrongWayFixes = max(1, config.wrongWayFixes)
        offRouteMinS = config.offRouteMinS.map { max(0, $0) } ?? Double(max(1, config.offRouteFixes) - 1)
        self.route = route
        try prepare(route)
    }

    private func prepare(_ input: Route) throws {
        let g = input.geometry
        guard g.count >= 2 else { throw RoutingError("invalid", "route must contain at least two geometry points") }
        guard g.allSatisfy({ $0.count >= 2 && $0[0].isFinite && $0[1].isFinite && abs($0[0]) <= 90 && abs($0[1]) <= 180 }) else {
            throw RoutingError("invalid", "route contains an invalid coordinate")
        }
        let measured = Geo.cumulative(g)
        let m = measured[measured.count - 1]
        let c = input.cumM
        var validCum = c.count == g.count && c.allSatisfy(\.isFinite) && c.first == 0
        if validCum { for i in 1..<c.count where c[i] < c[i - 1] { validCum = false; break } }
        validCum = validCum && abs(c[c.count - 1] - m) <= max(5, m * 0.01)
        var r = input
        r.cumM = validCum ? c : measured
        r.distanceM = input.distanceM.isFinite && input.distanceM > 0 ? input.distanceM : m
        r.durationS = input.durationS.isFinite && input.durationS >= 0 ? input.durationS : 0
        var ordered = input.steps.enumerated().map { (o, s) -> (Int, Step) in var s = s; s.atM = clamp(s.atM.isFinite ? s.atM : 0, 0, m); return (o, s) }
        ordered.sort { $0.1.atM != $1.1.atM ? $0.1.atM < $1.1.atM : $0.0 < $1.0 }
        r.steps = ordered.enumerated().map { i, p in var s = p.1; s.index = i; return s }
        route = r; measuredM = m
    }

    private func stepIndexAt(_ d: Double) -> Int {
        if let f = route.steps.indices.first(where: { $0 > 0 && route.steps[$0].atM > d + 8 }) { return f }
        return max(0, route.steps.count - 1)
    }

    private func snapshot(_ nowMs: Double, _ reroute: String? = nil, _ allowArrival: Bool = false) -> NavSnapshot {
        let progress = clamp(alongM, 0, measuredM)
        let fraction = measuredM > 0 ? progress / measuredM : 0
        let remainingM = max(0, route.distanceM - fraction * route.distanceM)
        var remainingS = max(0, route.durationS * (1 - fraction))
        if let live = route.liveTraffic, live.remainingS.isFinite, live.alongM.isFinite, progress >= live.alongM - 50 {
            let span = max(1, measuredM - live.alongM)
            remainingS = max(0, live.remainingS * clamp((measuredM - progress) / span, 0, 1))
        }
        let index = stepIndexAt(progress)
        let step = index < route.steps.count ? route.steps[index] : nil
        let next = index + 1 < route.steps.count ? route.steps[index + 1] : nil
        let atM = step?.atM ?? route.distanceM
        let dest = route.geometry[route.geometry.count - 1]
        let destD = lastFix.map { Geo.hav($0, dest) } ?? .infinity
        let stopLegs = route.legs.filter { !$0.final && $0.endAtM.isFinite }
        let stopsPassed = stopLegs.filter { $0.endAtM <= progress + 15 }.count
        let nextStop = stopsPassed < stopLegs.count ? NextStop(index: stopsPassed, toM: max(0, stopLegs[stopsPassed].endAtM - progress), location: stopLegs[stopsPassed].stop) : nil
        let arrived = allowArrival && gps == "ok" && offCount == 0 && wrongCount == 0 && remainingM <= cfg.arriveRadiusM && destD <= cfg.arriveRadiusM
        let offLong = offSince != nil && lastFixAt != nil && (lastFixAt! - offSince!) / 1000 >= offRouteMinS
        let state = (offCount >= offRouteFixes && offLong) || wrongCount >= wrongWayFixes ? "off_route"
            : offCount > 0 || wrongCount > 0 || lastMatch == nil || rejectedJump ? "uncertain" : "on_route"
        return NavSnapshot(alongM: progress, remainingM: remainingM, remainingS: remainingS, etaMs: nowMs.isFinite ? nowMs + remainingS * 1000 : nil,
                           stepIndex: index, toManeuverM: max(0, atM - progress), step: step, nextStep: next, stopsPassed: stopsPassed, nextStop: nextStop,
                           snapped: lastMatch?.snapped, offsetM: lastMatch?.distanceM, segIndex: lastMatch?.segmentIndex ?? segIndex, fixAgeMs: fixAgeMs,
                           routeState: state, gps: gps, arrived: arrived, fixAccepted: allowArrival, reroute: arrived ? nil : reroute)
    }

    private static func validFix(_ f: NavFix) -> Bool { f.lat.isFinite && f.lon.isFinite && abs(f.lat) <= 90 && abs(f.lon) <= 180 }

    /// Feed a fix, or nil for a watchdog tick with no new position.
    public func update(_ fix: NavFix?, nowMs inNow: Double) -> NavSnapshot {
        let nowMs = inNow.isFinite ? inNow : Date().timeIntervalSince1970 * 1000
        if firstUpdateAt == nil { firstUpdateAt = nowMs }
        let gpsAgeMs = cfg.gpsLostS * 1000
        guard let fix else {
            if let l = lastFixAt { if nowMs - l >= gpsAgeMs { gps = "lost" } }
            else if nowMs - firstUpdateAt! >= gpsAgeMs { gps = "lost" }
            return snapshot(nowMs)
        }
        var age = nowMs - fix.t - skewMs
        if fix.t.isFinite && Self.validFix(fix) {
            if age >= -1000 && age < gpsAgeMs {
                lastInRangeAt = nowMs; skewCand = []
                if skewKnown && age < 0 { skewMs += age; age = 0 }
            } else if age < -1000 && nowMs - lastInRangeAt > gpsAgeMs {
                if let prev = skewCand.last, !(fix.t > prev.t && abs((fix.t - prev.t) - (nowMs - prev.now)) <= 1500) { skewCand = [] }
                skewCand.append((fix.t, nowMs, nowMs - fix.t))
                if skewCand.count >= 3 {
                    skewMs = skewCand.map(\.off).min()!; skewKnown = true; skewCand = []
                    age = nowMs - fix.t - skewMs; lastInRangeAt = nowMs
                }
            }
        }
        if !Self.validFix(fix) || !fix.acc.isFinite || fix.acc < 0 || !fix.t.isFinite || !(age < gpsAgeMs) || !(age >= -1000) || (lastFixAt != nil && fix.t <= lastFixAt!) {
            gps = nowMs - (lastFixAt ?? firstUpdateAt!) >= gpsAgeMs ? "lost" : "weak"
            offCount = 0; wrongCount = 0; offSince = nil
            return snapshot(nowMs)
        }
        rejectedJump = false
        fixAgeMs = max(0, age)
        lastFixAt = fix.t
        if fix.acc > cfg.weakAccuracyM {
            gps = "weak"; offCount = 0; wrongCount = 0; offSince = nil
            return snapshot(nowMs)
        }
        let heading = fix.heading.flatMap { $0.isFinite ? $0 : nil }
        let speed = fix.speed.flatMap { $0.isFinite && $0 >= 0 && $0 <= 67 ? $0 : nil } ?? 0
        var opts = MatchOptions(previousSegmentIndex: segIndex, preferForward: lastMatch != nil)
        if let heading, speed >= 2 { opts.heading = heading }
        let match = Matching.match(geometry: route.geometry, cumM: route.cumM, position: [fix.lat, fix.lon], opts)
        gps = "ok"
        let fixAt = fix.t
        if let lp = lastProgressAt {
            let elapsedS = max(0, (fixAt - lp) / 1000)
            let plausible = min(90, max(80, speed * 2 + 20))
            if match.distanceM <= cfg.offRouteM && match.alongM - alongM > plausible * max(elapsedS, 0.25) + 30 {
                rejectedJump = true
                return snapshot(nowMs)
            }
        }
        lastMatch = match
        lastFix = [fix.lat, fix.lon]
        segIndex = match.segmentIndex
        if match.distanceM > cfg.offRouteM + max(0, fix.acc - 15) {
            offCount += 1
            if offSince == nil { offSince = fixAt }
        } else {
            offCount = 0; offSince = nil
            alongM = clamp(max(alongM, match.alongM), 0, measuredM)
            lastProgressAt = fixAt
        }
        var reroute: String? = nil
        let offLong = offSince != nil && (fixAt - offSince!) / 1000 >= offRouteMinS
        if offCount >= offRouteFixes && offLong { reroute = "off_route" }
        if let heading, speed >= 2, match.distanceM <= cfg.offRouteM {
            let delta = abs(jsMod(heading - match.bearing + 540, 360) - 180)
            wrongCount = delta >= cfg.wrongWayAngleDeg ? wrongCount + 1 : 0
            if wrongCount >= wrongWayFixes && reroute == nil { reroute = "wrong_way" }
        } else { wrongCount = 0 }
        return snapshot(nowMs, reroute, true)
    }

    public func setRoute(_ next: Route) throws {
        try prepare(next)
        alongM = 0; segIndex = 0; offCount = 0; offSince = nil; wrongCount = 0; lastProgressAt = nil; lastMatch = nil; lastFix = nil; rejectedJump = false
    }
}
