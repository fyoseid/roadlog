#if canImport(ActivityKit)
import ActivityKit
import RoadlogKit

/// The drive's Live Activity (lock screen and Dynamic Island). Compiled into both the app and the widget extension.
struct RoadlogNavAttributes: ActivityAttributes {
    typealias ContentState = LiveNavContent
    var destination: String
    var demo: Bool
}
#endif
