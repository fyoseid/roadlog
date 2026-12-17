import SwiftUI
import MapKit
import RoadlogKit

struct ContentView: View {
    @EnvironmentObject var model: AppModel
    @State private var showReport = false

    var body: some View {
        ZStack(alignment: .top) {
            map
            VStack(spacing: 8) {
                switch model.mode {
                case .browse: SearchBar()
                case .driving: DriveBanner()
                default: EmptyView()
                }
                if let b = model.banner {
                    Text(b).font(.subheadline.weight(.semibold)).padding(10)
                        .background(.black.opacity(0.85), in: RoundedRectangle(cornerRadius: 12)).foregroundStyle(.white)
                        .transition(.opacity)
                }
            }
            .padding(.horizontal, 12)
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 0) {
                HStack {
                    Button { showReport = true } label: { Image(systemName: "exclamationmark.triangle.fill").font(.title2).foregroundStyle(.orange) }
                        .frame(width: 52, height: 52).background(.regularMaterial, in: Circle())
                        .accessibilityLabel("Report a hazard or police")
                    Spacer()
                    if model.mode == .driving {
                        Button { model.muted.toggle() } label: { Image(systemName: model.muted ? "speaker.slash.fill" : "speaker.wave.2.fill").font(.title3) }
                            .frame(width: 52, height: 52).background(.regularMaterial, in: Circle())
                            .accessibilityLabel(model.muted ? "Unmute voice" : "Mute voice")
                    }
                }
                .padding(.horizontal, 12).padding(.bottom, 8)
                switch model.mode {
                case .preview: PreviewCard()
                case .driving: DriveBar()
                case .arrived: ArrivedCard()
                case .browse: EmptyView()
                }
            }
        }
        .sheet(isPresented: $showReport) { ReportSheet().presentationDetents([.medium]) }
        .alert("Roadlog", isPresented: Binding(get: { model.message != nil && model.mode != .preview }, set: { if !$0 { model.message = nil } })) {
            Button("OK") { model.message = nil }
        } message: { Text(model.message ?? "") }
    }

    private var map: some View {
        Map(position: $model.camera) {
            UserAnnotation()
            if model.mode == .driving, let r = model.activeRoute {
                MapPolyline(coordinates: r.geometry.map { CLLocationCoordinate2D(latitude: $0[0], longitude: $0[1]) }).stroke(.blue, lineWidth: 7)
            } else {
                ForEach(Array(model.routes.enumerated()), id: \.offset) { i, r in
                    MapPolyline(coordinates: r.geometry.map { CLLocationCoordinate2D(latitude: $0[0], longitude: $0[1]) })
                        .stroke(i == model.selected ? .blue : .gray.opacity(0.6), lineWidth: i == model.selected ? 7 : 5)
                }
            }
            if let d = model.destination { Marker(d.name ?? "Destination", coordinate: d.placemark.coordinate) }
            ForEach(model.reports) { r in
                Annotation(ReportType(rawValue: r.type)?.label ?? "Report", coordinate: .init(latitude: r.lat, longitude: r.lon)) {
                    Text(ReportType(rawValue: r.type)?.icon ?? "⚠️").font(.title3).padding(6).background(.white, in: Circle())
                        .overlay(Circle().stroke(.orange, lineWidth: 2))
                }
            }
        }
        .mapControls { if model.mode != .driving { MapUserLocationButton(); MapCompass() } }
        .ignoresSafeArea()
    }
}

struct SearchBar: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("Where to?", text: $model.query).submitLabel(.search)
                    .onSubmit { Task { await model.search() } }
                if !model.query.isEmpty { Button { model.query = ""; model.results = [] } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) } }
            }
            .padding(12).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
            if !model.results.isEmpty {
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(model.results, id: \.self) { item in
                            Button { Task { await model.choose(item) } } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.name ?? "Place").font(.body.weight(.semibold))
                                    Text(item.placemark.title ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
                            }.buttonStyle(.plain)
                            Divider()
                        }
                    }
                }
                .frame(maxHeight: 320).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14)).padding(.top, 6)
            }
        }
    }
}

struct PreviewCard: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(model.destination?.name ?? "Destination").font(.title3.weight(.bold)).lineLimit(1)
                Spacer()
                Button { model.cancelPreview() } label: { Image(systemName: "xmark").font(.headline) }.accessibilityLabel("Close")
            }
            if model.planning { ProgressView("Finding the best route") }
            else if let m = model.message { Text(m).foregroundStyle(.secondary); Button("Try again") { Task { await model.plan() } } }
            else if let r = model.route {
                HStack(alignment: .firstTextBaseline) {
                    Text(Fmt.duration(r.durationS)).font(.largeTitle.weight(.bold))
                    Text(Fmt.distance(r.distanceM)).foregroundStyle(.secondary)
                    Spacer()
                    if !r.labels.isEmpty { Text(r.labels.joined(separator: " · ").capitalized).font(.caption.weight(.semibold)).foregroundStyle(.blue) }
                }
                Text(r.trafficAware ? "Includes live traffic" : "Estimate without live traffic").font(.caption).foregroundStyle(.secondary)
                if model.routes.count > 1 {
                    Picker("Route", selection: $model.selected) {
                        ForEach(model.routes.indices, id: \.self) { i in Text("Route \(i + 1) · \(Fmt.duration(model.routes[i].durationS))").tag(i) }
                    }.pickerStyle(.segmented)
                }
                if let h = model.history {
                    Text("Your trips here: last \(Fmt.duration(h.lastS)), best \(Fmt.duration(h.bestS)), top speed \(Fmt.mph(h.topSpeedMs)) mph (\(h.count) trip\(h.count == 1 ? "" : "s"))")
                        .font(.footnote).padding(8).frame(maxWidth: .infinity, alignment: .leading).background(.blue.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
                }
                Toggle("Round trip (come back here)", isOn: $model.roundTrip).onChange(of: model.roundTrip) { Task { await model.plan() } }
                HStack {
                    Button { model.start() } label: { Text("Start").frame(maxWidth: .infinity) }.buttonStyle(.borderedProminent).controlSize(.large)
                    Button { model.start(demo: true) } label: { Text("Demo drive") }.buttonStyle(.bordered).controlSize(.large)
                }
            }
        }
        .padding(16).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20)).padding(.horizontal, 8)
    }
}

struct DriveBanner: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        let st = model.drive?.state
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .center, spacing: 12) {
                Image(systemName: arrow(st?.step)).font(.system(size: 34, weight: .bold))
                VStack(alignment: .leading) {
                    Text(Fmt.distance(st?.toManeuverM)).font(.title.weight(.bold))
                    Text(st?.step?.text ?? model.activeRoute?.steps.first?.text ?? "Starting…").font(.headline).lineLimit(2)
                }
                Spacer()
            }
            if let lanes = st?.step?.lanes, (st?.toManeuverM ?? .infinity) < 800 {
                HStack(spacing: 4) { ForEach(lanes.indices, id: \.self) { i in
                    Image(systemName: "arrow.up").font(.headline).frame(width: 28, height: 28)
                        .foregroundStyle(lanes[i].valid ? .white : .white.opacity(0.35))
                } }.accessibilityLabel("Lane guidance")
            }
            if st?.gps == "lost" { Text("GPS signal lost. Keep following the road.").font(.footnote) }
        }
        .foregroundStyle(.white).padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(red: 0.08, green: 0.15, blue: 0.24), in: RoundedRectangle(cornerRadius: 18))
    }

    private func arrow(_ s: NavStep?) -> String {
        switch s?.modifier ?? "" {
        case "left", "sharp left": return "arrow.turn.up.left"
        case "right", "sharp right": return "arrow.turn.up.right"
        case "slight left": return "arrow.up.left"
        case "slight right": return "arrow.up.right"
        case "uturn": return "arrow.uturn.down"
        default: return s?.type == "arrive" ? "mappin.circle.fill" : "arrow.up"
        }
    }
}

struct DriveBar: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        let u = model.drive
        HStack(spacing: 14) {
            VStack { Text(Fmt.mph(u?.summary.currentMs)).font(.title.weight(.bold)).monospacedDigit(); Text("mph").font(.caption2) }
                .frame(width: 64, height: 64).background(.blue.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
            VStack(spacing: 0) {
                Text("LIMIT").font(.system(size: 9, weight: .bold))
                Text(u?.limitMph.map { "\(Int($0))" } ?? "–").font(.title2.weight(.bold)).monospacedDigit()
            }
            .frame(width: 52, height: 64)
            .background(u?.over == true ? Color.red.opacity(0.85) : Color.white, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(.black, lineWidth: 2))
            .foregroundStyle(u?.over == true ? .white : .black)
            .accessibilityLabel(u?.limitMph == nil ? "Speed limit unknown" : "Speed limit \(Int(u!.limitMph!)) miles per hour")
            VStack(alignment: .leading) {
                Text(Fmt.duration(u?.state.remainingS)).font(.title2.weight(.bold))
                Text("\(Fmt.distance(u?.state.remainingM)) · \(Fmt.clock(u?.state.etaMs))").font(.footnote).foregroundStyle(.secondary)
                if model.isDemo { Text("Demo drive").font(.caption.weight(.semibold)).foregroundStyle(.red) }
            }
            Spacer()
            Button("End") { model.end(arrived: false) }.buttonStyle(.bordered).tint(.red).controlSize(.large)
        }
        .padding(14).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20)).padding(.horizontal, 8)
    }
}

struct ArrivedCard: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("You've arrived").font(.title2.weight(.bold))
            if let t = model.lastTrip {
                Text("\(model.isDemo ? "Demo drive · " : "")\(Fmt.duration(t.elapsedS)) · \(Fmt.distance(t.distanceM)) · top \(Fmt.mph(t.maxSpeedMs)) mph").foregroundStyle(.secondary)
                if !model.isDemo { Text("Saved to your trips for \(t.destName).").font(.footnote) }
            }
            Button("Done") { model.doneArrived() }.buttonStyle(.borderedProminent).frame(maxWidth: .infinity)
        }
        .padding(16).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20)).padding(.horizontal, 8)
    }
}

struct ReportSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) var dismiss
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Report").font(.title2.weight(.bold))
            Text("Passengers, or when stopped. Saved on this phone only for now and shown as unverified.").font(.footnote).foregroundStyle(.secondary)
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
                ForEach(ReportType.allCases, id: \.self) { t in
                    Button { model.report(t); dismiss() } label: {
                        VStack { Text(t.icon).font(.title); Text(t.label).font(.subheadline.weight(.semibold)) }
                            .frame(maxWidth: .infinity, minHeight: 70)
                    }.buttonStyle(.bordered)
                }
            }
        }.padding(20)
    }
}
