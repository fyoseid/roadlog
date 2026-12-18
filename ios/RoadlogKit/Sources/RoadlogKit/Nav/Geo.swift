import Foundation

/// Geometry helpers, ported from js/geo.js. Points are [lat, lon].
public enum Geo {
    static let earthR = 6_371_000.0
    @inline(__always) static func rad(_ d: Double) -> Double { d * .pi / 180 }

    /// Metres between [lat, lon] points (haversine).
    public static func hav(_ a: [Double], _ b: [Double]) -> Double {
        let dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1])
        let x = pow(sin(dLat / 2), 2) + cos(rad(a[0])) * cos(rad(b[0])) * pow(sin(dLon / 2), 2)
        return 2 * earthR * asin(sqrt(x))
    }

    public static func bearing(_ a: [Double], _ b: [Double]) -> Double {
        let y = sin(rad(b[1] - a[1])) * cos(rad(b[0]))
        let x = cos(rad(a[0])) * sin(rad(b[0])) - sin(rad(a[0])) * cos(rad(b[0])) * cos(rad(b[1] - a[1]))
        return jsMod(atan2(y, x) * 180 / .pi + 360, 360)
    }

    public static func compass(_ b: Double) -> String {
        let names = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"]
        let i = Int(jsRound(jsMod(jsMod(b, 360) + 360, 360) / 45)) % 8
        return names[i]
    }

    public static func cumulative(_ coords: [[Double]]) -> [Double] {
        var cum = [0.0]
        cum.reserveCapacity(coords.count)
        if coords.count > 1 { for i in 1..<coords.count { cum.append(cum[i - 1] + hav(coords[i - 1], coords[i])) } }
        return cum
    }

    public static func validPoint(_ p: [Double]?) -> Bool {
        guard let p, p.count == 2, p[0].isFinite, p[1].isFinite else { return false }
        return abs(p[0]) <= 90 && abs(p[1]) <= 180
    }
}

/// JavaScript `%` (sign follows the dividend), so ported formulas give identical results.
@inline(__always) func jsMod(_ a: Double, _ b: Double) -> Double { a.truncatingRemainder(dividingBy: b) }
/// JavaScript `Math.round` (halves round up, toward +infinity).
@inline(__always) func jsRound(_ x: Double) -> Double { (x + 0.5).rounded(.down) }
@inline(__always) func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { max(lo, min(hi, v)) }

/// V8's binary insertion sort (what Array.prototype.sort uses for short arrays). The JS comparators
/// ported here are not always transitive, so using the same algorithm keeps results identical.
func jsSort<T>(_ a: inout [T], _ cmp: (T, T) -> Double) {
    guard a.count > 1 else { return }
    for i in 1..<a.count {
        let pivot = a[i]
        var left = 0, right = i
        while left < right {
            let mid = left + ((right - left) >> 1)
            if cmp(pivot, a[mid]) < 0 { right = mid } else { left = mid + 1 }
        }
        if left < i { a.remove(at: i); a.insert(pivot, at: left) }
    }
}
