import AVFoundation

/// Reads a song from Audius or a long recording from the Internet Archive, and hands it to the system player in order.
/// The Archive is slow for each connection on its own, so that takes a few small pieces at once. Audius needs a second to
/// answer, and is quick after that, so there one request brings a long stretch. The same pieces go into a file, so a song that
/// someone listened to can stay on this Mac without being fetched twice. Everything here runs on one queue.
final class WebSource: NSObject, AVAssetResourceLoaderDelegate, URLSessionDataDelegate, @unchecked Sendable {
    private static let piece = 64 * 1024
    static func suits(_ url: URL) -> Bool { url.host == "archive.org" || url.host == "api.audius.co" }

    /// One request, which brings the pieces up to `last`.
    private struct Line { var next: Int, last: Int, rest: Bool, data = Data() }

    private let queue = DispatchQueue(label: "raag.web")
    private let address: URL, stretch: Int, lines: Int, ahead: Int
    private var place: URL      // Where the site sent us, so it is asked only once.
    private var pieces: [Int: Data] = [:], coming: Set<Int> = [], failures: [Int: Int] = [:], open: [Int: Line] = [:], busy = 0
    private var length: Int?, waiting: [AVAssetResourceLoadingRequest] = [], closed = false, over = false, refused = false
    private var session: URLSession!      // It keeps this object until `shut`, also when the rest of a song still has to come.

    private let part: URL?, file: FileHandle?, whole: (URL) -> Void
    private var got = IndexSet(), keeping = false, extra = false, saved = false
    /// Only for a download, which nobody listens to: how much of it is here, in percent, and that the rest will not come.
    private var onPart: ((Int) -> Void)?, onLost: (() -> Void)?, told = 0

    init(_ url: URL, part: URL?, whole: @escaping (URL) -> Void) {
        address = url; place = url
        (stretch, lines, ahead) = url.host == "archive.org" ? (1, 4, 40) : (32, 3, 24)
        self.part = part; self.whole = whole; file = part.flatMap { try? FileHandle(forUpdating: $0) }
        super.init()
        let c = URLSessionConfiguration.ephemeral
        c.httpMaximumConnectionsPerHost = lines; c.timeoutIntervalForRequest = 15; c.urlCache = nil
        c.httpAdditionalHeaders = ["User-Agent": "Raag", "Accept-Encoding": "identity"]
        let order = OperationQueue(); order.underlyingQueue = queue; order.maxConcurrentOperationCount = 1
        session = URLSession(configuration: c, delegate: self, delegateQueue: order)
    }

    /// The player asks this object for the sound because it does not know the address's scheme.
    func item() -> AVPlayerItem {
        var c = URLComponents(url: address, resolvingAgainstBaseURL: false)!
        c.scheme = "raag-web"
        let asset = AVURLAsset(url: c.url!)
        asset.resourceLoader.setDelegate(self, queue: queue)
        return AVPlayerItem(asset: asset)
    }

    /// Fetches only the start, for a song that is up next.
    func begin() { queue.async { [self] in if wants(0) { get(0, upTo: 8) } } }

    /// Saves this song once all of it is here. `extra` also fetches what playing it does not. False when the disk is too full.
    func keep(extra: Bool) -> Bool {
        guard file != nil else { return false }
        queue.async { [self] in keeping = true; self.extra = extra; finish(); goOn() }
        return true
    }

    /// Fetches the whole song without playing it.
    func download(part: @escaping (Int) -> Void, lost: @escaping () -> Void) {
        queue.async { [self] in onPart = part; onLost = lost; keeping = true; extra = true; goOn() }
    }
    /// Ends a download that is no longer wanted.
    func drop() { queue.async { [self] in onPart = nil; onLost = nil; closed = true; shut() } }

    func close() {
        queue.async { [self] in
            if closed { return }
            closed = true
            waiting.forEach { $0.finishLoading(with: URLError(.cancelled)) }
            waiting = []; pieces = [:]
            if keeping, extra, !saved, length != nil { fill() } else { shut() }
        }
    }

    private func shut() {
        if over { return }
        over = true
        session.invalidateAndCancel()
        try? file?.close()
        if let part, !saved { try? FileManager.default.removeItem(at: part) }
    }

    func resourceLoader(_ loader: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
        if closed { return false }
        waiting.append(request)
        serve()
        return true
    }
    func resourceLoader(_ loader: AVAssetResourceLoader, didCancel request: AVAssetResourceLoadingRequest) { waiting.removeAll { $0 === request } }

    private func end(_ d: AVAssetResourceLoadingDataRequest, _ length: Int) -> Int { d.requestsAllDataToEndOfResource ? length : min(length, Int(d.requestedOffset) + d.requestedLength) }

    /// A piece that is here already: in memory, or in the file after moving back in the song.
    private func piece(_ i: Int) -> Data? {
        if let p = pieces[i] { return p }
        guard got.contains(i), let file, (try? file.seek(toOffset: UInt64(i * Self.piece))) != nil, let p = try? file.read(upToCount: Self.piece) else { return nil }
        pieces[i] = p
        return p
    }

    private func goOn() {
        if over { return }
        if onLost != nil, !extra { if busy == 0 { lose() }; return }
        if !closed { serve() } else if extra { fill() } else { shut() }
        if onLost != nil, busy == 0, !saved { lose() }
    }
    private func lose() { let tell = onLost; onLost = nil; onPart = nil; closed = true; shut(); tell?() }

    /// Gives every request what is here already, and fetches what comes next.
    private func serve() {
        guard let length else { return fetch(from: 0, to: 1) }
        waiting.removeAll { r in
            if let info = r.contentInformationRequest { info.contentType = AVFileType.mp3.rawValue; info.contentLength = Int64(length); info.isByteRangeAccessSupported = true }
            guard let d = r.dataRequest else { r.finishLoading(); return true }
            let end = end(d, length)
            while Int(d.currentOffset) < end, let p = piece(Int(d.currentOffset) / Self.piece) {
                let at = Int(d.currentOffset), from = at % Self.piece, n = min(p.count - from, end - at)
                if n <= 0 { break }
                d.respond(with: p.subdata(in: from..<from + n))
            }
            if Int(d.currentOffset) < end { return false }
            r.finishLoading()
            return true
        }
        let places = waiting.compactMap(\.dataRequest).map { (Int($0.currentOffset) / Self.piece, (end($0, length) - 1) / Self.piece) }
        if pieces.count > 160 { pieces = pieces.filter { i, _ in i == 0 || places.contains { i >= $0.0 && i <= $0.0 + ahead } } }
        // The newest request is the one the music needs now.
        for (first, last) in places.reversed() { fetch(from: first, to: min(last + 1, first + ahead)) }
        fill()
    }

    private func wants(_ i: Int) -> Bool { pieces[i] == nil && !got.contains(i) && !coming.contains(i) }

    private func fetch(from first: Int, to end: Int) {
        for i in first..<max(first, end) where busy < lines && wants(i) { get(i, upTo: stretch) }
    }

    /// The rest of a song that stays here. The music comes first, so this only uses lines that are free.
    private func fill() {
        guard keeping, extra, !saved, let length else { return }
        // A download has nobody waiting for the next second of it, so it asks for more at a time.
        let alone = onLost != nil
        for i in 0..<(length + Self.piece - 1) / Self.piece where !got.contains(i) && !coming.contains(i) {
            if busy >= (alone ? 3 : 2) { return }
            get(i, upTo: alone ? 32 : stretch, rest: true)
        }
    }

    private func get(_ i: Int, upTo count: Int, rest: Bool = false) {
        guard !over else { return }
        var last = i
        while last + 1 < i + count, length.map({ (last + 1) * Self.piece < $0 }) ?? true, wants(last + 1) { last += 1 }
        coming.formUnion(i...last); busy += 1
        var request = URLRequest(url: place)
        request.setValue("bytes=\(i * Self.piece)-\((last + 1) * Self.piece - 1)", forHTTPHeaderField: "Range")
        let task = session.dataTask(with: request)
        open[task.taskIdentifier] = Line(next: i, last: last, rest: rest)
        task.resume()
    }

    func urlSession(_ session: URLSession, dataTask task: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard !over, let r = response as? HTTPURLResponse, r.statusCode == 206, let url = r.url, url.scheme == "https",
              let total = r.value(forHTTPHeaderField: "Content-Range")?.split(separator: "/").last.flatMap({ Int($0) }) else {
            // An address that Audius gave us runs out after a while. If its own address does not send pieces either, trying again is no use.
            // A download has the time to ask again, because now and then one of Audius's servers has a bad moment.
            if place == address, stretch > 1, onLost == nil { refused = true }
            return completionHandler(.cancel)
        }
        let first = length == nil
        place = url; length = total
        completionHandler(.allow)
        if first, !closed { serve() }
    }

    func urlSession(_ session: URLSession, dataTask task: URLSessionDataTask, didReceive data: Data) {
        let id = task.taskIdentifier
        open[id]?.data.append(data)
        while !over, let line = open[id], let length, line.next <= line.last, case let size = min(Self.piece, length - line.next * Self.piece), size > 0, line.data.count >= size {
            let i = line.next, p = Data(line.data.prefix(size))
            open[id]?.data = Data(line.data.dropFirst(size)); open[id]?.next = i + 1
            coming.remove(i); failures[i] = nil
            store(i, p)
            if over { return }
            if !closed, !line.rest || !got.contains(i) { pieces[i] = p }
            if !closed { serve() }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let line = open.removeValue(forKey: task.taskIdentifier), !over else { return }
        let free = { [self] in busy -= 1; if line.next <= line.last { coming.subtract(line.next...line.last) } }
        if line.next > line.last || length.map({ line.next * Self.piece >= $0 }) ?? false { free(); return goOn() }
        place = address
        let times = (failures[line.next] ?? 0) + 1
        failures[line.next] = times
        if times < 5, !refused { return queue.asyncAfter(deadline: .now() + 0.5 * Double(times)) { [weak self] in guard let self, !self.over else { return }; free(); self.goOn() } }
        free()
        // Saving the rest did not work out. The music itself goes on.
        if line.rest || closed || onLost != nil { extra = false; return goOn() }
        waiting.forEach { $0.finishLoading(with: URLError(.cannotLoadFromNetwork)) }
        waiting = []
    }

    private func store(_ i: Int, _ data: Data) {
        guard let file, !got.contains(i) else { return }
        guard (try? file.seek(toOffset: UInt64(i * Self.piece))) != nil, (try? file.write(contentsOf: data)) != nil else { extra = false; return }
        got.insert(i)
        if let onPart, let length, case let now = got.count * 100 / ((length + Self.piece - 1) / Self.piece), now >= told + 2 { told = now; onPart(now) }
        finish()
    }

    private func finish() {
        guard keeping, !saved, let length, let part, let file, got.count == (length + Self.piece - 1) / Self.piece else { return }
        guard (try? file.synchronize()) != nil, (try? file.seekToEnd()) == UInt64(length) else { return }
        saved = true
        whole(part)
        if onLost != nil { onLost = nil; onPart = nil; closed = true }
        if closed { shut() }
    }
}
