import Foundation

/// GPS-to-route matching, ported from js/nav/matching.js.
public struct Match: Equatable, Sendable {
    public var distanceM: Double
    public var alongM: Double
    public var segmentIndex: Int
    public var fraction: Double
    public var snapped: [Double]
    public var bearing: Double
}

struct MatchOptions {
    var previousSegmentIndex: Int? = nil
    var heading: Double? = nil
    var headingWindowM: Double = 8
    var preferForward = false
    var localWindow = 40
    var localMaxDistanceM = 15.0
}

enum Matching {
    static func project(_ p: [Double], _ a: [Double], _ b: [Double], _ i: Int, _ cumM: [Double]) -> Match {
        let latScale = 111_195.0
        let lonScale = latScale * cos(p[0] * .pi / 180)
        let ax = (a[1] - p[1]) * lonScale, ay = (a[0] - p[0]) * latScale
        let bx = (b[1] - p[1]) * lonScale, by = (b[0] - p[0]) * latScale
        let dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy
        let f = len2 != 0 ? max(0, min(1, -(ax * dx + ay * dy) / len2)) : 0
        let x = ax + f * dx, y = ay + f * dy
        return Match(distanceM: (x * x + y * y).squareRoot(), alongM: cumM[i] + f * (cumM[i + 1] - cumM[i]), segmentIndex: i, fraction: f,
                     snapped: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], bearing: Geo.bearing(a, b))
    }

    /// Nearest point on the route, preferring local continuity (and the heading on overlapping legs).
    static func match(geometry: [[Double]], cumM: [Double], position: [Double], _ o: MatchOptions = MatchOptions()) -> Match {
        let n = geometry.count
        func scan(_ from: Int, _ to: Int) -> Match? {
            guard from < to else { return nil }
            var cands: [Match] = []; cands.reserveCapacity(to - from)
            var minD = Double.infinity
            for i in from..<to { let c = project(position, geometry[i], geometry[i + 1], i, cumM); cands.append(c); if c.distanceM < minD { minD = c.distanceM } }
            let hasHeading = o.heading?.isFinite == true
            let window = max(0, o.headingWindowM)
            var eligible = cands.filter { $0.distanceM <= minD + (hasHeading ? window : 0.01) }
            func hd(_ c: Match) -> Double { hasHeading ? abs(jsMod(o.heading! - c.bearing + 540, 360) - 180) : 0 }
            jsSort(&eligible) { x, y in
                let delta = hd(x) - hd(y)
                if abs(delta) > 0.1 { return delta }
                if o.preferForward && x.segmentIndex != y.segmentIndex { return Double(y.segmentIndex - x.segmentIndex) }
                if let last = o.previousSegmentIndex {
                    let cont = abs(x.segmentIndex - last) - abs(y.segmentIndex - last)
                    if cont != 0 { return Double(cont) }
                }
                return x.distanceM - y.distanceM
            }
            return eligible.first
        }
        let window = max(1, o.localWindow)
        if let last = o.previousSegmentIndex, last >= 0, last < n - 1 {
            let from = max(0, last - window), to = min(n - 1, last + window + 1)
            let local = scan(from, to)
            let edge = (from > 0 && local?.segmentIndex == from) || (to < n - 1 && local?.segmentIndex == to - 1)
            if let local, !edge, local.distanceM <= o.localMaxDistanceM { return local }
        }
        return scan(0, n - 1)!
    }
}
