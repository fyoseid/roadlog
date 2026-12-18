import Foundation

/// A maneuver on a route (js/nav/provider.js convertRoute).
public struct Step: Equatable, Sendable {
    public var index: Int
    public var type: String
    public var providerType: String
    /// left | slight_left | sharp_left | right | slight_right | sharp_right | straight | uturn, or nil
    public var modifier: String?
    public var location: [Double]
    public var atM: Double
    public var distanceM: Double
    public var durationS: Double
    public var name: String
    public var ref: String
    public var destinations: String
    public var exits: String
    public var roundaboutExit: Int?
    public var bearingAfter: Double?
    public var lanes: [Lane]?
    public var stopIndex: Int?
    public var stopName: String?
}

public struct Leg: Equatable, Sendable {
    public var index: Int
    public var endAtM: Double
    public var distanceM: Double
    public var durationS: Double
    public var stop: [Double]
    public var final: Bool
}

public struct TrafficRun: Equatable, Sendable { public var fromM: Double; public var toM: Double; public var level: String }
public struct LimitRun: Equatable, Sendable { public var fromM: Double; public var toM: Double; public var limit: Double? }
public struct RouteSign: Equatable, Sendable { public var id: String; public var type: String; public var lat: Double; public var lon: Double; public var atM: Double }

public struct LiveTraffic: Equatable, Sendable { public var alongM: Double; public var remainingS: Double; public init(alongM: Double, remainingS: Double) { self.alongM = alongM; self.remainingS = remainingS } }

public struct Route: Equatable, Sendable {
    public var id: String
    public var provider: String
    public var trafficAware: Bool
    public var distanceM: Double
    public var durationS: Double
    public var summary: String
    public var geometry: [[Double]]
    public var cumM: [Double]
    public var steps: [Step]
    public var legs: [Leg]
    public var stops: [[Double]] = []
    public var avoid: [String] = []
    public var avoidRequested: [String] = []
    public var avoidRelaxed = false
    public var durationTypicalS: Double?
    public var trafficDelayS: Double?
    public var traffic: [TrafficRun] = []
    public var routeSigns: [RouteSign] = []
    public var speedLimits: [LimitRun] = []
    public var roundTrip = false
    public var labels: [String] = []
    /// Fresh traffic time from a periodic check, scaled to what is left since then.
    public var liveTraffic: LiveTraffic? = nil

    /// Posted limit (mph) at a distance along the route, or nil.
    public func limitAt(_ alongM: Double) -> Double? {
        guard alongM.isFinite else { return nil }
        return speedLimits.first { alongM >= $0.fromM && alongM < $0.toM }?.limit ?? nil
    }
}

public struct RouteSet: Sendable {
    public var routes: [Route]
    public var provider: String
    public var trafficAware: Bool
    public var avoid: [String]
    public var avoidRequested: [String]
    public var avoidRelaxed = false
    public var origin: [Double]
    public var destination: [Double]
    public var stops: [[Double]]
    public var requestedAt: Date
    public var trafficError: String?
    public var roundTrip = false
    /// Set when the route is a traffic forecast for this departure (ms since 1970).
    public var departAt: Double? = nil
}

public struct RoutingError: Error, Equatable, Sendable {
    /// no_route | network | timeout | bad_response | unauthorized | rate_limited | aborted | too_many_stops | invalid
    public let code: String
    public let message: String
    public init(_ code: String, _ message: String) { self.code = code; self.message = message }
}
