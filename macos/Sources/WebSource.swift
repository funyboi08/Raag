import AVFoundation

/// Reads a long recording from the Internet Archive, whose server is slow for each connection on its own.
/// It fetches a few pieces at once and hands them to the system player in order. Everything here runs on one queue.
final class WebSource: NSObject, AVAssetResourceLoaderDelegate, @unchecked Sendable {
    private static let piece = 64 * 1024, lines = 4, ahead = 40
    static func suits(_ url: URL) -> Bool { url.host == "archive.org" }

    private let queue = DispatchQueue(label: "raag.web")
    private let address: URL
    private var place: URL      // Where the Archive sent us, so it is asked only once.
    private var pieces: [Int: Data] = [:], coming: Set<Int> = [], failures: [Int: Int] = [:]
    private var length: Int?, waiting: [AVAssetResourceLoadingRequest] = [], closed = false
    private let session: URLSession

    init(_ url: URL) {
        address = url; place = url
        let c = URLSessionConfiguration.ephemeral
        c.httpMaximumConnectionsPerHost = Self.lines; c.timeoutIntervalForRequest = 15
        c.httpAdditionalHeaders = ["User-Agent": "Raag", "Accept-Encoding": "identity"]
        let order = OperationQueue(); order.underlyingQueue = queue; order.maxConcurrentOperationCount = 1
        session = URLSession(configuration: c, delegate: nil, delegateQueue: order)
    }

    /// The player asks this object for the sound because it does not know the address's scheme.
    func item() -> AVPlayerItem {
        var c = URLComponents(url: address, resolvingAgainstBaseURL: false)!
        c.scheme = "raag-web"
        let asset = AVURLAsset(url: c.url!)
        asset.resourceLoader.setDelegate(self, queue: queue)
        return AVPlayerItem(asset: asset)
    }

    func close() {
        queue.async { [self] in
            closed = true
            waiting.forEach { $0.finishLoading(with: URLError(.cancelled)) }
            waiting = []; pieces = [:]
            session.invalidateAndCancel()
        }
    }

    func resourceLoader(_ loader: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
        if closed { return false }
        waiting.append(request)
        serve()
        return true
    }
    func resourceLoader(_ loader: AVAssetResourceLoader, didCancel request: AVAssetResourceLoadingRequest) { waiting.removeAll { $0 === request } }

    private func end(_ d: AVAssetResourceLoadingDataRequest, _ length: Int) -> Int { d.requestsAllDataToEndOfResource ? length : min(length, Int(d.requestedOffset) + d.requestedLength) }

    /// Gives every request what is here already, and fetches what comes next.
    private func serve() {
        guard let length else { return fetch(from: 0, to: 1) }
        waiting.removeAll { r in
            if let info = r.contentInformationRequest { info.contentType = AVFileType.mp3.rawValue; info.contentLength = Int64(length); info.isByteRangeAccessSupported = true }
            guard let d = r.dataRequest else { r.finishLoading(); return true }
            let end = end(d, length)
            while Int(d.currentOffset) < end, let p = pieces[Int(d.currentOffset) / Self.piece] {
                let at = Int(d.currentOffset), from = at % Self.piece, n = min(p.count - from, end - at)
                if n <= 0 { break }
                d.respond(with: p.subdata(in: from..<from + n))
            }
            if Int(d.currentOffset) < end { return false }
            r.finishLoading()
            return true
        }
        let places = waiting.compactMap(\.dataRequest).map { (Int($0.currentOffset) / Self.piece, (end($0, length) - 1) / Self.piece) }
        if pieces.count > 4 * Self.ahead { pieces = pieces.filter { i, _ in i == 0 || places.contains { i >= $0.0 && i <= $0.0 + Self.ahead } } }
        // The newest request is the one the music needs now.
        for (first, last) in places.reversed() { fetch(from: first, to: min(last + 1, first + Self.ahead)) }
    }

    private func fetch(from first: Int, to end: Int) {
        for i in first..<max(first, end) where coming.count < Self.lines && pieces[i] == nil && !coming.contains(i) { get(i) }
    }

    private func get(_ i: Int) {
        guard !closed else { return }
        coming.insert(i)
        let start = i * Self.piece
        var request = URLRequest(url: place)
        request.setValue("bytes=\(start)-\(start + Self.piece - 1)", forHTTPHeaderField: "Range")
        session.dataTask(with: request) { [weak self] data, response, _ in
            guard let self, !self.closed else { return }
            let answer = response as? HTTPURLResponse
            if let data, let answer, answer.statusCode == 206, let url = answer.url, url.scheme == "https",
               let total = answer.value(forHTTPHeaderField: "Content-Range")?.split(separator: "/").last.flatMap({ Int($0) }), data.count == min(Self.piece, total - start) {
                self.place = url; self.length = total; self.pieces[i] = data; self.failures[i] = nil
                self.coming.remove(i)
                return self.serve()
            }
            self.place = self.address
            let times = (self.failures[i] ?? 0) + 1
            self.failures[i] = times
            guard times < 5 else {
                self.coming.remove(i)
                self.waiting.forEach { $0.finishLoading(with: URLError(.cannotLoadFromNetwork)) }
                self.waiting = []
                return
            }
            self.queue.asyncAfter(deadline: .now() + 0.5 * Double(times)) { [weak self] in self?.get(i) }
        }.resume()
    }
}
