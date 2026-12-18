import Foundation
import CoreLocation
import RoadlogKit

/// Trip memory, the app's twist: last time and top speed per destination. Stored on this phone as JSON.
struct Trip: Codable, Identifiable {
    var id = UUID()
    var destName: String
    var lat: Double
    var lon: Double
    var departedAt: Date
    var elapsedS: Double
    var distanceM: Double
    var maxSpeedMs: Double
    var roundTrip: Bool = false
}

struct DestinationHistory {
    let count: Int
    let lastS: Double
    let bestS: Double
    let topSpeedMs: Double
}

final class TripStore {
    private let url: URL
    private(set) var trips: [Trip] = []

    init(fileName: String = "trips.v1.json") {
        url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent(fileName)
        if let data = try? Data(contentsOf: url), let t = try? JSONDecoder().decode([Trip].self, from: data) { trips = t }
    }

    func add(_ trip: Trip) {
        trips.append(trip)
        if let data = try? JSONEncoder().encode(trips) { try? data.write(to: url, options: .atomic) }
    }

    /// One-way trips that ended within 150 m of this place (same rule as the web app).
    func history(lat: Double, lon: Double) -> DestinationHistory? {
        let here = CLLocation(latitude: lat, longitude: lon)
        let list = trips.filter { !$0.roundTrip && here.distance(from: CLLocation(latitude: $0.lat, longitude: $0.lon)) < 150 && $0.elapsedS > 0 }
            .sorted { $0.departedAt > $1.departedAt }
        guard let last = list.first else { return nil }
        return DestinationHistory(count: list.count, lastS: last.elapsedS, bestS: list.map(\.elapsedS).min() ?? last.elapsedS,
                                  topSpeedMs: list.map(\.maxSpeedMs).max() ?? 0)
    }

    /// Your one-way trips to this place, for "Plan a time".
    func pastTrips(lat: Double, lon: Double) -> [PastTrip] {
        let here = CLLocation(latitude: lat, longitude: lon)
        return trips.filter { !$0.roundTrip && here.distance(from: CLLocation(latitude: $0.lat, longitude: $0.lon)) < 150 && $0.elapsedS > 0 }
            .map { PastTrip(departedAt: $0.departedAt, durationS: $0.elapsedS) }
    }
}
