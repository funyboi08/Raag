import AppKit
import AudioToolbox
import AVFoundation
import CryptoKit

/// Songs from folders you choose: reads their tags once, then plays them with the system decoder. It plays free music from the web too.
@MainActor
final class DeviceMusic {
    struct Song: Codable { var id, path, title, artist, album: String; var duration: Double; var changed: Double; var art: Bool }

    nonisolated private static let kinds: Set = ["mp3", "m4a", "aac", "flac", "wav", "aif", "aiff", "caf"]

    var onEvent: ((String, Any) -> Void)?
    private var songs: [String: Song] = [:]
    private let player = AVPlayer()
    private var playing = ""
    private var web = false, failure: NSKeyValueObservation?, buffer: NSKeyValueObservation?, slow: WebSource?, enough = 8.0, ahead: (id: String, source: WebSource)?, clock: Any?
    private var observers: [Any] = []
    private let home = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent(Kept.folder, isDirectory: true)
    private var index: URL { home.appendingPathComponent("device.json") }
    private var covers: URL { home.appendingPathComponent("covers", isDirectory: true) }

    init() {
        try? FileManager.default.createDirectory(at: covers, withIntermediateDirectories: true)
        if let d = try? Data(contentsOf: index), let list = try? JSONDecoder().decode([Song].self, from: d) { songs = Dictionary(list.map { ($0.id, $0) }) { $1 } }
        beat(500)
        observers.append(player.observe(\.timeControlStatus) { [weak self] _, _ in
            Task { @MainActor in
                guard let self, !self.playing.isEmpty else { return }
                self.state(self.player.timeControlStatus == .playing ? "playing" : self.player.timeControlStatus == .paused ? "paused" : "loading")
            }
        })
        observers.append(NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: nil, queue: .main) { [weak self] note in
            let item = note.object as? AVPlayerItem
            MainActor.assumeIsolated { if let self, item === self.player.currentItem { self.state("ended") } }
        })
    }

    private func state(_ s: String) { onEvent?("device.state", ["id": playing, "state": s]) }

    func list() -> [[String: Any]] {
        songs.values.sorted {
            let byArtist = $0.artist.localizedStandardCompare($1.artist)
            return (byArtist == .orderedSame ? $0.title.localizedStandardCompare($1.title) : byArtist) == .orderedAscending
        }
            .map { ["id": "local:" + $0.id, "saved": $0.path.hasPrefix(saved.path + "/"), "localId": $0.id, "title": $0.title, "artist": $0.artist, "album": $0.album, "duration": $0.duration].merging($0.art ? ["art": "raag://app/device-art/\($0.id)"] : [:]) { $1 } }
    }

    private let saved = FileManager.default.urls(for: .musicDirectory, in: .userDomainMask)[0].appendingPathComponent("Raag", isDirectory: true)
    struct Problem: LocalizedError { let errorDescription: String? }

    /// Saves an audio file from a link into Music/Raag, and adds that folder to the ones Raag reads.
    func download(_ address: String) async throws {
        #if CHECKS
        let test = address.hasPrefix("http://127.0.0.1:")
        #else
        let test = false
        #endif
        guard let url = URL(string: address), url.scheme == "https" || test else { throw Problem(errorDescription: "The link has to start with https.") }
        let (file, response) = try await URLSession(configuration: .ephemeral).download(from: url)
        defer { try? FileManager.default.removeItem(at: file) }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Problem(errorDescription: "There is no file at that link.") }
        let name = (response.suggestedFilename ?? url.lastPathComponent).replacingOccurrences(of: "/", with: " ").replacingOccurrences(of: ":", with: " ")
        let kind = (name as NSString).pathExtension, plain = (name as NSString).deletingPathExtension
        guard Self.kinds.contains(kind.lowercased()), !plain.hasPrefix(".") else { throw Problem(errorDescription: "That link does not lead to an audio file, such as an MP3 or FLAC.") }
        try FileManager.default.createDirectory(at: saved, withIntermediateDirectories: true)
        var place = saved.appendingPathComponent(name), n = 2
        while FileManager.default.fileExists(atPath: place.path) { place = saved.appendingPathComponent("\(plain) \(n).\(kind)"); n += 1 }
        try FileManager.default.moveItem(at: file, to: place)
        let known = UserDefaults.standard.stringArray(forKey: "folders") ?? []
        if !known.contains(where: { saved.path == $0 || saved.path.hasPrefix($0 + "/") }) { UserDefaults.standard.set(known + [saved.path], forKey: "folders") }
    }

    func pickFolder(over window: NSWindow?) -> Bool {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true; panel.canChooseFiles = false; panel.allowsMultipleSelection = true
        panel.directoryURL = FileManager.default.urls(for: .musicDirectory, in: .userDomainMask).first
        panel.message = "Choose folders that hold your music"; panel.prompt = "Add folder"
        guard panel.runModal() == .OK else { return false }
        let known = UserDefaults.standard.stringArray(forKey: "folders") ?? []
        UserDefaults.standard.set(known + panel.urls.map(\.path).filter { !known.contains($0) }, forKey: "folders")
        return true
    }

    func scan() async -> [[String: Any]] {
        let folders = UserDefaults.standard.stringArray(forKey: "folders") ?? [], known = songs, covers = covers
        let found = await Task.detached(priority: .userInitiated) { () -> [String: Song] in
            var files: [(URL, Double)] = []
            for folder in folders {
                let walk = FileManager.default.enumerator(at: URL(fileURLWithPath: folder), includingPropertiesForKeys: [.contentModificationDateKey], options: [.skipsHiddenFiles, .skipsPackageDescendants])
                while let f = walk?.nextObject() as? URL {
                    guard Self.kinds.contains(f.pathExtension.lowercased()) else { continue }
                    files.append((f, (try? f.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate?.timeIntervalSince1970) ?? 0))
                }
            }
            var out: [String: Song] = [:]
            await withTaskGroup(of: Song?.self) { group in
                var next = files.makeIterator()
                func add() -> Bool {
                    guard let (file, changed) = next.next() else { return false }
                    let id = SHA256.hash(data: Data(file.path.utf8)).prefix(10).map { String(format: "%02x", $0) }.joined()
                    group.addTask { if let k = known[id], k.changed == changed { return k }; return await Self.read(file, id: id, changed: changed, covers: covers) }
                    return true
                }
                for _ in 0..<6 where !add() { break }
                while let song = await group.next() { if let song { out[song.id] = song }; _ = add() }
            }
            return out
        }.value
        songs = found
        if let d = try? JSONEncoder().encode(Array(found.values)) { try? d.write(to: index, options: .atomic) }
        return list()
    }

    nonisolated private static func read(_ file: URL, id: String, changed: Double, covers: URL) async -> Song? {
        let asset = AVURLAsset(url: file)
        guard let (time, tags) = try? await asset.load(.duration, .commonMetadata), time.seconds.isFinite, time.seconds > 1 else { return nil }
        func tag(_ key: AVMetadataIdentifier) async -> String? {
            guard let i = AVMetadataItem.metadataItems(from: tags, filteredByIdentifier: key).first else { return nil }
            return try? await i.load(.stringValue)
        }
        // AVFoundation leaves out FLAC tags. The audio file reader has them.
        let plain = fileInfo(file)
        var art = false, cover = plain.art
        if let i = AVMetadataItem.metadataItems(from: tags, filteredByIdentifier: .commonIdentifierArtwork).first, let d = try? await i.load(.dataValue) { cover = d }
        if let d = cover, let small = shrink(d) {
            art = (try? small.write(to: covers.appendingPathComponent(id))) != nil
        }
        let name = file.deletingPathExtension().lastPathComponent, parts = name.components(separatedBy: " - ")
        return Song(id: id, path: file.path, title: await tag(.commonIdentifierTitle) ?? plain.tags["title"] ?? (parts.count > 1 ? parts.dropFirst().joined(separator: " - ") : name),
                    artist: await tag(.commonIdentifierArtist) ?? plain.tags["artist"] ?? (parts.count > 1 ? parts[0] : ""), album: await tag(.commonIdentifierAlbumName) ?? plain.tags["album"] ?? "", duration: time.seconds, changed: changed, art: art)
    }

    nonisolated private static func fileInfo(_ file: URL) -> (tags: [String: String], art: Data?) {
        var handle: AudioFileID?
        guard AudioFileOpenURL(file as CFURL, .readPermission, 0, &handle) == noErr, let handle else { return ([:], nil) }
        defer { AudioFileClose(handle) }
        func read<T: AnyObject>(_ property: AudioFilePropertyID, _ type: T.Type) -> T? {
            var value: Unmanaged<T>?
            var size = UInt32(MemoryLayout<Unmanaged<T>?>.size)
            guard AudioFileGetProperty(handle, property, &size, &value) == noErr else { return nil }
            return value?.takeRetainedValue()
        }
        let tags = read(kAudioFilePropertyInfoDictionary, NSDictionary.self) as? [String: Any] ?? [:]
        return (tags.compactMapValues { ($0 as? String).flatMap { $0.isEmpty ? nil : $0 } }, read(kAudioFilePropertyAlbumArtwork, NSData.self) as Data?)
    }

    /// Covers can be several megabytes each. Keep a 600 pixel copy.
    nonisolated private static func shrink(_ data: Data) -> Data? {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil),
              let img = CGImageSourceCreateThumbnailAtIndex(src, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 600, kCGImageSourceCreateThumbnailWithTransform: true] as CFDictionary) else { return nil }
        return NSBitmapImageRep(cgImage: img).representation(using: .jpeg, properties: [.compressionFactor: 0.85])
    }

    func artData(_ id: String) -> Data? {
        guard let s = songs[id], s.art else { return nil }
        return try? Data(contentsOf: covers.appendingPathComponent(s.id))
    }

    /// Plays a file of yours, or free music: from the copy on this Mac if it was saved, or else from its address on the web.
    func load(_ id: String, at: Double, from address: String? = nil, plain: Bool = false) -> Bool {
        failure = nil; buffer = nil
        slow?.close(); slow = nil
        web = address != nil
        if let address {
            guard let url = URL(string: address), url.scheme == "https" else { return false }
            let copy = Kept.song(id)
            if copy == nil, !plain, WebSource.suits(url) {
                if ahead?.id == id { slow = ahead?.source; ahead = nil } else { slow = source(id, url) }
            }
            let item = copy.map { AVPlayerItem(url: $0) } ?? slow?.item() ?? AVPlayerItem(url: url)
            enough = url.host == "archive.org" ? 8 : 2
            playing = id
            failure = item.observe(\.status) { [weak self] item, _ in
                let failed = item.status == .failed
                guard failed || item.status == .readyToPlay else { return }
                Task { @MainActor in
                    guard let self, self.playing == id else { return }
                    if failed {
                        let now = self.player.currentTime().seconds, from = now.isFinite && now > 0 ? now : at
                        // A saved copy that does not play is worth less than none. Get the song from the web again.
                        if let copy { try? FileManager.default.removeItem(at: copy); self.onEvent?("song.lost", ["id": id]); _ = self.load(id, at: from, from: address) }
                        // A site that does not send pieces still plays the ordinary way.
                        else if self.slow != nil, url.host != "archive.org" { _ = self.load(id, at: from, from: address, plain: true) }
                        else { self.onEvent?("device.error", ["id": id]) }
                    }
                    else if self.slow != nil { self.startWhenAhead(id) }
                    // Start with what is here. macOS would first wait until a slow server can keep up to the end.
                    else if self.player.timeControlStatus == .waitingToPlayAtSpecifiedRate { self.player.playImmediately(atRate: 1) }
                }
            }
            if slow != nil { buffer = item.observe(\.loadedTimeRanges) { [weak self] _, _ in Task { @MainActor in self?.startWhenAhead(id) } } }
            player.replaceCurrentItem(with: item)
            if at > 0 { seek(at) }
            player.play()
            return true
        }
        guard let s = songs[id], FileManager.default.fileExists(atPath: s.path) else { return false }
        playing = id
        player.replaceCurrentItem(with: AVPlayerItem(url: URL(fileURLWithPath: s.path)))
        if at > 0 { seek(at) }
        player.play()
        return true
    }
    private func source(_ id: String, _ url: URL) -> WebSource {
        WebSource(url, part: Kept.part(id)) { [weak self] part in
            if Kept.finish(id, part) { Task { @MainActor in self?.onEvent?("song.kept", ["id": id]) } }
        }
    }
    /// Has the start of the next free song here, so moving on to it is quick.
    func prepare(_ id: String, from address: String) {
        guard id != playing, ahead?.id != id else { return }
        ahead?.source.close(); ahead = nil
        guard Kept.song(id) == nil, let url = URL(string: address), WebSource.suits(url) else { return }
        let s = source(id, url)
        s.begin(); ahead = (id, s)
    }
    /// How often to report the time. It costs power, so Raag asks for less while nobody can see it.
    func beat(_ ms: Int) {
        if let clock { player.removeTimeObserver(clock) }
        clock = player.addPeriodicTimeObserver(forInterval: CMTime(value: CMTimeValue(ms), timescale: 1000), queue: .main) { [weak self] t in
            MainActor.assumeIsolated {
                guard let self, self.player.timeControlStatus == .playing, let of = self.player.currentItem?.duration.seconds, of.isFinite || self.web else { return }
                // Live radio has no length.
                self.onEvent?("device.time", ["id": self.playing, "at": t.seconds.isFinite ? t.seconds : 0, "of": of.isFinite ? of : 0])
            }
        }
    }
    /// Songs that someone asked to download. They come without being played, each into a file of its own.
    private var coming: [String: WebSource] = [:]
    /// Says what is wrong, or nothing when the song is on its way.
    func fetch(_ id: String, from address: String) -> String? {
        if Kept.song(id) != nil { onEvent?("song.kept", ["id": id]); return nil }
        guard coming[id] == nil else { return nil }
        guard let url = URL(string: address), url.scheme == "https", WebSource.suits(url), !id.hasPrefix("radio:") else { return "This cannot be downloaded." }
        guard let part = Kept.part(id) else { return "full" }
        let done = { [weak self] (ok: Bool) in Task { @MainActor in self?.coming[id] = nil; self?.onEvent?(ok ? "song.kept" : "song.failed", ["id": id]) } }
        let s = WebSource(url, part: part) { _ = done(Kept.finish(id, $0)) }
        coming[id] = s
        s.download(part: { [weak self] n in Task { @MainActor in if self?.coming[id] != nil { self?.onEvent?("song.part", ["id": id, "part": n]) } } }, lost: { _ = done(false) })
        return nil
    }
    func stopFetching(_ id: String) { coming.removeValue(forKey: id)?.drop() }
    /// Keeps the song that is playing on this Mac. False when the disk is too full.
    func keep(_ id: String, extra: Bool) -> Bool { Kept.song(id) != nil || id != playing || slow?.keep(extra: extra) ?? true }

    /// With a slow server, the music starts, or goes on after a wait, once a few seconds of it are here.
    private func startWhenAhead(_ id: String) {
        guard playing == id, slow != nil, player.timeControlStatus == .waitingToPlayAtSpecifiedRate, let item = player.currentItem, item.status == .readyToPlay else { return }
        let now = item.currentTime().seconds
        guard let end = item.loadedTimeRanges.map(\.timeRangeValue).first(where: { $0.start.seconds <= now + 0.5 && $0.end.seconds > now })?.end.seconds else { return }
        if end - now >= enough || end >= item.duration.seconds - 1 { player.playImmediately(atRate: 1) }
    }
    func play() { player.play() }
    func pause() { player.pause() }
    func seek(_ at: Double) { player.seek(to: CMTime(seconds: at, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) }
    func volume(_ v: Double) { player.volume = Float(min(1, max(0, v))) }
}
