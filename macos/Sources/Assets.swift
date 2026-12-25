import AppKit
import WebKit

/// Serves the interface and local cover art to the interface web view as raag://app/…
@MainActor
final class Assets: NSObject, WKURLSchemeHandler {
    private let device: DeviceMusic
    init(device: DeviceMusic) { self.device = device }

    nonisolated static var folder: URL { Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true) }
    static func text(_ path: String) -> String? { try? String(contentsOf: folder.appendingPathComponent(path), encoding: .utf8) }
    private static let types = ["html": "text/html", "js": "text/javascript", "css": "text/css", "svg": "image/svg+xml", "woff2": "font/woff2", "json": "application/json", "png": "image/png"]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        if url.path.hasPrefix("/device-art/") {
            guard let data = device.artData(url.lastPathComponent) else { return missing(task, url) }
            return send(task, url, data, data.starts(with: [0x89, 0x50]) ? "image/png" : "image/jpeg", cache: true)
        }
        let file = Self.folder.appendingPathComponent(url.path).standardizedFileURL
        guard file.path.hasPrefix(Self.folder.standardizedFileURL.path + "/"), let data = try? Data(contentsOf: file) else { return missing(task, url) }
        send(task, url, data, Self.types[file.pathExtension] ?? "application/octet-stream", cache: false)
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    private func send(_ task: WKURLSchemeTask, _ url: URL, _ data: Data, _ type: String, cache: Bool) {
        let headers = ["Content-Type": type.hasPrefix("text") ? type + "; charset=utf-8" : type, "Content-Length": String(data.count), "Cache-Control": cache ? "max-age=86400" : "no-cache",
                       "Content-Security-Policy": "default-src 'self'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; connect-src 'self' https://api.audius.co https://archive.org"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }

    private func missing(_ task: WKURLSchemeTask, _ url: URL) {
        task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: nil)!)
        task.didFinish()
    }
}
