import Foundation

/// A recorded real drive (build-order step 2): the route service's answers, every raw GPS fix, and what
/// the phone said after each one. tests/recorded-drives.test.js (web engine) and ReplayTests (Swift engine)
/// play it back and check both say the same thing at the same fix. Nothing personal beyond the drive itself.
public struct DriveRecording: Codable, Equatable, Sendable {
    public struct Plan: Codable, Equatable, Sendable {
        public var from: [Double]
        public var to: [Double]
        public var stops: [[Double]]
        public var roundTrip: Bool
        public var avoid: [String]
        public var routeIndex: Int
        public var destName: String
        public init(from: [Double], to: [Double], stops: [[Double]] = [], roundTrip: Bool = false, avoid: [String] = [], routeIndex: Int = 0, destName: String) {
            self.from = from; self.to = to; self.stops = stops; self.roundTrip = roundTrip; self.avoid = avoid; self.routeIndex = routeIndex; self.destName = destName
        }
    }
    /// One answer from the route service. status 0 = no answer (network error).
    public struct Response: Codable, Equatable, Sendable { public var status: Int; public var body: String }
    public struct RecordedFix: Codable, Equatable, Sendable {
        public var lat: Double, lon: Double, acc: Double, speed: Double?, heading: Double?, t: Double
    }
    public struct Reroute: Codable, Equatable, Sendable { public var from: [Double]; public var heading: Double? }
    /// Either a fix with what was said after it, or a reroute request.
    public struct Event: Codable, Equatable, Sendable {
        public var fix: RecordedFix?
        public var said: [String]?
        public var reroute: Reroute?
    }

    public var version = 1
    public var startedAt: Double
    /// true when the phone had a Mapbox token (live traffic path); replay uses the same path.
    public var traffic: Bool
    public var plan: Plan
    public var responses: [Response]
    public var events: [Event] = []

    public init(startedAt: Double, traffic: Bool, plan: Plan, responses: [Response]) {
        self.startedAt = startedAt; self.traffic = traffic; self.plan = plan; self.responses = responses
    }
    public mutating func add(fix: Fix, said: [String]) {
        events.append(Event(fix: RecordedFix(lat: fix.lat, lon: fix.lon, acc: fix.acc, speed: fix.speed, heading: fix.heading, t: fix.t), said: said))
    }
    public mutating func add(reroute from: [Double], heading: Double?) { events.append(Event(reroute: Reroute(from: from, heading: heading))) }

    public func json() throws -> Data {
        let e = JSONEncoder(); e.outputFormatting = [.sortedKeys]
        return try e.encode(self)
    }
}

/// Keeps the route service's answers while capturing is on (planning and rerouting), in order.
public final class ResponseLog: @unchecked Sendable {
    private let lock = NSLock()
    private var items: [DriveRecording.Response] = []
    private var on = false
    public init() {}
    func capture(_ yes: Bool) { lock.lock(); on = yes; lock.unlock() }
    func reset() { lock.lock(); items = []; lock.unlock() }
    func add(status: Int, data: Data) {
        lock.lock(); defer { lock.unlock() }
        if on { items.append(.init(status: status, body: String(decoding: data, as: UTF8.self))) }
    }
    public var responses: [DriveRecording.Response] { lock.lock(); defer { lock.unlock() }; return items }
}
