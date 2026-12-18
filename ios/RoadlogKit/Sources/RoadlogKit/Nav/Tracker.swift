import Foundation

/// GPS measurement for one trip (port of js/tracker.js). Feed fixes, read summary().
public final class Tracker {
    private let cfg: GPSConfig
    private let startT: Double
    private var last: NavFix?
    private var distance = 0.0, movingS = 0.0, maxSpeed = 0.0, current = 0.0
    public private(set) var heading: Double?
    private var window: [Double?] = []
    private var lastValid: (v: Double, t: Double)?
    public private(set) var path: [[Double]] = []
    private var jumps = 0
    public private(set) var samples = 0, used = 0
    public private(set) var rejected = ["accuracy": 0, "duplicate": 0, "jump": 0, "speed": 0]

    public init(startT: Double, config: GPSConfig = GPSConfig()) { self.startT = startT; cfg = config }

    private static func ok(_ v: Double?) -> Double? { v.flatMap { $0.isFinite && $0 >= 0 ? $0 : nil } }

    @discardableResult public func push(_ f: NavFix) -> Bool {
        samples += 1
        guard f.lat.isFinite, f.lon.isFinite, abs(f.lat) <= 90, abs(f.lon) <= 180, f.t.isFinite else { rejected["accuracy"]! += 1; return false }
        guard let acc = Self.ok(f.acc), acc <= cfg.maxAccuracyM else { rejected["accuracy"]! += 1; return false }
        let fSpeed = Self.ok(f.speed)
        guard let L = last else {
            last = f; used += 1; path.append([f.lat, f.lon])
            current = fSpeed.flatMap { $0 <= cfg.maxSpeedMs ? $0 : nil } ?? 0
            return true
        }
        let dt = (f.t - L.t) / 1000
        guard dt >= cfg.minSampleGapS else { rejected["duplicate"]! += 1; return false }
        let d = Geo.hav([L.lat, L.lon], [f.lat, f.lon])
        let derived = d / dt
        let noise = L.acc + f.acc
        if (d - noise) / dt > cfg.maxSpeedMs {
            rejected["jump"]! += 1
            jumps += 1
            if jumps >= 3 { last = f; jumps = 0 }
            return false
        }
        jumps = 0
        let reported = fSpeed.flatMap { $0 <= cfg.maxSpeedMs ? $0 : nil }
        var speed = reported ?? (dt >= 1 ? (d > noise ? min(derived, cfg.maxSpeedMs) : 0) : current)
        var valid: Double? = nil
        if let reported {
            if reported <= cfg.maxSpeedMs && abs(reported - derived) <= cfg.speedAgreeMs + noise / dt { valid = reported }
        } else if dt >= 1 && derived <= cfg.maxSpeedMs && d > noise { valid = derived }
        if let v = valid, let lv = lastValid, abs(v - lv.v) / ((f.t - lv.t) / 1000) > cfg.maxAccelMs2 { valid = nil }
        if valid == nil && speed > cfg.movingSpeedMs { rejected["speed"]! += 1 }
        if reported != nil && valid == nil { speed = d > noise ? min(derived, cfg.maxSpeedMs) : 0 }
        if let v = valid { lastValid = (v, f.t) }
        window.append(valid)
        if window.count > cfg.sustainSamples { window.removeFirst() }
        if window.count == cfg.sustainSamples, window.allSatisfy({ $0 != nil }) { maxSpeed = max(maxSpeed, window.map { $0! }.min()!) }
        let moving = dt <= cfg.maxGapS ? speed >= cfg.movingSpeedMs : derived >= cfg.movingSpeedMs
        if moving { movingS += dt }
        let real = reported != nil ? (speed >= cfg.movingSpeedMs || d > noise) : d > max(3, noise / 2)
        if real {
            distance += d
            if d > 3 { heading = Geo.bearing([L.lat, L.lon], [f.lat, f.lon]) }
            path.append([f.lat, f.lon])
        }
        current = speed
        last = f; used += 1
        return true
    }

    public func summary(_ nowT: Double) -> TripSummary {
        let elapsedS = max(0, (nowT - startT) / 1000)
        return TripSummary(elapsedS: elapsedS, movingS: movingS, distanceM: distance, maxSpeedMs: maxSpeed,
                           avgSpeedMs: elapsedS > 0 ? distance / elapsedS : 0, currentMs: current,
                           movingAvgMs: movingS > 0 ? distance / movingS : 0, heading: heading, samples: samples, used: used, rejected: rejected)
    }
}

/// Over-the-limit indicator with hysteresis (port of js/nav/speeding.js).
public final class SpeedWatch {
    public let overMph: Double, clearMph: Double, holdMs: Double
    private var over = false, since: Double?
    public init(overMph: Double = 5, clearMph: Double = 2, holdMs: Double = 3000) { self.overMph = overMph; self.clearMph = clearMph; self.holdMs = holdMs }

    public func update(speedMs: Double?, limitMph: Double?, gpsOk: Bool, t: Double) -> (over: Bool, byMph: Double?) {
        guard gpsOk, let sp = speedMs, sp.isFinite, sp >= 0, let lim = limitMph, lim.isFinite, lim > 0 else { over = false; since = nil; return (false, nil) }
        let by = sp * 2.236936 - lim
        if over { if by <= clearMph { over = false; since = nil } }
        else if by >= overMph { if since == nil { since = t }; if t - since! >= holdMs { over = true } }
        else { since = nil }
        return (over, over ? jsRound(by) : nil)
    }
    public func reset() { over = false; since = nil }
}
