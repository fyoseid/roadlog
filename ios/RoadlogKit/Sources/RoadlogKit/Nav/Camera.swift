import Foundation

/// Driving camera rule (port of js/nav/camera.js): zoom, heading-up bearing and 3D tilt from speed and
/// the distance to the next turn.
public enum CameraRule {
    public static let slowMs = 8.0, fastMs = 32.0, nearZoom = 17.0, farZoom = 14.0, turnZoom = 17.5
    public static let turnNearM = 150.0, turnLeadS = 12.0, headingMinMs = 2.0, zoomRate = 0.5
    public static let pitchDrive = 45.0, pitchFast = 30.0, pitchTurn = 55.0
    static let quiet: Set<String> = ["depart", "continue", "arrive"]

    public static func target(speedMps: Double?, toManeuverM: Double?, stepType: String?, modifier: String?) -> (zoom: Double, pitch: Double) {
        let v = speedMps.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } ?? 0
        let t = clamp((v - slowMs) / (fastMs - slowMs), 0, 1)
        var zoom = nearZoom + (farZoom - nearZoom) * t
        var pitch = pitchDrive + (pitchFast - pitchDrive) * t
        let m = modifier ?? ""
        let turn = !quiet.contains(stepType ?? "") || (stepType == "continue" && (m.contains("left") || m.contains("right") || m.contains("uturn")))
        if turn, let d = toManeuverM, d.isFinite, d >= 0 {
            let near = max(turnNearM, v * turnLeadS), far = near * 2.5
            let k = d <= near ? 1 : d >= far ? 0 : (far - d) / (far - near)
            zoom += (turnZoom - zoom) * k
            pitch += (pitchTurn - pitch) * k
        }
        return (zoom, pitch)
    }
}

/// Stateful camera: limits zoom change to 0.5 a second and holds the heading while stopped.
public final class DriveCamera {
    private var zoom: Double?, bearing: Double?, lastT: Double?
    public init() {}

    public func update(speedMps: Double?, heading: Double?, toManeuverM: Double?, stepType: String?, modifier: String?, routeBearing: Double?, t: Double?) -> CameraView {
        let target = CameraRule.target(speedMps: speedMps, toManeuverM: toManeuverM, stepType: stepType, modifier: modifier)
        let tt = t.flatMap { $0.isFinite ? $0 : nil } ?? lastT
        let dt: Double? = (lastT != nil && tt != nil) ? clamp((tt! - lastT!) / 1000, 0, 5) : nil
        if zoom == nil || dt == nil { zoom = target.zoom }
        else { zoom! += clamp(target.zoom - zoom!, -CameraRule.zoomRate * dt!, CameraRule.zoomRate * dt!) }
        let moving = (speedMps.map { $0.isFinite && $0 >= CameraRule.headingMinMs }) ?? false
        if moving, let h = heading, h.isFinite { bearing = jsMod(jsMod(h, 360) + 360, 360) }
        else if bearing == nil, let rb = routeBearing, rb.isFinite { bearing = jsMod(jsMod(rb, 360) + 360, 360) }
        if let tt { lastT = tt }
        return CameraView(zoom: jsRound(zoom! * 1000) / 1000, bearing: bearing.map { jsRound($0 * 10) / 10 } ?? 0, pitch: jsRound(target.pitch * 10) / 10)
    }
    public func reset() { zoom = nil; bearing = nil; lastT = nil }
}
