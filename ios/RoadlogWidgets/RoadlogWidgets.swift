import ActivityKit
import SwiftUI
import WidgetKit
import RoadlogKit

@main
struct RoadlogWidgetBundle: WidgetBundle {
    var body: some Widget { RoadlogNavLiveActivity() }
}

struct RoadlogNavLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RoadlogNavAttributes.self) { context in
            LockScreenNavView(attrs: context.attributes, s: context.state)
                .activityBackgroundTint(Color.black.opacity(0.75))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let s = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    ManeuverIcon(s: s).font(.title)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(arrival(s)).font(.headline).monospacedDigit()
                        Text(LiveNav.distanceText(s.remainingM)).font(.caption).foregroundStyle(.secondary)
                    }
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(s.arrived ? s.instruction : LiveNav.distanceText(s.toManeuverM)).font(.title3.weight(.bold)).monospacedDigit()
                }
                DynamicIslandExpandedRegion(.bottom) {
                    Text(s.instruction).font(.subheadline).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                    if context.attributes.demo { Text("Demo drive").font(.caption2).foregroundStyle(.red) }
                }
            } compactLeading: {
                ManeuverIcon(s: s)
            } compactTrailing: {
                Text(s.gpsLost ? "GPS" : LiveNav.distanceText(s.toManeuverM)).monospacedDigit().font(.caption.weight(.semibold))
            } minimal: {
                ManeuverIcon(s: s)
            }
        }
    }
}

private func arrival(_ s: LiveNavContent) -> String {
    guard let ms = s.etaMs, ms.isFinite else { return "–" }
    return Date(timeIntervalSince1970: ms / 1000).formatted(date: .omitted, time: .shortened)
}

struct ManeuverIcon: View {
    let s: LiveNavContent
    var body: some View {
        Image(systemName: s.gpsLost ? "location.slash" : s.symbol)
            .foregroundStyle(s.gpsLost ? .orange : .green)
            .accessibilityHidden(true)
    }
}

struct LockScreenNavView: View {
    let attrs: RoadlogNavAttributes
    let s: LiveNavContent
    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            ManeuverIcon(s: s).font(.system(size: 34, weight: .bold)).frame(width: 48)
            VStack(alignment: .leading, spacing: 3) {
                if !s.arrived && !s.gpsLost {
                    Text(LiveNav.distanceText(s.toManeuverM)).font(.title2.weight(.bold)).monospacedDigit()
                }
                Text(s.instruction).font(.subheadline.weight(.semibold)).lineLimit(2)
                Text("To \(attrs.destination)\(attrs.demo ? " · Demo" : "")").font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 4)
            VStack(alignment: .trailing, spacing: 3) {
                Text(arrival(s)).font(.headline).monospacedDigit()
                Text("arrival").font(.caption2).foregroundStyle(.secondary)
                Text(LiveNav.distanceText(s.remainingM)).font(.caption).monospacedDigit()
            }
        }
        .foregroundStyle(.white)
        .padding(16)
        .accessibilityElement(children: .combine)
    }
}
