import Foundation

/// A spoken turn cue (js/nav/guidance.js).
public struct Cue: Equatable, Sendable {
    public var stepIndex: Int
    /// advance | prepare | now | arrive
    public var stage: String
    public var step: Step
    public var distanceM: Double
    /// A second maneuver close behind this one, said together ("…, then …").
    public var then: (step: Step, gapM: Double)?
    public static func == (a: Cue, b: Cue) -> Bool {
        a.stepIndex == b.stepIndex && a.stage == b.stage && a.step == b.step && a.distanceM == b.distanceM && a.then?.step == b.then?.step && a.then?.gapM == b.then?.gapM
    }
}

public struct GuidanceResult: Sendable {
    public var stepIndex: Int
    public var distanceM: Double?
    /// unavailable | distant | advance | prepare | imminent | approach
    public var phase: String
    public var cue: Cue?
}

/// Turn-by-turn cue scheduler (port of createGuidance). Distances grow with speed.
public final class Guidance {
    private let advanceM: Double, prepareM: Double, nowM: Double
    private struct Key: Equatable { var index: Int; var type: String; var atM: Double }
    private var currentKey: Key?
    private var announced = Set<String>()
    private var carried: (key: Key, stages: [String])?

    public init(advanceM: Double = 800, prepareM: Double = 300, nowM: Double = 60) {
        self.advanceM = advanceM; self.prepareM = prepareM; self.nowM = nowM
    }

    public func reset() { currentKey = nil; announced = []; carried = nil }

    public func update(_ s: NavSnapshot, speedMps: Double?) -> GuidanceResult {
        let hasSpeed = speedMps.map { $0.isFinite && $0 > 0 } ?? false
        let speed = hasSpeed ? speedMps! : 0
        var adv = advanceM, prep = prepareM, now = nowM
        if hasSpeed {
            let dA = clamp(speed * 35, 400, 1400), dP = clamp(speed * 12, 150, 500), dN = clamp(speed * 2.5, 35, 100)
            adv = max(dA, dP, dN); prep = max(dP, dN); now = dN
        }
        let step = s.step
        let lagS = hasSpeed && (s.fixAgeMs?.isFinite ?? false) ? clamp(s.fixAgeMs! / 1000, 0, 2) : 0
        let distanceM: Double? = s.toManeuverM.isFinite ? max(0, s.toManeuverM - speed * lagS) : nil
        let key = step.map { Key(index: s.stepIndex, type: $0.type, atM: $0.atM) }
        if key != currentKey {
            currentKey = key
            announced = carried != nil && carried!.key == key ? Set(carried!.stages) : []
            carried = nil
        }
        var phase = "unavailable"
        if let step, let d = distanceM {
            if step.type == "arrive" { phase = d <= now ? "imminent" : "approach" }
            else if d <= now { phase = "imminent" } else if d <= prep { phase = "prepare" } else if d <= adv { phase = "advance" } else { phase = "distant" }
        }
        let reliable = s.gps == "ok" && s.routeState == "on_route"
        var result = GuidanceResult(stepIndex: s.stepIndex, distanceM: distanceM, phase: phase, cue: nil)
        guard let step, let d = distanceM, reliable, step.type != "depart" else { return result }
        var reached: [String] = []
        if step.type == "arrive" { if d <= now && !announced.contains("arrive") { reached = ["arrive"] } }
        else {
            if d <= adv && !announced.contains("advance") { reached.append("advance") }
            if d <= prep && !announced.contains("prepare") { reached.append("prepare") }
            if d <= now && !announced.contains("now") { reached.append("now") }
        }
        guard let stage = reached.last else { return result }
        announced.formUnion(reached)
        var cue = Cue(stepIndex: s.stepIndex, stage: stage, step: step, distanceM: d, then: nil)
        if (stage == "prepare" || stage == "now"), let next = s.nextStep {
            let gap = next.atM - step.atM
            if gap.isFinite && gap >= 0 && gap <= max(150, speed * 10) {
                cue.then = (next, gap)
                carried = (Key(index: s.stepIndex + 1, type: next.type, atM: next.atM), next.type == "arrive" ? [] : ["advance", "prepare"])
            }
        }
        result.cue = cue
        return result
    }
}
