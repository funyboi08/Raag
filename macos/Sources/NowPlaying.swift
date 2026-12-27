import AppKit
import MediaPlayer

/// Media keys, Control Center and the lock screen.
@MainActor
final class NowPlaying {
    var onCommand: ((String, Double) -> Void)?
    private var art = "", artwork: MPMediaItemArtwork?
    private var awake: NSObjectProtocol?
    private var pausedAwake: NSObjectProtocol?
    private var pauseTimer: DispatchWorkItem?

    init() {
        let c = MPRemoteCommandCenter.shared()
        for (command, name) in [(c.playCommand, "play"), (c.pauseCommand, "pause"), (c.togglePlayPauseCommand, "toggle"), (c.nextTrackCommand, "next"), (c.previousTrackCommand, "previous")] {
            command.addTarget { [weak self] _ in DispatchQueue.main.async { self?.onCommand?(name, 0) }; return .success }
        }
        c.changePlaybackPositionCommand.addTarget { [weak self] e in
            let at = (e as? MPChangePlaybackPositionCommandEvent)?.positionTime ?? 0
            DispatchQueue.main.async { self?.onCommand?("seek", at) }
            return .success
        }
    }

    func update(_ p: [String: Any], localArt: (String) -> Data?) {
        let playing = p["playing"] as? Bool ?? false
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: p["title"] ?? "", MPMediaItemPropertyArtist: p["artist"] ?? "", MPMediaItemPropertyAlbumTitle: p["album"] ?? "",
            MPMediaItemPropertyPlaybackDuration: p["of"] ?? 0, MPNowPlayingInfoPropertyElapsedPlaybackTime: p["at"] ?? 0, MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
        ]
        let url = p["art"] as? String ?? ""
        if url != art { art = url; artwork = nil; fetch(url, localArt) }
        if let artwork { info[MPMediaItemPropertyArtwork] = artwork }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().playbackState = playing ? .playing : .paused
        if playing {
            pauseTimer?.cancel(); pauseTimer = nil
            if let p = pausedAwake { ProcessInfo.processInfo.endActivity(p); pausedAwake = nil }
            if awake == nil { awake = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep], reason: "Playing music") }
        } else {
            if let a = awake { ProcessInfo.processInfo.endActivity(a); awake = nil }
            // Keep a light activity for 30 minutes after a pause so App Nap does not delay media keys or AirPods.
            if pausedAwake == nil { pausedAwake = ProcessInfo.processInfo.beginActivity(options: [.background], reason: "Paused music") }
            pauseTimer?.cancel()
            let end = DispatchWorkItem { [weak self] in
                MainActor.assumeIsolated {
                    if let p = self?.pausedAwake { ProcessInfo.processInfo.endActivity(p); self?.pausedAwake = nil }
                    self?.pauseTimer = nil
                }
            }
            pauseTimer = end
            DispatchQueue.main.asyncAfter(deadline: .now() + 30 * 60, execute: end)
        }
    }

    func close() {
        pauseTimer?.cancel(); pauseTimer = nil
        if let a = awake { ProcessInfo.processInfo.endActivity(a); awake = nil }
        if let p = pausedAwake { ProcessInfo.processInfo.endActivity(p); pausedAwake = nil }
    }

    private func fetch(_ address: String, _ localArt: (String) -> Data?) {
        guard let url = URL(string: address) else { return }
        if url.scheme == "raag" { if let d = localArt(url.lastPathComponent) { show(d) }; return }
        guard url.scheme == "https" else { return }
        Task { if let (d, _) = try? await URLSession.shared.data(from: url), address == art { show(d) } }
    }

    private func show(_ data: Data) {
        guard let image = NSImage(data: data) else { return }
        let made = Self.wrap(image)
        artwork = made
        MPNowPlayingInfoCenter.default().nowPlayingInfo?[MPMediaItemPropertyArtwork] = made
    }

    /// The system asks for the picture on its own queue, so this closure must not belong to the main actor.
    nonisolated private static func wrap(_ image: NSImage) -> MPMediaItemArtwork { MPMediaItemArtwork(boundsSize: image.size) { _ in image } }
}
