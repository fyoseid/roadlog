import Foundation

/// Search along the route (build-order step 6). Port of js/nav/along.js; GoldenTests checks it gives
/// the same answers. Finds places close to the road ahead, orders them by how far ahead they are, and
/// puts a chosen one in road order among the stops still to visit. The minutes a stop adds come from
/// a real route request with those stops (Engine.addedTimes).
public enum Along {
    public static let aheadM = 40000.0, bufferM = 800.0, sampleM = 500.0
    public static let maxPoints = 80, maxResults = 20, maxDetours = 5
    static let latM = 111195.0
    static let behindLookM = 1000.0

    /// The point at a distance along the route.
    public static func pointAlong(_ g: [[Double]], _ c: [Double], _ d: Double) -> [Double]? {
        guard let first = g.first, let lastC = c.last else { return nil }
        if !(d > 0) { return first }
        if d >= lastC { return g[g.count - 1] }
        var lo = 0, hi = c.count - 1
        while hi - lo > 1 { let mid = (lo + hi) >> 1; if c[mid] <= d { lo = mid } else { hi = mid } }
        let f = c[hi] > c[lo] ? (d - c[lo]) / (c[hi] - c[lo]) : 0
        return [g[lo][0] + (g[hi][0] - g[lo][0]) * f, g[lo][1] + (g[hi][1] - g[lo][1]) * f]
    }

    /// Points along the road ahead (fromM to aheadM further), every sampleM, at most maxPoints.
    public static func corridor(_ route: Route, fromM: Double, aheadM: Double = aheadM, sampleM: Double = sampleM, maxPoints: Int = maxPoints) -> [[Double]] {
        let c = route.cumM
        guard let total = c.last else { return [] }
        let start = max(0, min(fromM, total)), end = min(total, start + aheadM)
        let step = max(sampleM, (end - start) / Double(max(1, maxPoints - 1)))
        var pts: [[Double]] = []
        var d = start
        while d < end { if let p = pointAlong(route.geometry, c, d) { pts.append(p) }; d += step }
        if let p = pointAlong(route.geometry, c, end) { pts.append(p) }
        return pts
    }

    public struct OnRoute: Equatable, Sendable { public var alongM: Double; public var offRouteM: Double; public var behind: Bool }

    /// Where a point sits against the road from fromM onward. behind: it is nearest to road the car has
    /// already driven (more than 25 m back), so it is not ahead.
    public static func placeOnRoute(_ route: Route, _ p: [Double], fromM: Double = 0, aheadM: Double = .infinity) -> OnRoute? {
        let g = route.geometry, c = route.cumM
        guard g.count >= 2, p.count >= 2, p[0].isFinite, p[1].isFinite else { return nil }
        let lonM = latM * cos(p[0] * Double.pi / 180)
        var best: (alongM: Double, offRouteM: Double)? = nil, nearest: (alongM: Double, offRouteM: Double)? = nil
        for i in 0..<(g.count - 1) {
            if c[i + 1] < fromM - behindLookM { continue }
            if c[i] > fromM + aheadM { break }
            let ax = (g[i][1] - p[1]) * lonM, ay = (g[i][0] - p[0]) * latM
            let bx = (g[i + 1][1] - p[1]) * lonM, by = (g[i + 1][0] - p[0]) * latM
            let dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy
            let len = c[i + 1] - c[i]
            func at(_ f: Double) -> (alongM: Double, offRouteM: Double) { let x = ax + f * dx, y = ay + f * dy; return (c[i] + f * len, (x * x + y * y).squareRoot()) }
            let free = at(len2 != 0 ? max(0, min(1, -(ax * dx + ay * dy) / len2)) : 0)
            if nearest == nil || free.offRouteM < nearest!.offRouteM { nearest = free }
            if c[i + 1] < fromM { continue }
            let ahead = free.alongM >= fromM ? free : at(len > 0 ? (fromM - c[i]) / len : 1)
            if best == nil || ahead.offRouteM < best!.offRouteM { best = ahead }
        }
        guard let b = best, let n = nearest else { return nil }
        return OnRoute(alongM: b.alongM, offRouteM: b.offRouteM, behind: n.alongM < fromM - 25 && n.offRouteM < b.offRouteM - 1)
    }

    /// Places close to the road ahead, nearest ahead first, duplicates (same name within 150 m) dropped.
    public static func placesAlong(_ route: Route, _ places: [Place], fromM: Double = 0, bufferM: Double = bufferM, aheadM: Double = aheadM, maxResults: Int = maxResults) -> [PlaceAlong] {
        var out: [PlaceAlong] = []
        for pl in places {
            guard let on = placeOnRoute(route, [pl.lat, pl.lon], fromM: fromM, aheadM: aheadM), !on.behind, on.offRouteM <= bufferM else { continue }
            let aheadBy = on.alongM - fromM
            if aheadBy > aheadM { continue }
            let name = pl.name.lowercased()
            if out.contains(where: { $0.name.lowercased() == name && abs($0.alongM - on.alongM) < 150 }) { continue }
            out.append(PlaceAlong(place: pl, alongM: on.alongM, aheadM: aheadBy, offRouteM: on.offRouteM))
        }
        jsSort(&out) { a, b in let d = a.aheadM - b.aheadM; return d != 0 ? d : a.offRouteM - b.offRouteM }
        return Array(out.prefix(max(0, maxResults)))
    }

    /// The stops still to visit when the car is fromM along: those whose leg ends ahead.
    public static func remainingStops(_ route: Route, fromM: Double) -> [(stop: [Double], atM: Double?)] {
        let legs = route.legs.filter { !$0.final }
        return route.stops.enumerated().map { i, s in (s, legs.first(where: { $0.index == i })?.endAtM) }
            .filter { $0.1 == nil || !$0.1!.isFinite || $0.1! > fromM }
            .map { (stop: $0.0, atM: ($0.1?.isFinite ?? false) ? $0.1 : nil) }
    }

    /// The remaining stops with the place put in road order. insertAt is its index among them.
    public static func stopsWithPlace(_ route: Route, fromM: Double, lat: Double, lon: Double, alongM: Double) -> StopsWithPlace {
        let remaining = remainingStops(route, fromM: fromM)
        var insertAt = remaining.firstIndex(where: { $0.atM != nil && $0.atM! > alongM }) ?? remaining.count
        insertAt = min(insertAt, remaining.count)
        var stops = remaining.map { $0.stop }
        stops.insert([lat, lon], at: insertAt)
        return StopsWithPlace(stops: stops, insertAt: insertAt)
    }

    /// What a stop costs from two real routes from the same spot, without it and with it.
    public static func detourCost(base: Route, withStop: Route, now: Double) -> DetourCost {
        let driveS = jsRound(withStop.durationS)
        return DetourCost(addedS: max(0, jsRound(withStop.durationS - base.durationS)), addedM: max(0, jsRound(withStop.distanceM - base.distanceM)),
                          driveS: driveS, etaMs: now + driveS * 1000, baseEtaMs: now + jsRound(base.durationS) * 1000, trafficAware: withStop.trafficAware)
    }
}

/// A place from a search (Apple's search on iPhone, or OpenStreetMap).
public struct Place: Codable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var lat: Double
    public var lon: Double
    public var category: String?
    public var address: String?
    public init(id: String, name: String, lat: Double, lon: Double, category: String? = nil, address: String? = nil) {
        self.id = id; self.name = name; self.lat = lat; self.lon = lon; self.category = category; self.address = address
    }
}

/// A place on the way: alongM is its position on the route, aheadM the road distance from the car,
/// offRouteM how far it is from the road.
public struct PlaceAlong: Equatable, Sendable, Encodable {
    public var place: Place
    public var alongM: Double
    public var aheadM: Double
    public var offRouteM: Double
    public var id: String { place.id }
    public var name: String { place.name }
    enum K: String, CodingKey { case id, name, lat, lon, category, address, alongM, aheadM, offRouteM }
    public func encode(to e: Encoder) throws {
        var c = e.container(keyedBy: K.self)
        try c.encode(place.id, forKey: .id); try c.encode(place.name, forKey: .name)
        try c.encode(place.lat, forKey: .lat); try c.encode(place.lon, forKey: .lon)
        try c.encodeIfPresent(place.category, forKey: .category); try c.encodeIfPresent(place.address, forKey: .address)
        try c.encode(alongM, forKey: .alongM); try c.encode(aheadM, forKey: .aheadM); try c.encode(offRouteM, forKey: .offRouteM)
    }
}

public struct StopsWithPlace: Codable, Equatable, Sendable { public var stops: [[Double]]; public var insertAt: Int }

public struct DetourCost: Codable, Equatable, Sendable {
    public var addedS: Double
    public var addedM: Double
    public var driveS: Double
    public var etaMs: Double
    public var baseEtaMs: Double
    public var trafficAware: Bool
}

/// A place on the way with what stopping there costs (or the error code if its route failed).
public struct AlongResult: Sendable {
    public var place: PlaceAlong
    public var plan: StopsWithPlace
    public var cost: DetourCost?
    public var error: String?
}
