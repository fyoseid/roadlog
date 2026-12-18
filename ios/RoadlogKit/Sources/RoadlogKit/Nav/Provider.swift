import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// MARK: - JSON helpers (JSONSerialization values behave like loose JS values)

/// A finite number (not a boolean), like JS `Number.isFinite(x)` on a parsed JSON value.
func jsonNum(_ v: Any?) -> Double? {
    guard let v, !isJSONBool(v) else { return nil }
    let d: Double
    if let n = v as? NSNumber { d = n.doubleValue } else if let x = v as? Double { d = x } else if let i = v as? Int { d = Double(i) } else { return nil }
    return d.isFinite ? d : nil
}
/// true/false in parsed JSON (on Apple platforms booleans arrive as NSNumber, so check the CF type).
func isJSONBool(_ v: Any) -> Bool {
    #if canImport(Darwin)
    if let n = v as? NSNumber { return CFGetTypeID(n) == CFBooleanGetTypeID() }
    return v is Bool
    #else
    if let n = v as? NSNumber { return String(cString: n.objCType) == "c" }
    return false
    #endif
}
/// JS `Number(x) || 0` for JSON numbers and numeric strings.
func jsonNum0(_ v: Any?) -> Double {
    if let d = jsonNum(v) { return d }
    if let s = v as? String, let d = Double(s.trimmingCharacters(in: .whitespaces)), d.isFinite { return d }
    return 0
}
/// JS `x || ''` for a string field.
func jsonStr(_ v: Any?) -> String { (v as? String) ?? "" }
func jsonBool(_ v: Any?) -> Bool {
    guard let v, isJSONBool(v) else { return false }
    return (v as? Bool) ?? (v as? NSNumber)?.boolValue ?? false
}
func jsonArr(_ v: Any?) -> [Any] { (v as? [Any]) ?? [] }
func jsonObj(_ v: Any?) -> [String: Any] { (v as? [String: Any]) ?? [:] }
/// [lon, lat] JSON pair -> [lat, lon], or nil.
func jsonLatLon(_ v: Any?) -> [Double]? {
    guard let a = v as? [Any], a.count == 2, let lon = jsonNum(a[0]), let lat = jsonNum(a[1]) else { return nil }
    return [lat, lon]
}

/// Converts router responses into Routes (port of js/nav/provider.js).
public enum Provider {
    static let typeMap: [String: String] = [
        "new name": "continue", "use lane": "continue", "notification": "continue",
        "on ramp": "on_ramp", "off ramp": "off_ramp",
        "end of road": "end_of_road", "exit roundabout": "exit_roundabout",
        "rotary": "roundabout", "exit rotary": "exit_roundabout",
    ]
    static let stepTypes: Set<String> = ["depart", "turn", "continue", "merge", "on_ramp", "off_ramp", "fork",
                                         "roundabout", "exit_roundabout", "end_of_road", "arrive", "waypoint"]
    static let modifiers: Set<String> = ["left", "slight left", "sharp left", "right", "slight right", "sharp right", "straight", "uturn"]
    static let laneDirs: Set<String> = ["uturn", "sharp_left", "left", "slight_left", "straight", "slight_right", "right", "sharp_right"]

    /// Lanes approaching a maneuver, or nil when there is nothing to choose.
    static func stepLanes(_ rawStep: [String: Any]) -> [Lane]? {
        guard let first = jsonArr(rawStep["intersections"]).first, let lanes = jsonObj(first)["lanes"] as? [Any], lanes.count >= 2 else { return nil }
        let out: [Lane] = lanes.map { l in
            let lo = jsonObj(l)
            var dirs: [String] = []
            for d in jsonArr(lo["indications"]) {
                var s = "\(d)".replacingOccurrences(of: " ", with: "_")
                if s == "none" { s = "straight" }
                if laneDirs.contains(s), !dirs.contains(s) { dirs.append(s) }
            }
            return Lane(dirs: dirs.isEmpty ? ["straight"] : dirs, valid: jsonBool(lo["valid"]))
        }
        let ok = out.filter(\.valid).count
        return ok > 0 && ok < out.count ? out : nil
    }

    static func convertRoute(_ raw: [String: Any], _ index: Int) throws -> Route {
        let coordsRaw = jsonArr(jsonObj(raw["geometry"])["coordinates"])
        var geometry: [[Double]] = []
        for p in coordsRaw {
            guard let a = p as? [Any], a.count == 2, let lon = jsonNum(a[0]), let lat = jsonNum(a[1]), abs(lon) <= 180, abs(lat) <= 90
            else { throw RoutingError("bad_response", "Routing provider returned an invalid route") }
            geometry.append([lat, lon])
        }
        guard geometry.count >= 2, let distance = jsonNum(raw["distance"]), distance >= 0, let duration = jsonNum(raw["duration"]), duration >= 0
        else { throw RoutingError("bad_response", "Routing provider returned an invalid route") }
        let cumM = Geo.cumulative(geometry)
        var steps: [Step] = [], legs: [Leg] = []
        var prevSeg = 0, prevAt = 0.0
        let rawLegs = jsonArr(raw["legs"])
        for (li, legAny) in rawLegs.enumerated() {
            let leg = jsonObj(legAny)
            let lastLeg = li == rawLegs.count - 1
            for sAny in jsonArr(leg["steps"]) {
                let s = jsonObj(sAny), m = jsonObj(s["maneuver"])
                let rawType = (m["type"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "continue"
                if li > 0 && rawType == "depart" { continue }
                guard let location = jsonLatLon(m["location"]), Geo.validPoint(location) else { continue }
                let (seg, along): (Int, Double)
                if rawType == "depart" && li == 0 { (seg, along) = (0, 0) } else {
                    let p = Matching.match(geometry: geometry, cumM: cumM, position: location,
                                           MatchOptions(previousSegmentIndex: prevSeg, preferForward: true, localWindow: 80))
                    (seg, along) = (p.segmentIndex, p.alongM)
                }
                prevSeg = seg
                let atM = max(prevAt, along); prevAt = atM
                let rawModifier = m["modifier"] as? String
                let normalized = rawType == "arrive" && !lastLeg ? "waypoint" : typeMap[rawType] ?? rawType.replacingOccurrences(of: " ", with: "_")
                if rawType == "arrive" {
                    legs.append(Leg(index: li, endAtM: atM, distanceM: jsonNum0(leg["distance"]), durationS: jsonNum0(leg["duration"]), stop: location, final: lastLeg))
                }
                steps.append(Step(
                    index: steps.count, type: stepTypes.contains(normalized) ? normalized : "continue", providerType: rawType,
                    modifier: rawModifier.flatMap { modifiers.contains($0) ? $0.replacingOccurrences(of: " ", with: "_") : nil },
                    location: location, atM: atM, distanceM: jsonNum0(s["distance"]), durationS: jsonNum0(s["duration"]),
                    name: jsonStr(s["name"]), ref: jsonStr(s["ref"]), destinations: jsonStr(s["destinations"]), exits: jsonStr(s["exits"]),
                    roundaboutExit: jsonNum(m["exit"]).map { Int($0) }, bearingAfter: jsonNum(m["bearing_after"]),
                    lanes: stepLanes(s), stopIndex: normalized == "waypoint" ? li : nil, stopName: nil))
            }
        }
        if let last = legs.last, last.final { legs[legs.count - 1].endAtM = cumM[cumM.count - 1] }
        let summary = rawLegs.compactMap { (jsonObj($0)["summary"] as? String).flatMap { $0.isEmpty ? nil : $0 } }.joined(separator: ", ")
        return Route(id: "r\(index)", provider: "osrm", trafficAware: false, distanceM: distance, durationS: duration, summary: summary,
                     geometry: geometry, cumM: cumM, steps: steps, legs: legs)
    }

    static let levels: Set<String> = ["low", "moderate", "heavy", "severe", "unknown"]

    static func withTraffic(_ route: inout Route, _ raw: [String: Any]) {
        route.provider = "mapbox"; route.trafficAware = true
        if let typical = jsonNum(raw["duration_typical"]), typical > 0 {
            route.durationTypicalS = typical
            route.trafficDelayS = max(0, route.durationS - typical)
        } else { route.durationTypicalS = nil; route.trafficDelayS = nil }
        var lv: [String] = []
        for leg in jsonArr(raw["legs"]) { for c in jsonArr(jsonObj(jsonObj(leg)["annotation"])["congestion"]) { let s = c as? String ?? ""; lv.append(levels.contains(s) ? s : "unknown") } }
        let n = route.cumM.count - 1
        var segs: [TrafficRun] = []
        if lv.count == n { for i in 0..<n {
            if let last = segs.last, last.level == lv[i] { segs[segs.count - 1].toM = route.cumM[i + 1] }
            else { segs.append(TrafficRun(fromM: route.cumM[i], toM: route.cumM[i + 1], level: lv[i])) }
        } }
        route.traffic = segs
        route.routeSigns = routeSigns(route, raw)
        route.speedLimits = speedLimits(route, raw)
    }

    static let flagTypes = [("traffic_signal", "traffic_signals"), ("stop_sign", "stop"), ("yield_sign", "give_way"), ("railway_crossing", "level_crossing")]

    static func routeSigns(_ route: Route, _ raw: [String: Any]) -> [RouteSign] {
        var out: [RouteSign] = []; var prevSeg = 0, prevAt = 0.0
        for leg in jsonArr(raw["legs"]) { for step in jsonArr(jsonObj(leg)["steps"]) { for xAny in jsonArr(jsonObj(step)["intersections"]) {
            let x = jsonObj(xAny)
            let types = flagTypes.filter { jsonBool(x[$0.0]) }.map(\.1)
            guard !types.isEmpty, let loc = jsonLatLon(x["location"]), Geo.validPoint(loc) else { continue }
            let m = Matching.match(geometry: route.geometry, cumM: route.cumM, position: loc, MatchOptions(previousSegmentIndex: prevSeg, preferForward: true, localWindow: 80))
            guard m.distanceM <= 25 else { continue }
            prevSeg = m.segmentIndex; let atM = max(prevAt, m.alongM); prevAt = atM
            for t in types {
                out.append(RouteSign(id: "route:\(t):\(String(format: "%.6f", loc[0])),\(String(format: "%.6f", loc[1]))", type: t, lat: loc[0], lon: loc[1], atM: atM))
            }
        } } }
        return out
    }

    static func speedLimits(_ route: Route, _ raw: [String: Any]) -> [LimitRun] {
        var vals: [Double?] = []
        for leg in jsonArr(raw["legs"]) { for vAny in jsonArr(jsonObj(jsonObj(leg)["annotation"])["maxspeed"]) {
            let v = vAny as? [String: Any]
            let n = jsonNum0(v?["speed"])
            if v == nil || jsonBool(v?["unknown"]) || jsonBool(v?["none"]) || !(n > 0) { vals.append(nil) }
            else { vals.append(jsRound((v?["unit"] as? String) == "mph" ? n : n / 1.609344)) }
        } }
        let n = route.cumM.count - 1
        guard vals.count == n else { return [] }
        var runs: [LimitRun] = []
        for i in 0..<n {
            if let last = runs.last, last.limit == vals[i] { runs[runs.count - 1].toM = route.cumM[i + 1] }
            else { runs.append(LimitRun(fromM: route.cumM[i], toM: route.cumM[i + 1], limit: vals[i])) }
        }
        return runs.contains { $0.limit != nil } ? runs : []
    }

    /// Request URL, same as routeFrom() builds.
    static func url(kind: String, origin: [Double], destination: [Double], stops: [[Double]], alternatives: Bool, heading: Double?, avoid: [String], departAt: Double? = nil) -> URL? {
        let maxRoutes = max(1, min(3, NavConfig().maxAlternatives))
        let coords = ([origin] + stops + [destination]).map { "\(fmt($0[1])),\(fmt($0[0]))" }.joined(separator: ";")
        var headingParam = ""
        if let h = heading, h.isFinite {
            let raw = "\(Int(jsRound(jsMod(jsMod(h, 360) + 360, 360)))),45" + String(repeating: ";", count: stops.count + 1)
            headingParam = "&bearings=" + (raw.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? raw)
        }
        let s: String
        if kind == "mapbox" {
            let token = Config.mapboxToken.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&=+"))) ?? ""
            s = "\(Config.mapboxDirections)\(coords)?overview=full&geometries=geojson&steps=true&alternatives=\(alternatives)&annotations=congestion,duration,maxspeed"
                + (avoid.isEmpty ? "" : "&exclude=\(avoid.joined(separator: ","))") + headingParam + departParam(departAt) + "&access_token=\(token)"
        } else {
            let alt = alternatives ? String(max(0, maxRoutes - 1)) : "false"
            s = "\(Config.osrmRouter)\(coords)?overview=full&geometries=geojson&steps=true&alternatives=\(alt)\(headingParam)"
        }
        return URL(string: s)
    }
    /// &depart_at=YYYY-MM-DDThh:mm:ssZ (UTC) for a traffic forecast at that departure (ms since 1970).
    static func departParam(_ t: Double?) -> String {
        guard let t, t.isFinite else { return "" }
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        return "&depart_at=" + f.string(from: Date(timeIntervalSince1970: (t / 1000).rounded(.down))) + "Z"
    }
    /// JS number-to-string for coordinates (shortest round-trip form).
    static func fmt(_ d: Double) -> String {
        if d == d.rounded(), abs(d) < 1e15 { return String(Int(d)) }
        return "\(d)"
    }

    /// Turns a router response into a RouteSet (the part of routeFrom() after fetch). Throws RoutingError.
    static func parse(kind: String, status: Int, data: Data, maxRoutes: Int, alternatives: Bool,
                      origin: [Double], destination: [Double], stops: [[Double]], avoid: [String]) throws -> RouteSet {
        let okStatus = (200..<300).contains(status)
        guard let json = (try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])) else {
            if !okStatus { throw RoutingError(status >= 500 ? "network" : "bad_response", "Routing service returned HTTP \(status)") }
            throw RoutingError("bad_response", "Routing service returned invalid JSON")
        }
        let obj = json as? [String: Any]
        let code = obj?["code"] as? String, message = (obj?["message"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        if code == "NoRoute" || code == "NoSegment" { throw RoutingError("no_route", message ?? "No driving route was found") }
        if status == 401 || status == 403 || status == 429 {
            throw RoutingError(status == 429 ? "rate_limited" : "unauthorized", message ?? "Routing service returned HTTP \(status)")
        }
        if !okStatus { throw RoutingError(status >= 500 ? "network" : "bad_response", message ?? "Routing service returned HTTP \(status)") }
        let rawRoutes = jsonArr(obj?["routes"])
        guard code == "Ok", !rawRoutes.isEmpty else { throw RoutingError("bad_response", message ?? "Routing service returned no valid routes") }
        let applied = kind == "mapbox" ? avoid : []
        var routes: [Route] = []
        for (i, r) in rawRoutes.prefix(alternatives ? maxRoutes : 1).enumerated() {
            let ro = jsonObj(r)
            var route = try convertRoute(ro, i)
            if kind == "mapbox" { withTraffic(&route, ro) }
            routes.append(route)
        }
        jsSort(&routes) { a, b in
            let d = a.durationS - b.durationS
            return d != 0 ? d : a.distanceM - b.distanceM
        }
        for i in routes.indices { routes[i].stops = stops; routes[i].avoid = applied; routes[i].avoidRequested = avoid }
        return RouteSet(routes: routes, provider: kind, trafficAware: kind == "mapbox", avoid: applied, avoidRequested: avoid,
                        origin: origin, destination: destination, stops: stops, requestedAt: Date())
    }
}

/// A route request (js/nav/provider.js route() options).
public struct RouteRequest: Sendable {
    public var origin: [Double]
    public var destination: [Double]
    public var stops: [[Double]] = []
    public var alternatives = true
    public var heading: Double? = nil
    public var avoid: [String] = []
    /// Ask Mapbox for a traffic forecast for this departure (ms since 1970). OSRM ignores it.
    public var departAt: Double? = nil
    public init(origin: [Double], destination: [Double], stops: [[Double]] = [], alternatives: Bool = true, heading: Double? = nil, avoid: [String] = [], departAt: Double? = nil) {
        self.origin = origin; self.destination = destination; self.stops = stops; self.alternatives = alternatives; self.heading = heading; self.avoid = avoid; self.departAt = departAt
    }
}

/// Fetches routes: Mapbox (live traffic) when a token is set, otherwise or on failure the OSRM server.
public struct RoutingClient: Sendable {
    public var session: URLSession
    /// When set, every answer from the route service is kept here (for drive recordings).
    public var log: ResponseLog?
    public init(session: URLSession = .shared) { self.session = session }

    public static var trafficConfigured: Bool { !Config.mapboxToken.isEmpty }

    func routeFrom(_ kind: String, _ q: RouteRequest) async throws -> RouteSet {
        guard q.avoid.allSatisfy(Config.avoidTypes.contains) else { throw RoutingError("invalid", "avoid must list only \(Config.avoidTypes.joined(separator: ", "))") }
        var avoid: [String] = []; for a in q.avoid where !avoid.contains(a) { avoid.append(a) }
        guard Geo.validPoint(q.origin), Geo.validPoint(q.destination) else { throw RoutingError("invalid", "origin and destination must be [lat, lon] coordinate pairs") }
        guard q.stops.count <= Config.maxStops, q.stops.allSatisfy({ Geo.validPoint($0) }) else {
            throw RoutingError("invalid", "stops must be up to \(Config.maxStops) [lat, lon] coordinate pairs")
        }
        let alternatives = q.stops.isEmpty ? q.alternatives : false
        let maxRoutes = max(1, min(3, NavConfig().maxAlternatives))
        let applied = kind == "mapbox" ? avoid : []
        let forecastAt = kind == "mapbox" ? q.departAt.flatMap { $0.isFinite ? $0 : nil } : nil
        guard let url = Provider.url(kind: kind, origin: q.origin, destination: q.destination, stops: q.stops, alternatives: alternatives, heading: q.heading, avoid: applied, departAt: forecastAt)
        else { throw RoutingError("invalid", "Could not build the routing address") }
        var req = URLRequest(url: url)
        req.timeoutInterval = kind == "mapbox" ? Config.mapboxTimeoutS : Config.timeoutS
        let data: Data, resp: URLResponse
        do { (data, resp) = try await session.data(for: req) }
        catch is CancellationError { throw RoutingError("aborted", "Routing request was aborted") }
        catch let e as URLError {
            if e.code != .cancelled { log?.add(status: 0, data: Data()) }
            switch e.code {
            case .cancelled: throw RoutingError("aborted", "Routing request was aborted")
            case .timedOut: throw RoutingError("timeout", "Routing request timed out")
            default: throw RoutingError("network", "Could not reach the routing service")
            }
        }
        catch { log?.add(status: 0, data: Data()); throw RoutingError("network", "Could not reach the routing service") }
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 200
        log?.add(status: status, data: data)
        var set = try Provider.parse(kind: kind, status: status, data: data, maxRoutes: maxRoutes, alternatives: alternatives,
                                     origin: q.origin, destination: q.destination, stops: q.stops, avoid: avoid)
        set.departAt = forecastAt
        return set
    }

    public func route(_ q: RouteRequest) async throws -> RouteSet {
        guard Self.trafficConfigured else { return try await routeFrom("osrm", q) }
        do { return try await routeFrom("mapbox", q) }
        catch let e as RoutingError {
            if e.code == "no_route" && !q.avoid.isEmpty {
                var relaxed = q; relaxed.avoid = []
                var set = try await routeFrom("mapbox", relaxed)
                var req: [String] = []; for a in q.avoid where !req.contains(a) { req.append(a) }
                set.avoidRequested = req; set.avoidRelaxed = true
                for i in set.routes.indices { set.routes[i].avoidRequested = req; set.routes[i].avoidRelaxed = true }
                return set
            }
            if e.code == "invalid" || e.code == "aborted" || e.code == "no_route" { throw e }
            var set = try await routeFrom("osrm", q)
            set.trafficError = e.code
            return set
        }
    }
}
