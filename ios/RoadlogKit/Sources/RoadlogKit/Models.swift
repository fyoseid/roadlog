import Foundation

/// Plain values returned by the shared JavaScript engine (ios/engine/entry.js). Field names match the JS.
public struct Lane: Decodable, Equatable, Sendable {
    public let dirs: [String]
    public let valid: Bool
}

public struct RouteStep: Decodable, Equatable, Sendable {
    public let type: String?
    public let modifier: String?
    public let name: String?
    public let atM: Double?
    public let lanes: [Lane]?
    public let text: String?
}

public struct PlannedRoute: Decodable, Equatable, Sendable {
    public let distanceM: Double
    public let durationS: Double
    public let summary: String?
    public let provider: String?
    public let trafficAware: Bool
    /// [[lat, lon], ...]
    public let geometry: [[Double]]
    public let stops: [[Double]]
    public let labels: [String]
    public let roundTrip: Bool
    public let steps: [RouteStep]
}

public struct RoutePlan: Decodable, Sendable {
    public let routes: [PlannedRoute]
}

public struct NavStep: Decodable, Equatable, Sendable {
    public let type: String?
    public let modifier: String?
    public let name: String?
    public let lanes: [Lane]?
    public let text: String?
}

public struct NavState: Decodable, Equatable, Sendable {
    public let gps: String
    public let routeState: String
    public let alongM: Double?
    public let remainingM: Double?
    public let remainingS: Double?
    public let arrived: Bool
    public let reroute: Bool
    public let stopsPassed: Int
    public let stepIndex: Int?
    public let toManeuverM: Double?
    public let step: NavStep?
    public let etaMs: Double?
    public let snapped: [Double]?
}

public struct ReportAlert: Decodable, Equatable, Sendable {
    public let type: String
    public let label: String
    public let aheadM: Double
}

public struct TripSummary: Decodable, Equatable, Sendable {
    public let elapsedS: Double
    public let movingS: Double
    public let distanceM: Double
    public let maxSpeedMs: Double
    public let avgSpeedMs: Double
    public let currentMs: Double
}

public struct DriveUpdate: Decodable, Sendable {
    public let state: NavState
    /// Lines to speak now, in order.
    public let say: [String]
    public let limitMph: Double?
    public let over: Bool
    public let alerts: [ReportAlert]
    public let summary: TripSummary
}

public struct Fix: Sendable {
    public var lat: Double, lon: Double, acc: Double, speed: Double?, heading: Double?, t: Double
    public init(lat: Double, lon: Double, acc: Double, speed: Double?, heading: Double?, t: Double) {
        self.lat = lat; self.lon = lon; self.acc = acc; self.speed = speed; self.heading = heading; self.t = t
    }
    var js: [String: Any] {
        var d: [String: Any] = ["lat": lat, "lon": lon, "acc": acc, "t": t]
        if let speed, speed >= 0 { d["speed"] = speed }
        if let heading, heading >= 0 { d["heading"] = heading }
        return d
    }
}

public struct Report: Decodable, Identifiable, Equatable, Sendable {
    public let id: String
    public let type: String
    public let lat: Double
    public let lon: Double
    public let createdAt: Double
    public let confirmedAt: Double?
    public let expiresAt: Double
    public let confirms: Int?
    public let mine: Bool?
}

public struct AddReportResult: Decodable, Sendable {
    public let ok: Bool
    public let merged: Bool?
    public let code: String?
}

/// Report types, matching js/reports.js.
public enum ReportType: String, CaseIterable, Sendable {
    case police, crash, hazard, stalled, roadwork, closure, congestion
    public var label: String {
        switch self {
        case .police: "Police"; case .crash: "Crash"; case .hazard: "Object on road"; case .stalled: "Stalled vehicle"
        case .roadwork: "Road work"; case .closure: "Road closed"; case .congestion: "Heavy traffic"
        }
    }
    public var icon: String {
        switch self {
        case .police: "👮"; case .crash: "💥"; case .hazard: "⚠️"; case .stalled: "🚗"; case .roadwork: "🚧"; case .closure: "⛔"; case .congestion: "🐢"
        }
    }
}
