import Foundation

/// Smooth car movement between GPS fixes (port of js/nav/glide.js).
public final class Glide {
    public static let maxAheadS = 1.0, backtrackM = 30.0, maxSpeedMs = 67.0
    private var geometry: [[Double]] = [], cumM: [Double] = []
    private var last: (lat: Double, lon: Double, t: Double, alongM: Double?, speed: Double)?
    private var shownAlong: Double?
    public init() {}

    public func setRoute(_ r: Route?) {
        if let r, r.geometry.count > 1, r.cumM.count == r.geometry.count { geometry = r.geometry; cumM = r.cumM } else { geometry = []; cumM = [] }
        last = nil; shownAlong = nil
    }

    public func fix(lat: Double, lon: Double, speedMps: Double?, t: Double, alongM: Double?) {
        guard t.isFinite, lat.isFinite, lon.isFinite else { return }
        let a = alongM.flatMap { $0.isFinite ? $0 : nil }
        let onRoute = !geometry.isEmpty && a != nil
        if onRoute, let s = shownAlong, a! < s - Self.backtrackM { shownAlong = nil }
        let sp = speedMps.flatMap { $0.isFinite && $0 > 0 ? min($0, Self.maxSpeedMs) : nil } ?? 0
        last = (lat, lon, t, onRoute ? a : nil, sp)
        if !onRoute { shownAlong = nil }
    }

    /// Where to draw the car at time t (ms), or nil before the first fix.
    public func at(_ t: Double) -> CarPosition? {
        guard let last else { return nil }
        guard let a = last.alongM, !geometry.isEmpty else { return CarPosition(lat: last.lat, lon: last.lon, alongM: nil) }
        let s = t.isFinite ? min(max(0, (t - last.t) / 1000), Self.maxAheadS) : 0
        var along = min(cumM[cumM.count - 1], a + last.speed * s)
        if let sh = shownAlong, along < sh { along = sh }
        shownAlong = along
        var lo = 0, hi = cumM.count - 1
        while hi - lo > 1 { let mid = (lo + hi) >> 1; if cumM[mid] < along { lo = mid } else { hi = mid } }
        let ca = cumM[lo], cb = cumM[hi], f = cb > ca ? min(1, max(0, (along - ca) / (cb - ca))) : 0
        return CarPosition(lat: geometry[lo][0] + (geometry[hi][0] - geometry[lo][0]) * f, lon: geometry[lo][1] + (geometry[hi][1] - geometry[lo][1]) * f,
                           alongM: jsRound(along * 1000) / 1000)
    }
}
