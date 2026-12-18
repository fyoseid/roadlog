import ActivityKit
import Foundation
import RoadlogKit

/// Starts, updates and ends the drive's Live Activity (lock screen and Dynamic Island).
/// Everything here is local: no push server, so updates only happen while the app runs,
/// which it does during a drive because of background location.
@MainActor
final class LiveActivityService {
    private var activity: Activity<RoadlogNavAttributes>?
    private var throttle = LiveNav.Throttle()
    private var destination = ""

    var enabled: Bool { ActivityAuthorizationInfo().areActivitiesEnabled }

    func start(route: PlannedRoute, destination: String, demo: Bool) {
        end(final: nil)
        guard enabled else { return }
        self.destination = destination
        throttle = LiveNav.Throttle()
        let first = LiveNav.starting(route: route, destination: destination)
        _ = throttle.shouldPush(first, at: Date().timeIntervalSince1970)
        do {
            activity = try Activity.request(attributes: RoadlogNavAttributes(destination: destination, demo: demo),
                                            content: .init(state: first, staleDate: Date().addingTimeInterval(120)), pushType: nil)
        } catch { activity = nil }
    }

    func update(_ u: DriveUpdate) {
        guard let activity else { return }
        let c = LiveNav.content(from: u, destination: destination)
        guard throttle.shouldPush(c, at: Date().timeIntervalSince1970) else { return }
        // If updates stop (app killed), the system greys the activity out instead of showing old directions as current.
        let content = ActivityContent(state: c, staleDate: Date().addingTimeInterval(120))
        Task { await activity.update(content) }
    }

    /// Ends the activity. With a final state (arrival) it stays on the lock screen for a few minutes; otherwise it goes now.
    func end(final: LiveNavContent?) {
        guard let activity else { return }
        self.activity = nil
        if let final {
            let content = ActivityContent(state: final, staleDate: nil)
            Task { await activity.end(content, dismissalPolicy: .after(Date().addingTimeInterval(4 * 60))) }
        } else {
            Task { await activity.end(nil, dismissalPolicy: .immediate) }
        }
    }

    /// Clears activities left over from a previous run of the app (for example after a crash).
    func endStale() {
        for a in Activity<RoadlogNavAttributes>.activities where a.id != activity?.id {
            Task { await a.end(nil, dismissalPolicy: .immediate) }
        }
    }
}
