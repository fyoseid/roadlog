import Foundation

/// Where you left the car (build-order step 8). Saved on this phone when a real drive arrives.
public struct ParkedCar: Codable, Equatable, Sendable {
    public var lat: Double
    public var lon: Double
    /// When the car was parked (ms since 1970).
    public var at: Double
    public var placeName: String
    /// true when GPS was too rough at arrival and the destination's position was used instead.
    public var approximate: Bool

    /// GPS better than this (metres) counts as the car's real spot.
    public static let goodAccuracyM = 50.0

    /// The parked spot from the last GPS fix of a drive, or the destination when that fix is missing
    /// or rough. nil when neither is usable.
    public static func at(fix: Fix?, destination: [Double]?, placeName: String, now: Double) -> ParkedCar? {
        if let f = fix, Geo.validPoint([f.lat, f.lon]), f.acc.isFinite, f.acc >= 0, f.acc <= goodAccuracyM {
            return ParkedCar(lat: f.lat, lon: f.lon, at: now, placeName: placeName, approximate: false)
        }
        if let d = destination, Geo.validPoint(d) { return ParkedCar(lat: d[0], lon: d[1], at: now, placeName: placeName, approximate: true) }
        return nil
    }
}

/// Keeps one parked car in UserDefaults.
public struct ParkedCarStore {
    public static let key = "roadlog.parkedCar.v1"
    let defaults: UserDefaults
    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }
    public func load() -> ParkedCar? { defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(ParkedCar.self, from: $0) } }
    public func save(_ p: ParkedCar) { if let d = try? JSONEncoder().encode(p) { defaults.set(d, forKey: Self.key) } }
    public func clear() { defaults.removeObject(forKey: Self.key) }
}

/// "Share my ETA" as a plain text message: no account, no server. Sent through the share sheet.
public enum ShareETA {
    /// A map link that opens in Apple Maps on iPhone and in a browser elsewhere.
    public static func mapLink(lat: Double, lon: Double, name: String) -> String {
        let q = name.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        return "https://maps.apple.com/?ll=\(String(format: "%.5f,%.5f", lat, lon))&q=\(q)"
    }

    /// e.g. "I'm on my way to Olathe Medical Center. I should get there around 5:42 PM (about 12 min).
    /// Map: https://maps.apple.com/…". nil without a usable arrival time.
    public static func text(destName: String, lat: Double, lon: Double, etaMs: Double?, now: Double,
                            timeZone: TimeZone = .current, locale: Locale = .current) -> String? {
        guard let eta = etaMs, eta.isFinite, eta >= now else { return nil }
        let f = DateFormatter(); f.timeZone = timeZone; f.locale = locale; f.dateStyle = .none; f.timeStyle = .short
        let mins = max(1, Int(((eta - now) / 60000).rounded()))
        let left = mins < 60 ? "\(mins) min" : "\(mins / 60) h \(mins % 60) min"
        let name = destName.isEmpty ? "my destination" : destName
        return "I'm on my way to \(name). I should get there around \(f.string(from: Date(timeIntervalSince1970: eta / 1000))) (about \(left)). Map: \(mapLink(lat: lat, lon: lon, name: name))"
    }
}
