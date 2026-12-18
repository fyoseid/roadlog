import Foundation

/// Hazard and police reports, stored on this phone only (port of js/reports.js).
public final class Reports {
    public static let dedupeM = 150.0, rateMs = 10_000.0, maxReports = 200, notThereVotes = 2
    /// Same UserDefaults key the first (JavaScript-bridge) build used, so saved reports carry over.
    static let key = "roadlog.roadlog.reports.v1"
    private let defaults: UserDefaults
    private let now: () -> Double
    private var list: [Report] = []
    private var lastAdd = -Double.infinity

    public init(defaults: UserDefaults = .standard, now: @escaping () -> Double = { Date().timeIntervalSince1970 * 1000 }) {
        self.defaults = defaults; self.now = now
        list = load()
    }

    static func validLL(_ lat: Double, _ lon: Double) -> Bool { lat.isFinite && lon.isFinite && abs(lat) <= 90 && abs(lon) <= 180 && !(lat == 0 && lon == 0) }

    private func load() -> [Report] {
        guard let s = defaults.string(forKey: Self.key), let d = s.data(using: .utf8), let arr = try? JSONSerialization.jsonObject(with: d) as? [Any] else { return [] }
        return arr.compactMap { item -> Report? in
            guard let o = item as? [String: Any], let data = try? JSONSerialization.data(withJSONObject: o),
                  let r = try? JSONDecoder().decode(Report.self, from: data), ReportType(rawValue: r.type) != nil, Self.validLL(r.lat, r.lon) else { return nil }
            return r
        }
    }
    private func save() {
        if let d = try? JSONEncoder().encode(list), let s = String(data: d, encoding: .utf8) { defaults.set(s, forKey: Self.key) }
    }
    private func prune() {
        list = load(); let t = now(); let n = list.count
        list = list.filter { $0.expiresAt > t }
        if list.count != n { save() }
    }
    private static func ttlMs(_ type: String) -> Double { (ReportType(rawValue: type)?.ttlMin ?? 60) * 60_000 }

    public func active() -> [Report] { prune(); return list }

    public func add(type: String, lat: Double, lon: Double, heading: Double? = nil) -> AddReportResult {
        guard ReportType(rawValue: type) != nil else { return AddReportResult(ok: false, merged: nil, code: "bad_type") }
        guard Self.validLL(lat, lon) else { return AddReportResult(ok: false, merged: nil, code: "no_location") }
        let t = now()
        if t - lastAdd < Self.rateMs { return AddReportResult(ok: false, merged: nil, code: "too_soon") }
        prune()
        lastAdd = t
        if let i = list.firstIndex(where: { $0.type == type && Geo.hav([$0.lat, $0.lon], [lat, lon]) <= Self.dedupeM }) {
            list[i].confirmedAt = t; list[i].confirms = (list[i].confirms ?? 0) + 1; list[i].expiresAt = t + Self.ttlMs(type)
            save(); return AddReportResult(ok: true, merged: true, code: nil, report: list[i])
        }
        let alphabet = Array("0123456789abcdefghijklmnopqrstuvwxyz")
        let id = String(Int64(t), radix: 36) + String((0..<4).map { _ in alphabet.randomElement()! })
        let r = Report(id: id, type: type, lat: (lat * 1e5).rounded() / 1e5, lon: (lon * 1e5).rounded() / 1e5,
                       heading: heading.flatMap { $0.isFinite ? jsRound($0) : nil }, createdAt: t, confirmedAt: t, expiresAt: t + Self.ttlMs(type),
                       confirms: 0, notThere: 0, mine: true)
        list.append(r)
        if list.count > Self.maxReports { list.sort { ($0.confirmedAt ?? 0) > ($1.confirmedAt ?? 0) }; list = Array(list.prefix(Self.maxReports)) }
        save(); return AddReportResult(ok: true, merged: false, code: nil, report: r)
    }

    @discardableResult public func stillThere(_ id: String) -> Report? {
        prune(); guard let i = list.firstIndex(where: { $0.id == id }) else { return nil }
        let t = now(); list[i].confirmedAt = t; list[i].confirms = (list[i].confirms ?? 0) + 1; list[i].notThere = 0; list[i].expiresAt = t + Self.ttlMs(list[i].type)
        save(); return list[i]
    }

    /// Returns whether the report was removed, or nil if it no longer exists.
    @discardableResult public func notThere(_ id: String) -> Bool? {
        prune(); guard let i = list.firstIndex(where: { $0.id == id }) else { return nil }
        list[i].notThere = (list[i].notThere ?? 0) + 1
        var removed = false
        if list[i].mine == true || list[i].notThere! >= Self.notThereVotes { list.remove(at: i); removed = true }
        save(); return removed
    }

    public func clear() { list = []; save() }

    /// Reports on the route ahead: near the line, between alongM and alongM + maxM, nearest first.
    public static func ahead(route: Route, alongM: Double, reports: [Report], maxM: Double = 1600, nearM: Double = 40) -> [(report: Report, aheadM: Double)] {
        guard !route.geometry.isEmpty, !route.cumM.isEmpty, alongM.isFinite else { return [] }
        var out: [(report: Report, aheadM: Double)] = []
        for r in reports {
            let s = legacySnap(route.geometry, route.cumM, [r.lat, r.lon])
            let ahead = s.along - alongM
            if s.dist <= nearM && ahead >= 0 && ahead <= maxM { out.append((r, ahead)) }
        }
        jsSort(&out) { $0.aheadM - $1.aheadM }
        return out
    }

    /// js/geo.js snap() starting from the route start (lastI = 0).
    static func legacySnap(_ c: [[Double]], _ cum: [Double], _ p: [Double]) -> (dist: Double, along: Double) {
        let k = cos(p[0] * .pi / 180)
        var best = (dist: Double.infinity, along: 0.0)
        guard c.count > 1 else { return best }
        for i in 0..<(c.count - 1) {
            let ax = (c[i][1] - p[1]) * k, ay = c[i][0] - p[0], bx = (c[i + 1][1] - p[1]) * k, by = c[i + 1][0] - p[0]
            let dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy
            let t = max(0, min(1, L != 0 ? -(ax * dx + ay * dy) / L : 0))
            let qx = ax + t * dx, qy = ay + t * dy, d = (qx * qx + qy * qy).squareRoot() * 111_195
            if d < best.dist { best = (d, cum[i] + t * (cum[i + 1] - cum[i])) }
        }
        return best
    }
}
