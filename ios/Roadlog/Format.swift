import Foundation

enum Fmt {
    /// US units, like the web app: feet under 0.1 mi, then miles.
    static func distance(_ m: Double?) -> String {
        guard let m, m.isFinite else { return "–" }
        let mi = m / 1609.344
        if mi < 0.1 { return "\(Int((m * 3.28084 / 50).rounded() * 50)) ft" }
        return mi < 10 ? String(format: "%.1f mi", mi) : "\(Int(mi.rounded())) mi"
    }
    static func duration(_ s: Double?) -> String {
        guard let s, s.isFinite else { return "–" }
        let min = Int((s / 60).rounded())
        return min < 60 ? "\(max(min, 1)) min" : "\(min / 60) h \(min % 60) min"
    }
    static func clock(_ ms: Double?) -> String {
        guard let ms, ms.isFinite else { return "–" }
        let f = DateFormatter(); f.timeStyle = .short
        return f.string(from: Date(timeIntervalSince1970: ms / 1000))
    }
    static func mph(_ ms: Double?) -> String {
        guard let ms, ms.isFinite, ms >= 0 else { return "–" }
        return "\(Int((ms * 2.23694).rounded()))"
    }
}
