import CryptoKit
import Foundation
import Network

/// Finds your other devices with Raag on the same Wi-Fi, and carries messages to them.
///
/// Nothing goes through a server. Two devices only talk when both are signed in to the same YouTube Music account and you
/// have allowed it once, after checking that both show the same number. From then on everything between them is encrypted
/// with a key that only those two have. The Android app speaks the same language, in Link.kt.
@MainActor
final class Link {
    struct Friend: Codable { var name, kind: String; var key: Data }
    struct Found { var id, name, kind, tag: String; var place: NWEndpoint }

    var onEvent: ((String, Any) -> Void)?
    private static let type = "_raag._tcp"
    private(set) var account = ""
    let me: String
    let name = Host.current().localizedName ?? "Mac"
    private var friends: [String: Friend] = [:]
    private var found: [String: Found] = [:]
    private var wires: [String: Wire] = [:]      // One per device, once it has said who it is.
    private var fresh: [Wire] = []               // Someone called and has not said who it is yet.
    private var listener: NWListener?
    private var browser: NWBrowser?
    private var timer: Timer?
    private var blocked = false
    private var tried: [String: Date] = [:]
    /// Devices that said they no longer know this one. Anyone could say so, so the key stays, but connecting asks again.
    private var strangers: Set<String> = []
    private let file: URL

    init() {
        let home = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent(Bundle.main.bundleIdentifier == "app.raag.player" ? "Raag" : "Raag Check", isDirectory: true)
        file = home.appendingPathComponent("devices.json")
        if let known = UserDefaults.standard.string(forKey: "deviceId") { me = known } else {
            me = Secrets.random(8).map { String(format: "%02x", $0) }.joined()
            UserDefaults.standard.set(me, forKey: "deviceId")
        }
        if let d = try? Data(contentsOf: file), let known = try? JSONDecoder().decode([String: Friend].self, from: d) { friends = known }
    }

    // MARK: On and off

    func start(_ account: String) {
        if account == self.account, listener != nil { return tell() }
        stop()
        guard !account.isEmpty else { return }
        self.account = account
        listen()
        browse()
        timer = Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.beat() } }
        tell()
    }

    func stop() {
        timer?.invalidate(); timer = nil
        listener?.cancel(); listener = nil
        browser?.cancel(); browser = nil
        for w in Array(wires.values) + fresh { w.close() }
        wires = [:]; fresh = []; found = [:]; tried = [:]; account = ""; blocked = false
        tell()
    }

    private static func parameters() -> NWParameters {
        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        tcp.connectionTimeout = 6
        let p = NWParameters(tls: nil, tcp: tcp)
        p.includePeerToPeer = false
        return p
    }

    private func listen() {
        guard let l = try? NWListener(using: Self.parameters()) else { return }
        l.service = NWListener.Service(name: "Raag " + me, type: Self.type, txtRecord: NWTXTRecord(["v": "1", "id": me, "name": String(name.prefix(60)), "kind": "mac", "tag": Secrets.tag(account, me)]))
        l.newConnectionHandler = { [weak self] c in MainActor.assumeIsolated {
            guard let self, self.fresh.count < 8 else { return c.cancel() }
            self.fresh.append(Wire(c, link: self, to: nil, pairing: false))
        } }
        l.stateUpdateHandler = { [weak self] state in MainActor.assumeIsolated {
            guard let self, self.listener === l, case .failed = state else { return }
            self.listener = nil
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in if let self, !self.account.isEmpty, self.listener == nil { self.listen() } }
        } }
        l.start(queue: .main)
        listener = l
    }

    private func browse() {
        let b = NWBrowser(for: .bonjourWithTXTRecord(type: Self.type, domain: nil), using: Self.parameters())
        b.browseResultsChangedHandler = { [weak self] results, _ in MainActor.assumeIsolated {
            guard let self, self.browser === b else { return }
            var now: [String: Found] = [:]
            for r in results {
                guard case .bonjour(let t) = r.metadata, let id = t["id"], id != self.me, Secrets.isId(id) else { continue }
                now[id] = Found(id: id, name: t["name"] ?? "Device", kind: t["kind"] ?? "", tag: t["tag"] ?? "", place: r.endpoint)
            }
            for (id, f) in self.found where self.byHand.contains(id) { now[id] = f }
            self.found = now
            self.reach()
            self.tell()
        } }
        b.stateUpdateHandler = { [weak self] state in MainActor.assumeIsolated {
            guard let self, self.browser === b else { return }
            // macOS asks once whether Raag may look at the local network. Until someone allows it, the search only waits.
            if case .waiting = state { self.blocked = true; self.tell() }
            if case .ready = state { self.blocked = false; self.tell() }
            if case .failed = state {
                self.browser = nil
                DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in if let self, !self.account.isEmpty, self.browser == nil { self.browse() } }
            }
        } }
        b.start(queue: .main)
        browser = b
    }
    private var byHand: Set<String> = []
    #if CHECKS
    /// Test builds only: an emulator cannot be found over Wi-Fi, so a test says where it is.
    func add(_ p: [String: Any]) {
        guard let id = p["id"] as? String, let port = NWEndpoint.Port(rawValue: UInt16(p["port"] as? Int ?? 0)) else { return }
        byHand.insert(id)
        found[id] = Found(id: id, name: p["name"] as? String ?? "Test", kind: p["kind"] as? String ?? "android", tag: Secrets.tag(account, id), place: .hostPort(host: "127.0.0.1", port: port))
        reach(); tell()
    }
    var port: Int { Int(listener?.port?.rawValue ?? 0) }
    #endif

    // MARK: What the interface asks for

    func connect(_ id: String) {
        guard let f = found[id], wires[id] == nil else { return }
        wires[id] = Wire(NWConnection(to: f.place, using: Self.parameters()), link: self, to: f, pairing: !knows(id))
        tell()
    }

    private func knows(_ id: String) -> Bool { friends[id] != nil && !strangers.contains(id) }

    func answer(_ id: String, _ yes: Bool) { wires[id]?.answer(yes) }

    /// Stops waiting for the other device to allow it.
    func cancel(_ id: String) { wires[id]?.close(); tell() }

    func forget(_ id: String) {
        wires[id]?.send(["t": "forget"])
        friends[id] = nil
        save()
        wires[id]?.close(after: 0.3)
        tell()
    }

    func send(_ id: String, _ data: Any) { if let w = wires[id], w.open { w.send(["t": "app", "d": data]) } }

    // MARK: Keeping in touch

    /// Calls the devices you have allowed. The one with the lower id calls first, so they do not both call at once.
    private func reach() {
        for (id, f) in found where knows(id) && wires[id] == nil && f.tag == Secrets.tag(account, id) {
            let last = tried[id]
            if last == nil, me > id { tried[id] = Date(); continue }
            if let last, Date().timeIntervalSince(last) < 6 { continue }
            tried[id] = Date()
            connect(id)
        }
    }

    private func beat() {
        for w in Array(wires.values) + fresh { w.beat() }
        reach()
    }

    func tell() {
        let ids = Set(found.keys).union(friends.keys).union(wires.keys)
        let list = ids.map { id -> [String: Any] in
            let f = found[id], w = wires[id], friend = friends[id]
            return ["id": id, "name": w?.name ?? f?.name ?? friend?.name ?? "Device", "kind": w?.kind ?? f?.kind ?? friend?.kind ?? "", "near": f != nil || w?.open == true,
                    "same": f.map { $0.tag == Secrets.tag(account, id) } ?? true, "known": knows(id), "on": w?.open ?? false,
                    "asking": w?.asking ?? "", "code": w?.code ?? "", "offset": w?.offset ?? 0]
        }.sorted { ($0["name"] as! String, $0["id"] as! String) < ($1["name"] as! String, $1["id"] as! String) }
        onEvent?("link.devices", ["running": !account.isEmpty, "blocked": blocked, "me": me, "name": name, "list": list] as [String: Any])
    }

    private func save() {
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard let d = try? JSONEncoder().encode(friends) else { return }
        try? d.write(to: file, options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    }

    // MARK: What a wire reports

    func friend(_ id: String) -> Friend? { friends[id] }

    /// The caller has said who it is. Two devices can call each other at the same moment: both keep the call of the lower id.
    func named(_ w: Wire) -> Bool {
        fresh.removeAll { $0 === w }
        if let old = wires[w.id], old !== w {
            let mine = me < w.id
            if old.calling, mine, Date().timeIntervalSince(old.began) < 5 { return false }
            old.close(quiet: true)
        }
        wires[w.id] = w
        return true
    }

    func opened(_ w: Wire, key: Data?) {
        strangers.remove(w.id)
        if let key { friends[w.id] = Friend(name: w.name, kind: w.kind, key: key) }
        else if var f = friends[w.id], f.name != w.name { f.name = w.name; friends[w.id] = f } else { return tell() }
        save()
        tell()
    }

    func closed(_ w: Wire, _ why: String) {
        fresh.removeAll { $0 === w }
        guard wires[w.id] === w else { return }
        wires[w.id] = nil
        tried[w.id] = Date()
        if why == "stranger" { strangers.insert(w.id) }
        if why == "forget" { friends[w.id] = nil; save() }
        if !why.isEmpty { onEvent?("link.closed", ["id": w.id, "name": w.name, "why": why]) }
        tell()
    }

    func got(_ w: Wire, _ data: Any) { onEvent?("link.message", ["id": w.id, "offset": w.offset, "data": data]) }
}

/// One connection. Each frame is four bytes of length and then its content: plain while the two introduce themselves, and
/// encrypted from then on.
@MainActor
final class Wire {
    private(set) var id = "", name = "", kind = ""
    private(set) var open = false
    /// `them` while the other device decides, `you` while this one does.
    private(set) var asking = ""
    private(set) var code = ""
    /// How far the other device's clock is ahead of this one, in milliseconds.
    private(set) var offset = 0.0
    let calling: Bool
    let began = Date()
    private let line: NWConnection
    private unowned let link: Link
    private var pairing: Bool
    private var step = 0
    private var dead = false
    private let nonce = Secrets.random(16)
    private let pair = P256.KeyAgreement.PrivateKey()
    private var commit = Data()
    private var keys: Secrets.Keys?
    private var sent: UInt64 = 0, received: UInt64 = 0
    private var heard = Date()
    private var trips: [(trip: Double, offset: Double)] = []

    init(_ line: NWConnection, link: Link, to target: Link.Found?, pairing: Bool) {
        self.line = line; self.link = link; self.pairing = pairing; calling = target != nil
        if let target { id = target.id; name = target.name; kind = target.kind }
        line.stateUpdateHandler = { [weak self] state in MainActor.assumeIsolated {
            switch state {
            case .ready: self?.ready()
            case .failed: self?.close("lost")
            case .waiting where self?.calling == true: self?.close("lost")
            default: break
            }
        } }
        line.start(queue: .main)
        read()
    }

    private func ready() {
        guard calling, step == 0 else { return }
        step = 1
        var hello: [String: Any] = ["v": 1, "id": link.me, "name": link.name, "kind": "mac", "mode": pairing ? "pair" : "open", "nonce": nonce.base64EncodedString()]
        if pairing { hello["commit"] = Secrets.commit(pair.publicKey.x963Representation, nonce).base64EncodedString() }
        plain(hello)
    }

    // MARK: Introductions

    private func introduce(_ m: [String: Any]) {
        if let no = m["no"] as? String { return close(no) }
        func bytes(_ key: String) -> Data { (m[key] as? String).flatMap { Data(base64Encoded: $0) } ?? Data() }
        switch (calling, step) {
        case (false, 0):
            guard m["v"] as? Int == 1, let who = m["id"] as? String, Secrets.isId(who), who != link.me, bytes("nonce").count == 16 else { return close() }
            id = who; name = String((m["name"] as? String ?? "Device").prefix(60)); kind = m["kind"] as? String == "mac" ? "mac" : "android"
            pairing = m["mode"] as? String == "pair"
            theirs = bytes("nonce")
            guard link.named(self) else { return close(quiet: true) }
            var hello: [String: Any] = ["v": 1, "id": link.me, "name": link.name, "kind": "mac", "nonce": nonce.base64EncodedString()]
            if pairing {
                commit = bytes("commit")
                hello["pub"] = pair.publicKey.x963Representation.base64EncodedString()
                plain(hello)
                step = 1
            } else {
                guard let friend = link.friend(id) else { plain(["no": "stranger"]); return close(after: 0.5) }
                plain(hello)
                agree(friend.key, "open")
            }
        case (false, 1):
            let pub = bytes("pub")
            guard Secrets.commit(pub, theirs) == commit, let shared = Secrets.shared(pair, pub) else { return close() }
            agree(shared, "pair")
        case (true, 1):
            guard m["id"] as? String == id, bytes("nonce").count == 16 else { return close() }
            theirs = bytes("nonce")
            if pairing {
                guard let shared = Secrets.shared(pair, bytes("pub")) else { return close() }
                plain(["pub": pair.publicKey.x963Representation.base64EncodedString()])
                agree(shared, "pair")
            } else {
                guard let friend = link.friend(id) else { return close() }
                agree(friend.key, "open")
            }
        default: close()
        }
    }
    private var theirs = Data()

    /// Both sides now have the same secret. Each proves that it is signed in to the same account.
    private func agree(_ secret: Data, _ mode: String) {
        let k = Secrets.Keys(secret, mode: mode, caller: calling ? (link.me, nonce) : (id, theirs), called: calling ? (id, theirs) : (link.me, nonce))
        keys = k
        step = 9
        if pairing { code = k.code; if calling { asking = "them" } }
        if calling || !pairing { prove() }
        link.tell()
    }

    private func prove() { if let keys { send(["t": "proof", "p": keys.proof(link.account, calling ? "caller" : "called").base64EncodedString()]) } }

    func answer(_ yes: Bool) {
        guard asking == "you", let keys else { return }
        asking = ""
        guard yes else { send(["t": "no", "why": "declined"]); return close(after: 0.3) }
        prove()
        start(keys)
    }

    private func start(_ k: Secrets.Keys) {
        open = true; asking = ""; code = ""
        link.opened(self, key: pairing ? k.friend : nil)
        for i in 0..<5 { DispatchQueue.main.asyncAfter(deadline: .now() + Double(i) * 0.12) { [weak self] in self?.ping() } }
    }

    // MARK: Messages

    private static var now: Double { Date().timeIntervalSince1970 * 1000 }
    private func ping() { if open { send(["t": "ping", "a": Self.now]) } }

    func beat() {
        let quiet = Date().timeIntervalSince(heard)
        // Someone may need a minute to look at the numbers on both screens.
        if quiet > (open ? 15 : asking.isEmpty ? 12 : 120) { return close(open || asking.isEmpty ? "lost" : "late") }
        ping()
    }

    private func take(_ m: [String: Any]) {
        switch m["t"] as? String {
        case "proof":
            guard !open, let keys, let p = (m["p"] as? String).flatMap({ Data(base64Encoded: $0) }) else { return }
            guard keys.proves(p, link.account, calling ? "called" : "caller") else { send(["t": "no", "why": "account"]); return close("account", after: 0.3) }
            if pairing, !calling { asking = "you"; link.tell() } else { start(keys) }
        case "no": close(m["why"] as? String ?? "declined")
        case "forget": close("forget")
        case "ping": send(["t": "pong", "a": m["a"] ?? 0, "b": Self.now])
        case "pong":
            guard let a = m["a"] as? Double, let b = m["b"] as? Double else { return }
            let now = Self.now
            trips = (trips + [(now - a, b - (a + now) / 2)]).suffix(10)
            // The quickest round trip says the most about the other clock.
            let best = trips.min { $0.trip < $1.trip }!.offset
            if abs(best - offset) > 4 { offset = best; link.tell() }
        case "app": if open, let d = m["d"] { link.got(self, d) }
        default: break
        }
    }

    func send(_ m: [String: Any]) {
        guard !dead, let keys, let text = try? JSONSerialization.data(withJSONObject: m) else { return }
        guard let box = try? AES.GCM.seal(text, using: calling ? keys.caller : keys.called, nonce: Secrets.count(sent)) else { return close("lost") }
        sent += 1
        frame(box.ciphertext + box.tag)
    }

    private func plain(_ m: [String: Any]) { if let d = try? JSONSerialization.data(withJSONObject: m) { frame(d) } }

    private func frame(_ d: Data) {
        var size = UInt32(d.count).bigEndian
        line.send(content: Data(bytes: &size, count: 4) + d, completion: .contentProcessed { [weak self] e in if e != nil { MainActor.assumeIsolated { self?.close("lost") } } })
    }

    private func read() {
        line.receive(minimumIncompleteLength: 4, maximumLength: 4) { [weak self] d, _, _, e in MainActor.assumeIsolated {
            guard let self, !self.dead else { return }
            guard let d, d.count == 4, e == nil else { return self.close("lost") }
            let size = d.reduce(0) { $0 << 8 | Int($1) }
            guard size > 0, size <= (self.keys == nil ? 4096 : 2_000_000) else { return self.close() }
            self.line.receive(minimumIncompleteLength: size, maximumLength: size) { [weak self] d, _, _, e in MainActor.assumeIsolated {
                guard let self, !self.dead else { return }
                guard let d, d.count == size, e == nil else { return self.close("lost") }
                self.heard = Date()
                self.arrived(d)
                if !self.dead { self.read() }
            } }
        } }
    }

    private func arrived(_ d: Data) {
        if let keys {
            guard d.count >= 16, let box = try? AES.GCM.SealedBox(nonce: Secrets.count(received), ciphertext: d.dropLast(16), tag: d.suffix(16)),
                  let text = try? AES.GCM.open(box, using: calling ? keys.called : keys.caller),
                  let m = try? JSONSerialization.jsonObject(with: text) as? [String: Any] else { return close() }
            received += 1
            take(m)
        } else if let m = try? JSONSerialization.jsonObject(with: d) as? [String: Any] { introduce(m) } else { close() }
    }

    func close(_ why: String = "", quiet: Bool = false, after wait: Double = 0) {
        guard !dead else { return }
        dead = true; open = false
        if !quiet { link.closed(self, why) }
        if wait == 0 { line.cancel() } else { let line = line; DispatchQueue.main.asyncAfter(deadline: .now() + wait) { line.cancel() } }
    }
}

/// The cryptography, all from Apple's own library. Link.kt has the same with Android's.
enum Secrets {
    static func random(_ n: Int) -> Data { SymmetricKey(size: .init(bitCount: n * 8)).withUnsafeBytes { Data($0) } }
    static func isId(_ s: String) -> Bool { s.count == 16 && s.allSatisfy { $0.isHexDigit } }

    /// Lets devices on one account recognise each other without putting the account itself on the network.
    static func tag(_ account: String, _ id: String) -> String { SHA256.hash(data: Data("raag account \(account) \(id)".utf8)).prefix(8).map { String(format: "%02x", $0) }.joined() }

    /// The caller's public key, sealed before it has seen the other one. Nobody in between can then try keys until the numbers match.
    static func commit(_ pub: Data, _ nonce: Data) -> Data { Data(SHA256.hash(data: pub + nonce)) }

    static func shared(_ mine: P256.KeyAgreement.PrivateKey, _ theirs: Data) -> Data? {
        guard let pub = try? P256.KeyAgreement.PublicKey(x963Representation: theirs), let s = try? mine.sharedSecretFromKeyAgreement(with: pub) else { return nil }
        return s.withUnsafeBytes { Data($0) }
    }

    /// Each direction has its own key, so a plain count never repeats.
    static func count(_ n: UInt64) -> AES.GCM.Nonce { var big = n.bigEndian; return try! AES.GCM.Nonce(data: Data(count: 4) + Data(bytes: &big, count: 8)) }

    struct Keys {
        let caller, called: SymmetricKey
        /// Kept, so these two devices know each other next time.
        let friend: Data
        let code: String
        private let root: SymmetricKey

        init(_ secret: Data, mode: String, caller a: (String, Data), called b: (String, Data)) {
            let out = HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: secret), salt: Data(SHA256.hash(data: a.1 + b.1)), info: Data("raag \(mode) \(a.0) \(b.0)".utf8), outputByteCount: 132).withUnsafeBytes { Data($0) }
            caller = SymmetricKey(data: out[0..<32]); called = SymmetricKey(data: out[32..<64]); friend = Data(out[64..<96]); root = SymmetricKey(data: out[96..<128])
            code = String(format: "%04d", out[128..<132].reduce(0) { $0 << 8 | Int($1) } % 10_000)
        }

        func proof(_ account: String, _ role: String) -> Data { Data(HMAC<SHA256>.authenticationCode(for: Data("\(role) \(account)".utf8), using: root)) }
        func proves(_ p: Data, _ account: String, _ role: String) -> Bool { HMAC<SHA256>.isValidAuthenticationCode(p, authenticating: Data("\(role) \(account)".utf8), using: root) }
    }
}
