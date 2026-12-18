import SwiftUI
import MapKit
import RoadlogKit

struct ContentView: View {
    @EnvironmentObject var model: AppModel
    @State private var showReport = false
    @State private var showRecorder = false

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
                        // Hidden: hold the report button to open the drive recorder (for testing the app).
                        .simultaneousGesture(LongPressGesture(minimumDuration: 1.5).onEnded { _ in if model.mode != .driving { showRecorder = true } })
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
                case .browse: if model.parked != nil { ParkedCard() }
                }
            }
        }
        .sheet(isPresented: $showReport) { ReportSheet().presentationDetents([.medium]) }
        .sheet(isPresented: $showRecorder) { RecorderSheet().environmentObject(model).presentationDetents([.medium, .large]) }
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
            if model.mode != .driving, let p = model.parked {
                Annotation("Your car", coordinate: .init(latitude: p.lat, longitude: p.lon)) {
                    Image(systemName: "car.fill").font(.headline).foregroundStyle(.white).padding(7).background(.blue, in: Circle())
                        .overlay(Circle().stroke(.white, lineWidth: 2))
                }
            }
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
    @State private var showAlong = false
    @State private var showTime = false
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
                if !model.stops.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(Array(model.stops.enumerated()), id: \.element.id) { i, s in
                            HStack {
                                Text("Stop \(i + 1): \(s.name)").font(.footnote).lineLimit(1)
                                Spacer()
                                Button { model.removeStop(s) } label: { Image(systemName: "minus.circle") }.accessibilityLabel("Remove stop \(s.name)")
                            }
                        }
                    }
                }
                Toggle("Round trip (come back here)", isOn: $model.roundTrip).onChange(of: model.roundTrip) { Task { await model.plan() } }
                HStack {
                    Button { showAlong = true } label: { Label("Find a stop", systemImage: "fuelpump") .frame(maxWidth: .infinity) }.buttonStyle(.bordered)
                    Button { showTime = true } label: { Label("Plan a time", systemImage: "clock") .frame(maxWidth: .infinity) }.buttonStyle(.bordered)
                }
                HStack {
                    Button { model.start() } label: { Text("Start").frame(maxWidth: .infinity) }.buttonStyle(.borderedProminent).controlSize(.large)
                    Button { model.start(demo: true) } label: { Text("Demo drive") }.buttonStyle(.bordered).controlSize(.large)
                }
            }
        }
        .padding(16).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20)).padding(.horizontal, 8)
        .sheet(isPresented: $showAlong) { AlongSheet().environmentObject(model).presentationDetents([.medium, .large]) }
        .sheet(isPresented: $showTime) { TimeSheet().environmentObject(model).presentationDetents([.medium, .large]) }
    }
}

/// Find a stop along the route: places near the road ahead, with the minutes each one really adds.
struct AlongSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            List {
                Section {
                    Picker("Looking for", selection: $model.alongCategory) {
                        ForEach(StopCategory.allCases) { Text($0.label).tag($0) }
                    }
                    Button { Task { await model.findAlong() } } label: {
                        if model.alongBusy { HStack { ProgressView(); Text("Finding places and working out detours…") } }
                        else { Text("Search along the route") }
                    }.disabled(model.alongBusy)
                } footer: {
                    Text("Up to 25 miles ahead. Minutes come from real routes with and without the stop; time spent at the stop isn't included.")
                }
                if let n = model.alongNote { Section { Text(n).foregroundStyle(.secondary) } }
                if !model.alongOptions.isEmpty {
                    Section("On the way") {
                        ForEach(model.alongOptions) { o in
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(o.name).font(.body.weight(.semibold))
                                    Text(detail(o)).font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                if o.error == nil {
                                    Button("Add") { Task { await model.addStop(o); dismiss() } }.buttonStyle(.borderedProminent)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Find a stop").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
    }
    private func detail(_ o: AlongOption) -> String {
        let ahead = "\(Fmt.distance(o.aheadM)) ahead"
        guard o.error == nil, let s = o.addedS else { return ahead + " · detour time unavailable" }
        return ahead + " · +\(max(1, Int((s / 60).rounded(.up)))) min · +\(Fmt.distance(o.addedM)) · arrive \(Fmt.clock(o.etaMs))" + (o.trafficAware ? "" : " (no live traffic)")
    }
}

/// Plan a time: when to leave to arrive by a time, or when you'll arrive if you leave at a time.
struct TimeSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Plan", selection: $model.timeMode) { ForEach(TimeMode.allCases) { Text($0.rawValue).tag($0) } }.pickerStyle(.segmented)
                    DatePicker(model.timeMode == .arriveBy ? "Arrive by" : "Leave at", selection: $model.timeDate, in: Date()...)
                    Button { Task { await model.planTime() } } label: {
                        if model.timeBusy { HStack { ProgressView(); Text("Working it out…") } } else { Text("Calculate") }
                    }.disabled(model.timeBusy)
                }
                if let n = model.timeNote { Section { Text(n).foregroundStyle(.secondary) } }
                if let p = model.timePlan {
                    Section("Estimate") {
                        if p.mode == "arrive_by" {
                            LabeledContent("Leave by", value: day(p.leaveAt))
                            LabeledContent("Latest on a typical day", value: day(p.latestLeaveAt))
                        } else {
                            LabeledContent("Typical arrival", value: day(p.arriveAt))
                            LabeledContent("Range", value: "\(Fmt.clock(p.earliestArriveAt)) – \(Fmt.clock(p.latestArriveAt))")
                        }
                        LabeledContent("Drive", value: "\(Fmt.duration(p.estimate.lowS)) – \(Fmt.duration(p.estimate.highS))")
                        Text(sources(p)).font(.footnote).foregroundStyle(.secondary)
                        if p.late { Text("You may not make it even if you leave now.").font(.footnote).foregroundStyle(.red) }
                        else if p.tight { Text("The safe time to leave has passed. Leave soon.").font(.footnote).foregroundStyle(.orange) }
                    }
                }
            }
            .navigationTitle("Plan a time").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
    }
    private func day(_ ms: Double?) -> String {
        guard let ms else { return "–" }
        let f = DateFormatter(); f.dateStyle = .medium; f.timeStyle = .short; f.doesRelativeDateFormatting = true
        return f.string(from: Date(timeIntervalSince1970: ms / 1000))
    }
    private func sources(_ p: LeavePlan) -> String {
        let parts = p.estimate.sources.map { s -> String in
            switch s.kind {
            case "traffic_forecast": return "traffic forecast for that time"
            case "your_trips": return "your \(s.n ?? 0) past trips here"
            default: return "route time without a traffic forecast"
            }
        }
        return "Based on " + parts.joined(separator: " and ") + ". An estimate, not a promise; allow extra time for stops."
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
        case "left", "sharp_left": return "arrow.turn.up.left"
        case "right", "sharp_right": return "arrow.turn.up.right"
        case "slight_left": return "arrow.up.left"
        case "slight_right": return "arrow.up.right"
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
            if let text = model.shareETAText {
                ShareLink(item: text) { Image(systemName: "square.and.arrow.up").font(.title3) }
                    .frame(width: 44, height: 44).accessibilityLabel("Share my arrival time")
            }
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
                if !model.isDemo, let p = model.parked { Text(p.approximate ? "Parking spot saved (approximate: GPS was weak)." : "Parking spot saved.").font(.footnote).foregroundStyle(.secondary) }
            }
            Button("Done") { model.doneArrived() }.buttonStyle(.borderedProminent).frame(maxWidth: .infinity)
        }
        .padding(16).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20)).padding(.horizontal, 8)
    }
}

/// Drive recorder (hidden; hold the report button). Saves real drives so Claude can replay them in tests.
struct RecorderSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            List {
                Section {
                    Toggle("Record my drives", isOn: $model.recordDrives)
                } footer: {
                    Text("Saves each real drive on this phone: the route, every GPS position, and what the app said. Send a recording to have it replayed in Roadlog's tests. Demo drives are never recorded.")
                }
                Section("Recorded drives") {
                    if model.recordedDrives.isEmpty { Text("None yet").foregroundStyle(.secondary) }
                    ForEach(model.recordedDrives, id: \.self) { url in
                        HStack {
                            Text(url.deletingPathExtension().lastPathComponent).font(.callout)
                            Spacer()
                            ShareLink(item: url) { Image(systemName: "square.and.arrow.up") }.accessibilityLabel("Send this recording")
                        }
                    }
                    .onDelete { idx in for i in idx { model.deleteRecording(model.recordedDrives[i]) } }
                }
            }
            .navigationTitle("Drive recorder").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
    }
}

/// Where you left the car, with walking directions back to it.
struct ParkedCard: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        if let p = model.parked {
            HStack(spacing: 12) {
                Image(systemName: "car.fill").foregroundStyle(.blue)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Your car").font(.subheadline.weight(.semibold))
                    Text("\(p.placeName) · parked \(Fmt.clock(p.at))\(p.approximate ? " · approximate" : "")").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer()
                Button("Walk there") { model.walkToCar() }.buttonStyle(.bordered)
                Button { model.clearParked() } label: { Image(systemName: "xmark") }.accessibilityLabel("Forget parking spot")
            }
            .padding(12).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16)).padding(.horizontal, 8)
        }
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
