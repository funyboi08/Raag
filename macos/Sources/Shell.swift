import AppKit
import WebKit

/// Holds the interface and the YouTube Music engine, and carries messages between them.
@MainActor
final class Shell: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    let root = NSView()
    private weak var window: NSWindow?
    private var ui: WKWebView!
    private var engine: WKWebView!
    private var engineWindow: NSWindow?
    private let strip = DragStrip()
    private var pending: [(id: String, method: String, params: String)] = []
    private var engineReady = false
    private let device = DeviceMusic()
    private let nowPlaying = NowPlaying()
    private let outputs = Outputs()
    private let link = Link()
    private lazy var services = ServiceWindows { [weak self] in self?.event("service.import", $0); self?.window?.makeKeyAndOrderFront(nil) }
    private static let store = UUID(uuidString: "5B1F0C1E-6C0B-4C57-9C0B-52A06A6D0001")!

    init(window: NSWindow) {
        self.window = window
        super.init()
        root.wantsLayer = true
        makeEngine()
        makeInterface()
        device.onEvent = { [weak self] in self?.event($0, $1) }
        outputs.onChange = { [weak self] in if let self { event("outputs", outputs.state()) } }
        link.onEvent = { [weak self] in self?.event($0, $1) }
        nowPlaying.onCommand = { [weak self] name, at in self?.event("command", ["name": name, "at": at]) }
    }

    func start() {
        ui.load(URLRequest(url: URL(string: "raag://app/index.html")!))
        engine.load(URLRequest(url: Self.home))
        #if CHECKS
        Snapshot.scheduleIfAsked(ui: ui, engine: engine) { [unowned self] in services }
        #endif
    }

    func fullScreen(_ on: Bool) {
        strip.isHidden = on
        event("window.full", on)
    }

    /// Raag is quitting.
    func close() { nowPlaying.close(); outputs.close(); link.stop() }

    func command(_ name: String) { event("command", ["name": name, "at": 0]) }
    func openSettings() { window?.makeKeyAndOrderFront(nil); event("open.settings", true) }

    // MARK: Views

    private static let home = URL(string: "https://music.youtube.com/")!

    static func configuration(store: WKWebsiteDataStore) -> WKWebViewConfiguration {
        let c = WKWebViewConfiguration()
        c.websiteDataStore = store
        c.mediaTypesRequiringUserActionForPlayback = []
        c.preferences.inactiveSchedulingPolicy = .none      // Keep playing while the window is hidden.
        // This is Safari's own engine: say so, or music sites serve their "unsupported browser" page.
        let v = ProcessInfo.processInfo.operatingSystemVersion
        c.applicationNameForUserAgent = "Version/\(v.majorVersion).\(v.minorVersion) Safari/605.1.15"
        return c
    }

    private func fill(_ view: NSView, in parent: NSView) {
        view.frame = parent.bounds
        view.autoresizingMask = [.width, .height]
        parent.addSubview(view)
    }

    private func makeEngine() {
        let c = Self.configuration(store: WKWebsiteDataStore(forIdentifier: Self.store))
        c.userContentController.add(WeakHandler(self), name: "raagEngine")
        if let js = Assets.text("inject/engine.js") {
            c.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        engine = WKWebView(frame: .zero, configuration: c)
        engine.navigationDelegate = self
        engine.uiDelegate = self
        parkEngine()
    }

    /// The YouTube Music page keeps playing out of sight. Hidden and at a fixed size, it costs no drawing and
    /// no layout work while the Raag window is resized.
    private func parkEngine() {
        engine.autoresizingMask = []
        engine.frame = NSRect(x: 0, y: 0, width: 1100, height: 760)
        engine.isHidden = true
        root.addSubview(engine, positioned: .below, relativeTo: ui)
    }

    private func makeInterface() {
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(Assets(device: device), forURLScheme: "raag")
        c.userContentController.add(WeakHandler(self), name: "raag")
        c.preferences.inactiveSchedulingPolicy = .none
        ui = InterfaceView(frame: .zero, configuration: c)
        ui.uiDelegate = self
        ui.navigationDelegate = self
        ui.underPageBackgroundColor = Look.back
        fill(ui, in: root)
        strip.frame = NSRect(x: 0, y: root.bounds.height - DragStrip.height, width: root.bounds.width, height: DragStrip.height)
        strip.autoresizingMask = [.width, .minYMargin]
        strip.behind = ui
        root.addSubview(strip)
    }

    // MARK: Messages

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "raagEngine" {
            // Only YouTube Music's own top page may speak for the engine.
            guard message.webView === engine, message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == "music.youtube.com", let text = message.body as? String else { return }
            if text.hasPrefix("{\"type\":\"ready\"") { engineReady = true; flush() }
            deliver("{\"type\":\"engine\",\"data\":\(text)}")
        } else if message.webView === ui, message.frameInfo.securityOrigin.protocol == "raag",
                  let m = message.body as? [String: Any], let id = m["id"] as? String, let method = m["method"] as? String {
            handle(id, method, m["params"] as? [String: Any] ?? [:])
        }
    }

    private func deliver(_ json: String) {
        ui.callAsyncJavaScript("window.__raagEmit?.(m)", arguments: ["m": json], in: nil, in: .page)
    }

    private static func json(_ value: Any) -> String {
        guard let d = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]) else { return "null" }
        return String(decoding: d, as: UTF8.self)
    }

    private func reply(_ id: String, _ result: Any = NSNull()) { deliver(Self.json(["type": "reply", "id": id, "ok": true, "result": result] as [String: Any])) }
    private func fail(_ id: String, _ why: String) { deliver(Self.json(["type": "reply", "id": id, "ok": false, "error": why] as [String: Any])) }
    private func event(_ name: String, _ data: Any) { deliver(Self.json(["type": "event", "name": name, "data": data] as [String: Any])) }

    private func flush() {
        for p in pending { dispatch(p.id, p.method, p.params) }
        pending = []
    }

    private func dispatch(_ id: String, _ method: String, _ params: String) {
        engine.callAsyncJavaScript("window.__raag.dispatch(id, method, params)", arguments: ["id": id, "method": method, "params": params], in: nil, in: .page) { [weak self] result in
            if case .failure = result { self?.fail(id, "YouTube Music is not open. Check your connection and try again.") }
        }
    }

    private func handle(_ id: String, _ method: String, _ p: [String: Any]) {
        switch method {
        case "ytm":
            let name = p["method"] as? String ?? "", params = Self.json(p["params"] ?? [:])
            if engineReady { dispatch(id, name, params) } else if pending.count < 60 { pending.append((id, name, params)) }
        case "ytm.show": showEngine(signIn: p["signIn"] as? Bool ?? false); reply(id)
        case "ytm.hide": engineWindow?.close(); reply(id)
        case "ytm.reload": engineReady = false; engine.load(URLRequest(url: Self.home)); reply(id)
        case "ytm.signOut":
            engineReady = false
            engine.configuration.websiteDataStore.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) { [weak self] in
                self?.engine.load(URLRequest(url: Self.home)); self?.reply(id)
            }
        case "service.open":
            services.open(p["service"] as? String ?? "") ? reply(id) : fail(id, "Unknown service")
        case "page.read":
            Task { do { reply(id, try await PublicPage.read(p["url"] as? String ?? "")) } catch { fail(id, error.localizedDescription) } }
        case "device.list": reply(id, device.list())
        case "device.scan":
            Task {
                if p["pick"] as? Bool == true, !device.pickFolder(over: window) { return reply(id, device.list()) }
                reply(id, await device.scan())
            }
        case "device.load": device.load(p["id"] as? String ?? "", at: p["at"] as? Double ?? 0, from: p["url"] as? String) ? reply(id) : fail(id, "That file has moved or was deleted.")
        case "device.prepare": device.prepare(p["id"] as? String ?? "", from: p["url"] as? String ?? ""); reply(id)
        case "device.beat": device.beat(p["ms"] as? Int ?? 500); reply(id)
        case "device.play": device.play(); reply(id)
        case "device.pause": device.pause(); reply(id)
        case "device.seek": device.seek(p["at"] as? Double ?? 0); reply(id)
        case "device.volume": device.volume(p["value"] as? Double ?? 1); reply(id)
        case "song.keep": device.keep(p["id"] as? String ?? "", extra: p["extra"] as? Bool ?? false) ? reply(id) : fail(id, "full")
        case "song.fetch": if let wrong = device.fetch(p["id"] as? String ?? "", from: p["url"] as? String ?? "") { fail(id, wrong) } else { reply(id) }
        case "song.stop": device.stopFetching(p["id"] as? String ?? ""); reply(id)
        case "song.drop": Kept.drop(p["id"] as? String ?? ""); reply(id)
        case "songs.have": let ids = p["ids"] as? [String] ?? []; Task { reply(id, await Task.detached { ids.filter { Kept.song($0) != nil } }.value) }
        case "theme":
            Look.choice = p["follow"] as? Bool == true ? "follow" : p["dark"] as? Bool == true ? "dark" : "light"
            window?.appearance = Look.appearance
            ui.underPageBackgroundColor = Look.back
            reply(id)
        case "about": reply(id, ["version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "", "equaliser": false, "ytmApp": false] as [String: Any])
        case "ytm.app":
            // Only YouTube Music may download its songs. A Mac has no app of it, so this opens its website in the browser.
            var c = URLComponents(string: "https://music.youtube.com/")!
            if let v = p["videoId"] as? String { c.path = "/watch"; c.queryItems = [URLQueryItem(name: "v", value: v)] }
            else if let l = p["list"] as? String { c.path = "/playlist"; c.queryItems = [URLQueryItem(name: "list", value: l)] }
            else if let b = p["browse"] as? String { c.path = "/browse/" + b }
            if let url = c.url, NSWorkspace.shared.open(url) { reply(id) } else { fail(id, "The browser did not open.") }
        case "download":
            Task {
                do { try await device.download(p["url"] as? String ?? ""); event("device.changed", await device.scan()); reply(id) } catch { fail(id, error.localizedDescription) }
            }
        case "cache.size": Task { reply(id, await Task.detached { ["songs": Kept.songsSize(), "pages": Self.cacheSize() + Kept.coversSize()] }.value) }
        case "cache.clear":
            // Only what is quick to fetch again. Sign-ins and the library are not caches.
            Task {
                if p["what"] as? String == "songs" { await Task.detached { Kept.clearSongs() }.value; return reply(id) }
                await Task.detached { Kept.clearCovers() }.value
                for store in [ui.configuration.websiteDataStore, engine.configuration.websiteDataStore] { await store.removeData(ofTypes: [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache], modifiedSince: .distantPast) }
                reply(id)
            }
        case "outputs": reply(id, outputs.state())
        case "outputs.play":
            do { try outputs.play(to: p["ids"] as? [String] ?? []); reply(id, outputs.state()) } catch { fail(id, error.localizedDescription) }
        case "outputs.level": outputs.level(p["id"] as? String ?? "", p["value"] as? Double ?? 1); reply(id)
        case "link.start": link.start(p["account"] as? String ?? ""); reply(id)
        case "link.stop": link.stop(); reply(id)
        case "link.connect": link.connect(p["id"] as? String ?? ""); reply(id)
        case "link.cancel": link.cancel(p["id"] as? String ?? ""); reply(id)
        case "link.answer": link.answer(p["id"] as? String ?? "", p["yes"] as? Bool ?? false); reply(id)
        case "link.forget": link.forget(p["id"] as? String ?? ""); reply(id)
        case "link.send": link.send(p["id"] as? String ?? "", p["data"] ?? NSNull()); reply(id)
        case "nowPlaying": nowPlaying.update(p, localArt: device.artData); reply(id)
        #if CHECKS
        case "check.resize": Snapshot.resize(window!, seconds: 3) { [weak self] in self?.reply(id, $0) }
        case "check.wheel": Snapshot.wheel(ui, x: p["x"] as? Double ?? 0, y: p["y"] as? Double ?? 0, dy: p["dy"] as? Double ?? 0, trackpad: p["trackpad"] as? Bool ?? false); reply(id)
        case "check.engine": engine.isHidden = p["hidden"] as? Bool ?? true; reply(id)
        case "check.mark": print("MARK \(p["name"] as? String ?? "")"); fflush(stdout); reply(id)
        case "check.link": link.add(p); reply(id, ["port": link.port, "me": link.me] as [String: Any])
        case "check.top": reply(id, Snapshot.top(of: window!))
        #endif
        default: fail(id, "Unknown request")
        }
    }

    nonisolated private static func cacheSize() -> Int {
        guard let id = Bundle.main.bundleIdentifier else { return 0 }
        let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent(id, isDirectory: true)
        let walk = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: [.totalFileAllocatedSizeKey])
        var sum = 0
        while let f = walk?.nextObject() as? URL { sum += (try? f.resourceValues(forKeys: [.totalFileAllocatedSizeKey]).totalFileAllocatedSize) ?? 0 }
        return sum
    }

    // MARK: YouTube Music window, for signing in and for watching videos

    private func showEngine(signIn: Bool) {
        if engineWindow == nil {
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1060, height: 740), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
            w.title = "YouTube Music"
            w.isReleasedWhenClosed = false
            w.center()
            engineWindow = w
            NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: w, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.returnEngine() }
            }
        }
        guard let w = engineWindow, let content = w.contentView else { return }
        engine.isHidden = false
        fill(engine, in: content)
        w.makeKeyAndOrderFront(nil)
        if signIn {
            // Google's own sign-in page. Raag never sees what is typed there.
            engineReady = false
            engine.load(URLRequest(url: URL(string: "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F")!))
        }
    }

    private func returnEngine() {
        parkEngine()
        if engine.url?.host != "music.youtube.com" { engineReady = false; engine.load(URLRequest(url: Self.home)) }
    }

    // MARK: Web view rules

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if webView === ui { return decisionHandler(url.scheme == "raag" ? .allow : .cancel) }
        decisionHandler(["https", "about", "blob", "data"].contains(url.scheme ?? "") ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { if webView === engine { engineReady = false } }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard webView === engine, (error as NSError).code != NSURLErrorCancelled else { return }
        for p in pending { fail(p.id, "Could not reach YouTube Music. Check your connection.") }
        pending = []
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in if self?.engineReady == false { self?.engine.load(URLRequest(url: Self.home)) } }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === engine { engineReady = false }
        if webView === ui { ui.reload() } else { engine.load(URLRequest(url: Self.home)) }
    }

    /// Links that ask for a new window stay in the same one.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if webView === engine { webView.load(action.request) }
        return nil
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.begin { completionHandler($0 == .OK ? panel.urls : nil) }
    }
}

/// Light and dark for what the interface does not draw itself. The same colours as web/src/styles/app.css.
enum Look {
    static var choice: String {
        get { UserDefaults.standard.string(forKey: "theme") ?? "follow" }
        set { UserDefaults.standard.set(newValue, forKey: "theme") }
    }
    /// No appearance of its own means the window follows macOS.
    static var appearance: NSAppearance? { choice == "dark" ? NSAppearance(named: .darkAqua) : choice == "light" ? NSAppearance(named: .aqua) : nil }
    static let back = NSColor(name: nil) {
        $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? NSColor(srgbRed: 13 / 255, green: 17 / 255, blue: 27 / 255, alpha: 1) : NSColor(srgbRed: 243 / 255, green: 241 / 255, blue: 236 / 255, alpha: 1)
    }
}

/// The interface. A click counts even when it is also the click that brings Raag to the front.
final class InterfaceView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// A web view swallows every click, so without this the window could not be moved by its top edge.
final class DragStrip: NSView {
    static let height: CGFloat = 34
    weak var behind: NSView?
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseDown(with event: NSEvent) {
        guard event.clickCount == 2 else { window?.performDrag(with: event); return }
        // Follow what the user chose in System Settings for a double-click on a title bar.
        switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
        case "None": break
        case "Minimize": window?.performMiniaturize(nil)
        default: window?.performZoom(nil)
        }
    }
    override func scrollWheel(with event: NSEvent) { behind?.scrollWheel(with: event) }
}

/// The content controller keeps its handlers alive, so hand it a weak one.
final class WeakHandler: NSObject, WKScriptMessageHandler {
    private weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { target?.userContentController(c, didReceive: m) }
}

/// Fetches the public playlist pages that link import reads. Nothing else can be requested.
enum PublicPage {
    struct Problem: LocalizedError { let errorDescription: String? }
    static func read(_ address: String) async throws -> String {
        guard let url = URL(string: address), url.scheme == "https", ["open.spotify.com", "music.apple.com"].contains(url.host ?? "") else { throw Problem(errorDescription: "That link cannot be read.") }
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.setValue("text/html", forHTTPHeaderField: "Accept")
        let (data, response) = try await URLSession(configuration: .ephemeral).data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Problem(errorDescription: "That playlist is private or no longer exists.") }
        guard data.count < 12_000_000 else { throw Problem(errorDescription: "That page is too large to read.") }
        return String(decoding: data, as: UTF8.self)
    }
}
