#if CHECKS
import AppKit
import WebKit

/// Developer check: RAAG_SNAPSHOT=<folder> [RAAG_SCRIPT=<js file>] runs a script in the interface and saves pictures of it.
@MainActor
enum Snapshot {
    static let env = ProcessInfo.processInfo.environment

    /// Drags the window corner in and out, as a hand would, and reports how long each step held the app up.
    static func resize(_ window: NSWindow, seconds: Double, done: @escaping (Any) -> Void) {
        let base = window.frame, start = CACurrentMediaTime()
        var steps: [Double] = []
        Timer.scheduledTimer(withTimeInterval: 1.0 / 60, repeats: true) { timer in
            MainActor.assumeIsolated {
                let t = CACurrentMediaTime() - start
                let k = (1 - cos(t / seconds * 4 * .pi)) / 2
                window.setFrame(NSRect(x: base.minX, y: base.minY, width: base.width - 420 * k, height: base.height - 220 * k), display: true)
                steps.append((CACurrentMediaTime() - start - t) * 1000)
                if t >= seconds { timer.invalidate(); window.setFrame(base, display: true); done(["steps": steps.count, "worstStepMs": steps.max() ?? 0]) }
            }
        }
    }

    /// One second of real scroll events at a point measured from the top left, from a mouse wheel or a trackpad.
    static func wheel(_ view: NSView, x: Double, y: Double, dy: Double, trackpad: Bool) {
        let tall = NSScreen.screens.first?.frame.height ?? 0, steps = 30
        for i in 0...steps {
            DispatchQueue.main.asyncAfter(deadline: .now() + Double(i) / 60) {
                guard let e = CGEvent(scrollWheelEvent2Source: nil, units: trackpad ? .pixel : .line, wheelCount: 1, wheel1: Int32(i == steps ? 0 : dy), wheel2: 0, wheel3: 0) else { return }
                if trackpad {
                    e.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
                    e.setIntegerValueField(.scrollWheelEventScrollPhase, value: i == 0 ? 1 : i == steps ? 4 : 2)
                }
                // Without a window, AppKit reads the event's place as a screen point; give it the window point.
                e.location = CGPoint(x: x, y: tall - (view.bounds.height - y))
                if let n = NSEvent(cgEvent: e) { view.scrollWheel(with: n) }
            }
        }
    }

    /// Says which view gets a click at points along the top of the window, and where the window buttons are.
    static func top(of window: NSWindow) -> [String: Any] {
        guard let frame = window.contentView?.superview else { return [:] }
        var hits: [String: String] = [:]
        for y in [6.0, 14, 24, 34, 44, 54] { for x in [120.0, 324, 700, 1200] {
            let view = frame.hitTest(NSPoint(x: x, y: frame.bounds.height - y))
            hits["\(Int(x)),\(Int(y))"] = view.map { "\(type(of: $0)) drags=\($0.mouseDownCanMoveWindow)" } ?? "none"
        } }
        let lights = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap { window.standardWindowButton($0) }.map { b -> String in
            let r = b.convert(b.bounds, to: nil); return "\(Int(r.minX)),\(Int(window.frame.height - r.maxY)) \(Int(r.width))x\(Int(r.height))"
        }
        return ["hits": hits, "lights": lights]
    }

    static func scheduleIfAsked(ui: WKWebView, engine: WKWebView, services: @escaping () -> ServiceWindows) {
        guard let folder = env["RAAG_SNAPSHOT"] else { return }
        let script = env["RAAG_SCRIPT"].flatMap { try? String(contentsOfFile: $0, encoding: .utf8) } ?? "return 'no script'"
        Task {
            try? await Task.sleep(for: .seconds(1))
            if let id = env["RAAG_SERVICE"], let url = env["RAAG_SERVICE_URL"] { await services().check(id, url) }
            var note = ""
            do { note = String(describing: try await ui.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page) ?? "nil") } catch { note = "script error: \((error as NSError).userInfo)" }
            if let js = env["RAAG_ENGINE_SCRIPT"].flatMap({ try? String(contentsOfFile: $0, encoding: .utf8) }) {
                do { note += "\n" + String(describing: try await engine.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: .page) ?? "nil") } catch { note += "\nengine script error: \((error as NSError).userInfo)" }
            }
            for (name, view) in [("ui", ui), ("engine", engine)] {
                if let image = try? await view.takeSnapshot(configuration: nil), let tiff = image.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) {
                    try? png.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png"))
                }
            }
            try? note.write(toFile: folder + "/result.txt", atomically: true, encoding: .utf8)
        }
    }
}
#endif
