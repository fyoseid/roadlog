import Foundation

/// Tunable numbers and services, ported from js/config.js (same values).
public enum Config {
    public static var osrmRouter = "https://router.project-osrm.org/route/v1/driving/"
    public static var mapboxDirections = "https://api.mapbox.com/directions/v5/mapbox/driving-traffic/"
    /// Live traffic needs a Mapbox token that allows the iPhone app (the web token is restricted to the
    /// website). Empty = no traffic: routes come from the OSRM demo server.
    public static var mapboxToken = ""
    public static var timeoutS = 10.0
    public static var mapboxTimeoutS = 6.0
    public static let maxStops = 8
    public static let avoidTypes = ["motorway", "toll", "ferry"]
}

public struct GPSConfig: Sendable {
    public var maxAccuracyM = 30.0, maxSpeedMs = 67.0, maxAccelMs2 = 8.0, movingSpeedMs = 1.3
    public var maxGapS = 30.0, sustainSamples = 3, speedAgreeMs = 6.0, minSampleGapS = 0.5
    public init() {}
}

public struct NavConfig: Sendable {
    public var arriveRadiusM = 35.0, offRouteM = 55.0, offRouteFixes = 3, rerouteCooldownMs = 12_000.0
    public var gpsLostS = 10.0, weakAccuracyM = 50.0, maxAlternatives = 3
    public var wrongWayAngleDeg = 135.0, wrongWayFixes = 2
    public var offRouteMinS: Double? = nil
    public init() {}
}
