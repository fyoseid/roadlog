import Foundation

/// Written and spoken turn instructions (port of the wording in js/routing.js).
public enum Wording {
    static func ord(_ n: Int) -> String {
        let suf = ["th", "st", "nd", "rd"]
        let a = (n % 100 - 20) % 10
        if a >= 1 && a < 4 { return "\(n)\(suf[a])" }
        if a == 0 { return "\(n)th" }
        let b = n % 100
        if b >= 0 && b < 4 { return "\(n)\(suf[b])" }
        return "\(n)th"
    }

    public static func stepText(_ s: Step?, _ destName: String = "") -> String {
        guard let s else { return "" }
        let road = !s.name.isEmpty && !s.ref.isEmpty && !s.name.contains(s.ref) ? "\(s.name) (\(s.ref))" : (!s.name.isEmpty ? s.name : s.ref)
        let onto = road.isEmpty ? "" : " onto " + road
        let m = s.modifier ?? ""
        let turns = ["uturn": "Make a U-turn", "sharp_right": "Turn sharp right", "right": "Turn right", "slight_right": "Bear right", "straight": "Go straight",
                     "slight_left": "Bear left", "left": "Turn left", "sharp_left": "Turn sharp left"]
        let turn = turns[m] ?? "Continue"
        let side = m.contains("left") ? "left" : m.contains("right") ? "right" : ""
        let onSide = side.isEmpty ? "" : ", on the \(side)"
        switch s.type {
        case "depart": return "Head \(Geo.compass(s.bearingAfter ?? 0))" + (road.isEmpty ? "" : " on " + road)
        case "arrive": return "Arrive at " + (destName.isEmpty ? "your destination" : destName) + onSide
        case "waypoint": return (s.stopName.map { "Arrive at \($0)" } ?? "Arrive at stop \((s.stopIndex ?? 0) + 1)") + onSide
        case "continue": return (!side.isEmpty || m == "uturn" ? turn : "Continue") + (road.isEmpty ? "" : (side.isEmpty ? " on " : " onto ") + road)
        case "merge": return "Merge" + (side.isEmpty ? "" : " " + side) + onto
        case "on_ramp": return "Take the ramp" + (side.isEmpty ? "" : " on the " + side) + (!road.isEmpty ? " to " + road : !s.destinations.isEmpty ? " toward " + s.destinations : "")
        case "off_ramp":
            let exit = s.exits.isEmpty ? "" : " " + (s.exits.split(separator: ";", omittingEmptySubsequences: false).first.map(String.init) ?? "")
            return "Take exit" + exit + (side.isEmpty ? "" : " on the " + side) + (!s.destinations.isEmpty ? " toward " + s.destinations : !road.isEmpty ? " to " + road : "")
        case "fork": return "Keep " + (side.isEmpty ? "straight" : side) + " at the fork" + onto
        case "roundabout": return "At the roundabout, take the \(ord(s.roundaboutExit.flatMap { $0 == 0 ? nil : $0 } ?? 1)) exit\(onto)"
        case "exit_roundabout": return "Exit the roundabout" + onto
        case "end_of_road": return turn + " at the end of the road" + onto
        default: return turn + onto
        }
    }

    public static func spokenDist(_ m: Double) -> String {
        let mi = m / 1609.344
        if mi < 0.2 { return "\(Int(jsRound(m * 3.28084 / 100)) * 100) feet" }
        if mi < 0.95 {
            switch jsRound(mi * 4) / 4 { case 0.5: return "half a mile"; case 0.75: return "three quarters of a mile"; default: return "a quarter mile" }
        }
        let r = Int(jsRound(mi))
        return "\(r)" + (r == 1 ? " mile" : " miles")
    }

    static let num = ["", "one", "two", "three", "four", "five", "six"]
    public static func laneHint(_ lanes: [Lane]?) -> String {
        guard let lanes, lanes.count >= 2 else { return "" }
        let ok = lanes.map(\.valid), n = ok.filter { $0 }.count
        guard n > 0, n != lanes.count, let first = ok.firstIndex(of: true), let last = ok.lastIndex(of: true), last - first + 1 == n else { return "" }
        let word = n < num.count ? num[n] : "\(n)"
        if first == 0 { return "Use the left " + (n == 1 ? "lane" : "\(word) lanes") }
        if last == lanes.count - 1 { return "Use the right " + (n == 1 ? "lane" : "\(word) lanes") }
        return n == 1 ? "Use the middle lane" : "Use the middle \(word) lanes"
    }

    public static func cueText(_ cue: Cue?, _ destName: String = "") -> String {
        guard let cue else { return "" }
        let s = cue.step, m = s.modifier ?? ""
        if cue.stage == "arrive" {
            let side = m.contains("left") ? " on the left" : m.contains("right") ? " on the right" : " ahead"
            return "\(destName.isEmpty ? "Your destination" : destName) is\(side)"
        }
        let text = stepText(s, destName)
        var head = cue.stage == "now" || !(cue.distanceM > 0) ? text : "In \(spokenDist(cue.distanceM)), \(text)"
        let lanes = cue.stage == "now" ? "" : laneHint(s.lanes)
        if !lanes.isEmpty { head += ". \(lanes)" }
        guard let then = cue.then else { return head }
        let nt = then.step.type == "arrive" ? "arrive at \(destName.isEmpty ? "your destination" : destName)" : stepText(then.step, destName)
        return "\(head), then \(nt.prefix(1).lowercased() + nt.dropFirst())"
    }
}
