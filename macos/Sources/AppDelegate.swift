import AppKit
import WebKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var window: NSWindow!
    private var shell: Shell!
    private var look: NSKeyValueObservation?

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        // Open at a size that suits the screen in use, from a 13-inch MacBook to a desk monitor.
        let room = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1440, height: 860)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: min(1480, room.width * 0.88), height: min(940, room.height * 0.88)),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = "Raag"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.appearance = Look.appearance
        window.backgroundColor = Look.back
        window.minSize = NSSize(width: 380, height: 440)      // Small enough for a quarter of the screen.
        window.collectionBehavior = [.fullScreenPrimary]
        window.isReleasedWhenClosed = false
        window.delegate = self
        shell = Shell(window: window)
        window.contentView = shell.root
        window.center()
        window.setFrameAutosaveName("RaagMain")
        #if CHECKS
        // RAAG_FRAME=x,y,w,h puts the test window somewhere no other window covers it.
        if let n = ProcessInfo.processInfo.environment["RAAG_FRAME"]?.split(separator: ",").compactMap({ Double($0) }), n.count == 4 {
            window.setFrameAutosaveName(""); window.setFrame(NSRect(x: n[0], y: n[1], width: n[2], height: n[3]), display: true)
        }
        #endif
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
        placeButtons()
        // Going light or dark makes macOS lay out its title bar again, which moves the buttons back.
        look = window.observe(\.effectiveAppearance) { [weak self] _, _ in
            for wait in [0, 0.05, 0.3] { DispatchQueue.main.asyncAfter(deadline: .now() + wait) { MainActor.assumeIsolated { self?.placeButtons() } } }
        }
        shell.start()
    }

    // Closing the window keeps the music going, like other players. Quit with Command-Q.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func windowShouldClose(_ sender: NSWindow) -> Bool { sender.orderOut(nil); return false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return true }
    func applicationWillTerminate(_ notification: Notification) { shell.close() }
    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    // MARK: Window buttons, set inside the sidebar's glass instead of on its edge

    func windowDidResize(_ notification: Notification) { placeButtons() }
    func windowDidBecomeKey(_ notification: Notification) { placeButtons() }
    func windowDidEnterFullScreen(_ notification: Notification) { shell.fullScreen(true) }
    func windowWillExitFullScreen(_ notification: Notification) { shell.fullScreen(false) }
    func windowDidExitFullScreen(_ notification: Notification) { placeButtons() }

    private func placeButtons() {
        guard !window.styleMask.contains(.fullScreen) else { return }
        let buttons = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap { window.standardWindowButton($0) }
        guard let bar = buttons.first?.superview, let holder = bar.superview, let size = buttons.first?.frame.size else { return }
        let height = size.height + 40
        holder.frame = NSRect(x: 0, y: window.frame.height - height, width: window.frame.width, height: height)
        for (i, b) in buttons.enumerated() { b.setFrameOrigin(NSPoint(x: 21 + CGFloat(i) * (size.width + 9), y: (height - size.height) / 2)) }
    }

    private func buildMenu() {
        let bar = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) {
            let holder = NSMenuItem(), menu = NSMenu(title: title)
            items.forEach(menu.addItem)
            holder.submenu = menu
            bar.addItem(holder)
        }
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            i.target = target
            return i
        }
        menu("Raag", [item("About Raag", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(), item("Settings…", #selector(settings), ",", target: self), .separator(),
                      item("Hide Raag", #selector(NSApplication.hide(_:)), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
                      .separator(), item("Quit Raag", #selector(NSApplication.terminate(_:)), "q")])
        menu("Edit", [item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), .separator(),
                      item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"), item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a")])
        menu("Playback", [item("Play or Pause", #selector(playPause), "p", target: self), item("Next Song", #selector(nextSong), String(UnicodeScalar(NSRightArrowFunctionKey)!), target: self), item("Previous Song", #selector(previousSong), String(UnicodeScalar(NSLeftArrowFunctionKey)!), target: self)])
        menu("Window", [item("Close", #selector(NSWindow.performClose(_:)), "w"), item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Zoom", #selector(NSWindow.performZoom(_:))), item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
        NSApp.mainMenu = bar
    }

    @objc private func settings() { shell.openSettings() }
    @objc private func playPause() { shell.command("toggle") }
    @objc private func nextSong() { shell.command("next") }
    @objc private func previousSong() { shell.command("previous") }
}
