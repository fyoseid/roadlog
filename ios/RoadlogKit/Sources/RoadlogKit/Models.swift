import Foundation

/// Plain values the engine returns to the app. Field names match the web app's engine (ios/engine/entry.js),
/// so the JavaScript reference engine used in tests decodes into the same types.
public struct Lane: Codable, Equatable, Sendable {
    public let dirs: [String]
    public let valid: Bool
}

public struct RouteStep: Codable, Equatable, Sendable {
    public let type: String?
    public let modifier: String?
    public let name: String?
    public let atM: Double?
    public let lanes: [Lane]?
    public let text: String?
}

public struct PlannedRoute: Codable, Equatable, Sendable {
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

public struct RoutePlan: Codable, Sendable {
    public let routes: [PlannedRoute]
}

public struct NavStep: Codable, Equatable, Sendable {
    public let type: String?
    public let modifier: String?
    public let name: String?
    public let lanes: [Lane]?
    public let text: String?
}

public struct NavState: Codable, Equatable, Sendable {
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

public struct ReportAlert: Codable, Equatable, Sendable {
    public let type: String
    public let label: String
    public let aheadM: Double
}

public struct TripSummary: Codable, Equatable, Sendable {
    public let elapsedS: Double
    public let movingS: Double
    public let distanceM: Double
    public let maxSpeedMs: Double
    public let avgSpeedMs: Double
    public let currentMs: Double
    public var movingAvgMs: Double = 0
    /// Direction of travel in degrees, once the car has moved.
    public var heading: Double? = nil
    public var samples: Int = 0
    public var used: Int = 0
    /// Fixes left out, by reason: accuracy, duplicate, jump, speed.
    public var rejected: [String: Int] = [:]
}

/// Where the driving map should look: web-style zoom level, heading-up bearing (degrees) and 3D tilt (degrees).
public struct CameraView: Codable, Equatable, Sendable {
    public let zoom: Double
    public let bearing: Double
    public let pitch: Double
    /// MapKit camera distance in metres for this zoom level.
    public var distanceM: Double { 156_543.0 * 400 / pow(2, zoom) }
}

/// Where to draw the car between GPS fixes.
public struct CarPosition: Codable, Equatable, Sendable {
    public let lat: Double
    public let lon: Double
    public let alongM: Double?
}

public struct DriveUpdate: Codable, Sendable {
    public let state: NavState
    /// Lines to speak now, in order.
    public let say: [String]
    public let limitMph: Double?
    public let over: Bool
    public let alerts: [ReportAlert]
    public let summary: TripSummary
    public var camera: CameraView? = nil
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

public struct Report: Codable, Identifiable, Equatable, Sendable {
    public var id: String
    public var type: String
    public var lat: Double
    public var lon: Double
    public var heading: Double?
    public var createdAt: Double
    public var confirmedAt: Double?
    public var expiresAt: Double
    public var confirms: Int?
    public var notThere: Int?
    public var mine: Bool?
}

public struct AddReportResult: Decodable, Sendable {
    public let ok: Bool
    public let merged: Bool?
    public let code: String?
    public var report: Report? = nil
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
    /// Minutes a report stays on the map unless someone confirms it.
    public var ttlMin: Double {
        switch self { case .police, .hazard, .stalled: 60; case .crash: 120; case .roadwork: 1440; case .closure: 720; case .congestion: 30 }
    }
    public var icon: String {
        switch self {
        case .police: "👮"; case .crash: "💥"; case .hazard: "⚠️"; case .stalled: "🚗"; case .roadwork: "🚧"; case .closure: "⛔"; case .congestion: "🐢"
        }
    }
}
