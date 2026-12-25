import AppKit
import WebKit

/// Spotify, Apple Music and Amazon Music, each on its own website with its own sign-in, plus one Import button.
@MainActor
final class ServiceWindows: NSObject, WKNavigationDelegate, WKUIDelegate, NSToolbarDelegate {
    private struct Service { let name, address, store: String }
    private static let services = [
        "spotify": Service(name: "Spotify", address: "https://open.spotify.com/", store: "5B1F0C1E-6C0B-4C57-9C0B-52A06A6D0002"),
        "apple": Service(name: "Apple Music", address: "https://music.apple.com/", store: "5B1F0C1E-6C0B-4C57-9C0B-52A06A6D0003"),
        "amazon": Service(name: "Amazon Music", address: "https://music.amazon.com/", store: "5B1F0C1E-6C0B-4C57-9C0B-52A06A6D0004"),
    ]
    private var open: [String: (window: NSWindow, web: WKWebView, button: NSButton)] = [:]
    private let onImport: ([String: Any]) -> Void

    init(onImport: @escaping ([String: Any]) -> Void) { self.onImport = onImport }

    func open(_ id: String) -> Bool {
        guard let s = Self.services[id] else { return false }
        if open[id] == nil {
            let web = WKWebView(frame: .zero, configuration: Shell.configuration(store: WKWebsiteDataStore(forIdentifier: UUID(uuidString: s.store)!)))
            web.navigationDelegate = self; web.uiDelegate = self; web.allowsBackForwardNavigationGestures = true
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1120, height: 760), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
            w.title = s.name; w.isReleasedWhenClosed = false; w.contentView = web; w.center()
            let button = NSButton(title: "Import this playlist", target: self, action: #selector(importPressed(_:)))
            button.identifier = NSUserInterfaceItemIdentifier(id); button.bezelStyle = .push; button.keyEquivalent = "i"; button.keyEquivalentModifierMask = .command
            let bar = NSTitlebarAccessoryViewController(), box = NSStackView(views: [button])
            box.edgeInsets = NSEdgeInsets(top: 0, left: 8, bottom: 0, right: 10); box.frame.size = NSSize(width: 230, height: 28)
            bar.view = box; bar.layoutAttribute = .right
            w.addTitlebarAccessoryViewController(bar)
            web.load(URLRequest(url: URL(string: s.address)!))
            open[id] = (w, web, button)
        }
        open[id]?.window.makeKeyAndOrderFront(nil)
        return true
    }

    @objc private func importPressed(_ sender: NSButton) {
        guard let id = sender.identifier?.rawValue, let o = open[id], let js = Assets.text("inject/reader.js") else { return }
        sender.isEnabled = false
        Task {
            defer { sender.isEnabled = true; sender.title = "Import this playlist" }
            // Runs apart from the page's own scripts, so the page cannot see or alter it.
            _ = try? await o.web.evaluateJavaScript(js + ";0", contentWorld: .defaultClient)
            for _ in 0..<500 {
                try? await Task.sleep(for: .milliseconds(300))
                guard let text = try? await o.web.evaluateJavaScript("JSON.stringify(window.__raagRead||null)", contentWorld: .defaultClient) as? String,
                      let r = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return alert("That page closed before Raag finished reading it.", o.window) }
                switch r["status"] as? String {
                case "reading": sender.title = "Reading \(r["count"] ?? 0) songs"
                case "done":
                    guard let rows = r["rows"] as? [Any], !rows.isEmpty else { return alert("No songs found on this page.", o.window) }
                    return onImport(["service": id, "name": r["name"] ?? "", "rows": rows])
                default: return alert(r["error"] as? String ?? "This page could not be read.", o.window)
                }
            }
        }
    }

    #if CHECKS
    /// Opens a service at one page, waits for it, and presses Import.
    func check(_ id: String, _ url: String) async {
        guard open(id), let o = open[id], let u = URL(string: url) else { return }
        try? await Task.sleep(for: .seconds(2))
        o.web.load(URLRequest(url: u))
        try? await Task.sleep(for: .seconds(10))
        o.button.performClick(nil)
        while o.button.isEnabled == false { try? await Task.sleep(for: .milliseconds(200)) }
    }
    #endif

    private func alert(_ text: String, _ window: NSWindow) {
        let a = NSAlert(); a.messageText = text; a.beginSheetModal(for: window)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        decisionHandler(["https", "about", "blob", "data"].contains(action.request.url?.scheme ?? "") ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        webView.load(action.request); return nil
    }
}
