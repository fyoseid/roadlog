import CoreLocation
import RoadlogKit

/// GPS for the app. Always-on background updates are switched on only while a drive is running,
/// so the blue "location in use" indicator shows during drives and nowhere else.
final class LocationService: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    var onFix: ((Fix) -> Void)?
    var onAuthorization: ((CLAuthorizationStatus) -> Void)?
    private(set) var last: CLLocation?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.activityType = .automotiveNavigation
        manager.pausesLocationUpdatesAutomatically = false
    }

    var authorization: CLAuthorizationStatus { manager.authorizationStatus }

    func start() {
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() }
        manager.startUpdatingLocation()
    }

    /// Driving: best accuracy, keep running with the screen locked.
    func beginDrive() {
        if manager.authorizationStatus == .authorizedWhenInUse { manager.requestAlwaysAuthorization() }
        manager.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        manager.distanceFilter = kCLDistanceFilterNone
        if manager.authorizationStatus == .authorizedAlways || manager.authorizationStatus == .authorizedWhenInUse {
            manager.allowsBackgroundLocationUpdates = true
            manager.showsBackgroundLocationIndicator = true
        }
        manager.startUpdatingLocation()
    }

    func endDrive() {
        manager.allowsBackgroundLocationUpdates = false
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = 10
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        for loc in locations where loc.horizontalAccuracy >= 0 {
            last = loc
            onFix?(Fix(lat: loc.coordinate.latitude, lon: loc.coordinate.longitude, acc: loc.horizontalAccuracy,
                       speed: loc.speed >= 0 ? loc.speed : nil, heading: loc.course >= 0 ? loc.course : nil,
                       t: loc.timestamp.timeIntervalSince1970 * 1000))
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        onAuthorization?(manager.authorizationStatus)
        if manager.authorizationStatus == .authorizedWhenInUse || manager.authorizationStatus == .authorizedAlways { manager.startUpdatingLocation() }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
}
