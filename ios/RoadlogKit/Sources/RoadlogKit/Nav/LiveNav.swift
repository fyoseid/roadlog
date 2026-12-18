import Foundation

/// What the lock screen and Dynamic Island show during a drive (the Live Activity's content).
/// Kept free of ActivityKit so it builds and is tested on Linux; the app wraps it in ActivityAttributes.
public struct LiveNavContent: Codable, Hashable, Sendable {
    /// Next instruction, e.g. "Turn left onto Main St".
    public var instruction: String
    /// SF Symbol for the next maneuver.
    public var symbol: String
    /// Metres to the next maneuver, if known.
    public var toManeuverM: Double?
    public var remainingM: Double?
    public var remainingS: Double?
    /// Arrival time, ms since 1970.
    public var etaMs: Double?
    public var gpsLost: Bool
    public var arrived: Bool

    public init(instruction: String, symbol: String, toManeuverM: Double?, remainingM: Double?, remainingS: Double?,
                etaMs: Double?, gpsLost: Bool, arrived: Bool) {
        self.instruction = instruction; self.symbol = symbol; self.toManeuverM = toManeuverM
        self.remainingM = remainingM; self.remainingS = remainingS; self.etaMs = etaMs
        self.gpsLost = gpsLost; self.arrived = arrived
    }
}

public enum LiveNav {
    /// Build the lock-screen content from an engine update.
    public static func content(from u: DriveUpdate, destination: String) -> LiveNavContent {
        let s = u.state
        let gpsLost = s.gps != "ok"
        let instruction: String
        if s.arrived { instruction = "Arrived at \(destination)" }
        else if gpsLost { instruction = "GPS signal lost. Keep following the road." }
        else if let t = s.step?.text, !t.isEmpty { instruction = t }
        else { instruction = "Continue to \(destination)" }
        return LiveNavContent(instruction: instruction,
                              symbol: s.arrived ? "flag.checkered" : symbol(type: s.step?.type, modifier: s.step?.modifier),
                              toManeuverM: s.arrived ? nil : s.toManeuverM, remainingM: s.remainingM, remainingS: s.remainingS,
                              etaMs: s.etaMs, gpsLost: gpsLost, arrived: s.arrived)
    }

    /// The first screen of a drive, before any GPS fix.
    public static func starting(route: PlannedRoute, destination: String, now: Date = Date()) -> LiveNavContent {
        let first = route.steps.first
        return LiveNavContent(instruction: first?.text ?? "Head to \(destination)", symbol: symbol(type: first?.type, modifier: first?.modifier),
                              toManeuverM: nil, remainingM: route.distanceM, remainingS: route.durationS,
                              etaMs: (now.timeIntervalSince1970 + route.durationS) * 1000, gpsLost: false, arrived: false)
    }

    /// SF Symbol for an OSRM/Mapbox maneuver.
    public static func symbol(type: String?, modifier: String?) -> String {
        switch type {
        case "arrive": return "mappin.circle.fill"
        case "depart": return "location.north.fill"
        case "roundabout", "rotary", "exit roundabout", "exit rotary", "roundabout turn": return "arrow.triangle.turn.up.right.circle"
        case "merge": return "arrow.triangle.merge"
        case "fork":
            return modifier?.contains("left") == true ? "arrow.up.left" : "arrow.up.right"
        case "on ramp", "off ramp":
            return modifier?.contains("left") == true ? "arrow.up.left" : "arrow.up.right"
        default: break
        }
        switch modifier {
        case "left": return "arrow.turn.up.left"
        case "right": return "arrow.turn.up.right"
        case "slight left": return "arrow.up.left"
        case "slight right": return "arrow.up.right"
        case "sharp left": return "arrow.turn.left.down"
        case "sharp right": return "arrow.turn.right.down"
        case "uturn": return "arrow.uturn.down"
        default: return "arrow.up"
        }
    }

    /// US units like the app and website: feet (to 50 ft) under 0.1 mi, then miles.
    public static func distanceText(_ m: Double?) -> String {
        guard let m, m.isFinite, m >= 0 else { return "–" }
        let mi = m / 1609.344
        if mi < 0.1 { return "\(Int((m * 3.28084 / 50).rounded() * 50)) ft" }
        return mi < 10 ? String(format: "%.1f mi", mi) : "\(Int(mi.rounded())) mi"
    }

    /// Decides when to push new content to the Live Activity: right away when what the driver
    /// reads changes (instruction, GPS, arrival, the shown distance), otherwise at most every
    /// `refreshS` seconds so the arrival time stays fresh without updating on every GPS fix.
    public struct Throttle: Sendable {
        public var minGapS: Double
        public var refreshS: Double
        private var last: LiveNavContent?
        private var lastAt: Double = -.infinity

        public init(minGapS: Double = 1, refreshS: Double = 15) { self.minGapS = minGapS; self.refreshS = refreshS }

        public mutating func shouldPush(_ c: LiveNavContent, at t: Double) -> Bool {
            let elapsed = t - lastAt
            let push: Bool
            if let last {
                let important = last.instruction != c.instruction || last.symbol != c.symbol || last.gpsLost != c.gpsLost || last.arrived != c.arrived
                let shownChanged = LiveNav.distanceText(last.toManeuverM) != LiveNav.distanceText(c.toManeuverM)
                push = important || (shownChanged && elapsed >= minGapS) || elapsed >= refreshS
            } else { push = true }
            if push { last = c; lastAt = t }
            return push
        }
    }
}
