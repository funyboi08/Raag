import CryptoKit
import Foundation

/// Covers and free songs that stay on this Mac until they are cleared in Settings. macOS may empty a cache folder, so they live outside it.
actor Kept {
    static let shared = Kept()

    #if CHECKS
    static let folder = "Raag Check"
    #else
    static let folder = "Raag"
    #endif
    private static let home: URL = {
        var u = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent(folder + "/kept", isDirectory: true)
        try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
        var rule = URLResourceValues(); rule.isExcludedFromBackup = true
        try? u.setResourceValues(rule)
        return u
    }()
    private static let covers = home.appendingPathComponent("covers", isDirectory: true)
    /// Songs that were not finished the last time are of no use.
    private static let songs: URL = {
        let u = home.appendingPathComponent("songs", isDirectory: true)
        try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
        for f in (try? FileManager.default.contentsOfDirectory(at: u, includingPropertiesForKeys: nil)) ?? [] where f.pathExtension == "part" { try? FileManager.default.removeItem(at: f) }
        return u
    }()

    private static func hash(_ s: String) -> String { SHA256.hash(data: Data(s.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined() }

    /// Raag stops saving before the disk gets full.
    static func room() -> Bool { ((try? home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage) ?? 0) > 1_000_000_000 }

    // MARK: Songs

    static func song(_ id: String) -> URL? {
        let f = songs.appendingPathComponent(hash(id) + ".mp3")
        return FileManager.default.fileExists(atPath: f.path) ? f : nil
    }
    /// Where a song is collected while it plays. Radio has no end, so it is never saved.
    static func part(_ id: String) -> URL? {
        guard !id.hasPrefix("radio:"), room() else { return nil }
        let f = songs.appendingPathComponent(hash(id) + "." + UUID().uuidString + ".part")
        return FileManager.default.createFile(atPath: f.path, contents: nil) ? f : nil
    }
    /// The song is complete. Only now does it get the name that Raag plays from.
    static func finish(_ id: String, _ part: URL) -> Bool {
        let f = songs.appendingPathComponent(hash(id) + ".mp3")
        if FileManager.default.fileExists(atPath: f.path) { try? FileManager.default.removeItem(at: part); return true }
        return (try? FileManager.default.moveItem(at: part, to: f)) != nil
    }

    static func drop(_ id: String) { if let f = song(id) { try? FileManager.default.removeItem(at: f) } }

    // MARK: Covers

    private var coming: [String: Task<Data?, Never>] = [:]
    private let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.urlCache = nil; c.timeoutIntervalForRequest = 15; c.httpMaximumConnectionsPerHost = 8
        return URLSession(configuration: c)
    }()

    /// One folder for each cover, with a file for each size of it.
    private static func place(_ address: String) -> URL {
        let plain = address.replacingOccurrences(of: "=w[0-9]+-h[0-9]+-l90-rj$|/[0-9]+x[0-9]+bb\\.", with: "", options: .regularExpression)
        return covers.appendingPathComponent(hash(plain), isDirectory: true).appendingPathComponent(hash(address))
    }

    /// The saved cover, or else the one on the web, which is saved for the next time.
    nonisolated static func cover(_ address: String) async -> Data? {
        if let d = try? Data(contentsOf: place(address)) { return d }
        return await shared.fetch(address)
    }

    private func fetch(_ address: String) async -> Data? {
        if let t = coming[address] { return await t.value }
        guard let url = URL(string: address), url.scheme == "https" else { return nil }
        let t = Task.detached { [session] () -> Data? in
            let file = Self.place(address), folder = file.deletingLastPathComponent()
            if let (data, answer) = try? await session.data(from: url), let r = answer as? HTTPURLResponse, r.statusCode == 200, r.mimeType?.hasPrefix("image/") == true, r.mimeType != "image/svg+xml", data.count < 8_000_000 {
                if Self.room() { try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true); try? data.write(to: file, options: .atomic) }
                return data
            }
            // Without a connection, another size of the same cover is better than none.
            let others = ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []).compactMap { try? Data(contentsOf: $0) }
            return others.max { $0.count < $1.count }
        }
        coming[address] = t
        defer { coming[address] = nil }
        return await t.value
    }

    // MARK: Settings, Storage

    private static func size(_ folder: URL) -> Int {
        let walk = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: [.totalFileAllocatedSizeKey])
        var sum = 0
        while let f = walk?.nextObject() as? URL { sum += (try? f.resourceValues(forKeys: [.totalFileAllocatedSizeKey]).totalFileAllocatedSize) ?? 0 }
        return sum
    }
    static func songsSize() -> Int { size(songs) }
    static func coversSize() -> Int { size(covers) }
    static func clearSongs() { for f in (try? FileManager.default.contentsOfDirectory(at: songs, includingPropertiesForKeys: nil)) ?? [] where f.pathExtension == "mp3" { try? FileManager.default.removeItem(at: f) } }
    static func clearCovers() { try? FileManager.default.removeItem(at: covers) }
}
