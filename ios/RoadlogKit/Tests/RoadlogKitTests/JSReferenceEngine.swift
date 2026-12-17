#if canImport(JavaScriptCore)
import Foundation
import JavaScriptCore
@testable import RoadlogKit

enum EngineError: Error, Equatable {
    case load(String)
    case js(code: String?, message: String)
    case badResult(String)
}

/// TEST ONLY. The app uses the native Swift engine (RoadlogKit.Engine). This runs the web app's engine (bundled from js/ by scripts/build-engine.mjs) inside
/// JavaScriptCore. The engine needs timers, network, storage and logging, which this class provides
/// through `__native` (see ios/engine/shims.js).
///
/// Use from the main thread only: JavaScriptCore contexts are not thread-safe, and all callbacks
/// (timers, network responses) are delivered on the main queue.
final class JSReferenceEngine {
    private let ctx: JSContext
    private let session: URLSession
    private let defaults: UserDefaults
    private var timers: [Int: DispatchWorkItem] = [:]
    private var tasks: [Int: URLSessionDataTask] = [:]
    private(set) var lastException: String?

    init(session: URLSession = .shared, defaults: UserDefaults = .standard, source: String? = nil) throws {
        guard let ctx = JSContext() else { throw EngineError.load("Could not create JavaScript context") }
        self.ctx = ctx
        self.session = session
        self.defaults = defaults
        ctx.name = "Roadlog engine"
        ctx.exceptionHandler = { [weak self] _, exception in
            self?.lastException = exception?.toString() ?? "unknown JavaScript error"
        }
        installNative()
        let code: String
        if let source { code = source } else {
            guard let url = Bundle.module.url(forResource: "roadlog-engine", withExtension: "js"),
                  let text = try? String(contentsOf: url, encoding: .utf8) else { throw EngineError.load("Engine bundle missing") }
            code = text
        }
        ctx.evaluateScript(code)
        guard let engine = ctx.objectForKeyedSubscript("RoadlogEngine"), engine.isObject,
              engine.objectForKeyedSubscript("planRoutes")?.isObject == true
        else { throw EngineError.load(lastException ?? "RoadlogEngine not defined") }
    }

    private var engine: JSValue { ctx.objectForKeyedSubscript("RoadlogEngine") }

    // MARK: - Public API (mirrors ios/engine/entry.js)

    /// Routes from `from` to `to` ([lat, lon]). Uses Mapbox traffic when configured, else OSRM.
    func planRoutes(from: [Double], to: [Double], stops: [[Double]] = [], avoid: [String] = [], roundTrip: Bool = false, heading: Double? = nil) async throws -> RoutePlan {
        var opts: [String: Any] = ["stops": stops, "avoid": avoid, "roundTrip": roundTrip]
        if let heading { opts["heading"] = heading }
        return try await callAsync("planRoutes", [from, to, opts])
    }

    @discardableResult
    func startDrive(routeIndex: Int = 0, destinationName: String) throws -> PlannedRoute {
        try call("startDrive", [routeIndex, destinationName])
    }

    func update(_ fix: Fix) throws -> DriveUpdate {
        try call("update", [fix.js])
    }

    /// New route from the current position, keeping any stops not yet reached.
    func reroute(from: [Double], heading: Double?) async throws -> PlannedRoute {
        try await callAsync("reroute", [from, heading ?? NSNull()])
    }

    @discardableResult
    func endDrive() throws -> TripSummary? {
        let v = try raw("endDrive", [])
        return v.isNull || v.isUndefined ? nil : try decode(v)
    }

    func addReport(_ type: ReportType, lat: Double, lon: Double, heading: Double? = nil) throws -> AddReportResult {
        try call("addReport", [type.rawValue, lat, lon, heading ?? NSNull()])
    }

    func activeReports() throws -> [Report] { try call("activeReports", []) }

    // MARK: - Calling into JavaScript

    private func raw(_ name: String, _ args: [Any]) throws -> JSValue {
        lastException = nil
        guard let fn = engine.objectForKeyedSubscript(name), fn.isObject else { throw EngineError.badResult("No function \(name)") }
        let v = fn.call(withArguments: args)
        if let e = lastException { throw EngineError.js(code: nil, message: e) }
        guard let v else { throw EngineError.badResult("\(name) returned nothing") }
        return v
    }

    private func call<T: Decodable>(_ name: String, _ args: [Any]) throws -> T {
        try decode(try raw(name, args))
    }

    private func callAsync<T: Decodable>(_ name: String, _ args: [Any]) async throws -> T {
        let promise = try raw(name, args)
        let value: JSValue = try await withCheckedThrowingContinuation { cont in
            var done = false
            let ok: @convention(block) (JSValue) -> Void = { v in if !done { done = true; cont.resume(returning: v) } }
            let bad: @convention(block) (JSValue) -> Void = { e in
                if done { return }
                done = true
                let code = e.objectForKeyedSubscript("code").flatMap { $0.isString ? $0.toString() : nil }
                cont.resume(throwing: EngineError.js(code: code, message: e.toString() ?? "error"))
            }
            promise.invokeMethod("then", withArguments: [JSValue(object: ok, in: ctx) as Any, JSValue(object: bad, in: ctx) as Any])
        }
        return try decode(value)
    }

    private func decode<T: Decodable>(_ v: JSValue) throws -> T {
        guard let json = ctx.objectForKeyedSubscript("JSON").invokeMethod("stringify", withArguments: [v]).toString(),
              let data = json.data(using: .utf8) else { throw EngineError.badResult("Could not read engine result") }
        do { return try JSONDecoder().decode(T.self, from: data) }
        catch { throw EngineError.badResult("\(T.self): \(error)") }
    }

    // MARK: - Native bridge for the shims

    private func installNative() {
        let native = JSValue(newObjectIn: ctx)!
        let setTimer: @convention(block) (Int, Double) -> Void = { [weak self] id, ms in
            guard let self else { return }
            let item = DispatchWorkItem { [weak self] in
                guard let self else { return }
                self.timers[id] = nil
                self.ctx.objectForKeyedSubscript("__fireTimer").call(withArguments: [id])
            }
            self.timers[id] = item
            DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000, execute: item)
        }
        let clearTimer: @convention(block) (Int) -> Void = { [weak self] id in
            self?.timers.removeValue(forKey: id)?.cancel()
        }
        let fetch: @convention(block) (Int, String, String) -> Void = { [weak self] id, urlString, method in
            guard let self else { return }
            guard let url = URL(string: urlString) else { self.fetchDone(id, -1, "Bad URL"); return }
            var req = URLRequest(url: url, timeoutInterval: 15)
            req.httpMethod = method
            let task = self.session.dataTask(with: req) { [weak self] data, response, error in
                DispatchQueue.main.async {
                    guard let self, self.tasks.removeValue(forKey: id) != nil else { return }
                    if let error { self.fetchDone(id, -1, error.localizedDescription); return }
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                    self.fetchDone(id, status, String(data: data ?? Data(), encoding: .utf8) ?? "")
                }
            }
            self.tasks[id] = task
            task.resume()
        }
        let cancelFetch: @convention(block) (Int) -> Void = { [weak self] id in
            self?.tasks.removeValue(forKey: id)?.cancel()
        }
        let storageGet: @convention(block) (String) -> String? = { [weak self] key in
            self?.defaults.string(forKey: "roadlog." + key)
        }
        let storageSet: @convention(block) (String, JSValue) -> Void = { [weak self] key, value in
            if value.isNull || value.isUndefined { self?.defaults.removeObject(forKey: "roadlog." + key) }
            else { self?.defaults.set(value.toString(), forKey: "roadlog." + key) }
        }
        let log: @convention(block) (String) -> Void = { message in
            #if DEBUG
            print("[engine]", message)
            #endif
        }
        for (name, block) in [("setTimeout", setTimer as Any), ("clearTimeout", clearTimer), ("fetch", fetch), ("cancelFetch", cancelFetch),
                              ("storageGet", storageGet), ("storageSet", storageSet), ("log", log)] {
            native.setObject(block, forKeyedSubscript: name as NSString)
        }
        ctx.setObject(native, forKeyedSubscript: "__native" as NSString)
    }

    private func fetchDone(_ id: Int, _ status: Int, _ body: String) {
        ctx.objectForKeyedSubscript("__fetchDone").call(withArguments: [id, status, body])
    }
}
#endif
