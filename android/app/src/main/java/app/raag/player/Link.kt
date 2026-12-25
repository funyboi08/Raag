package app.raag.player

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.DataInputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.ByteBuffer
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Finds your other devices with Raag on the same Wi-Fi, and carries messages to them.
 *
 * Nothing goes through a server. Two devices only talk when both are signed in to the same YouTube Music account and you
 * have allowed it once, after checking that both show the same number. From then on everything between them is encrypted
 * with a key that only those two have. The Mac app speaks the same language, in Link.swift.
 *
 * Everything here runs on the main thread, except the waiting on the network.
 */
class Link(context: Context, private val emit: (String, JSONObject) -> Unit) {
    class Friend(val name: String, val kind: String, val key: ByteArray)
    class Found(val id: String, val name: String, val kind: String, val tag: String, val address: InetAddress, val port: Int, val service: String)

    val main = Handler(Looper.getMainLooper())
    private val nsd = context.getSystemService(NsdManager::class.java)
    private val prefs = context.getSharedPreferences("devices", Context.MODE_PRIVATE)
    val me: String = prefs.getString("id", null) ?: Secrets.random(8).joinToString("") { "%02x".format(it) }.also { prefs.edit().putString("id", it).apply() }
    val name: String = (Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME) ?: Build.MODEL).take(60)
    var account = ""; private set
    private val friends = HashMap<String, Friend>()
    private val found = HashMap<String, Found>()
    private val wires = HashMap<String, Wire>()      // One per device, once it has said who it is.
    private val fresh = ArrayList<Wire>()            // Someone called and has not said who it is yet.
    private val tried = HashMap<String, Long>()
    /** Devices that said they no longer know this one. Anyone could say so, so the key stays, but connecting asks again. */
    private val strangers = HashSet<String>()
    private var server: ServerSocket? = null
    private var shown: NsdManager.RegistrationListener? = null
    private var search: NsdManager.DiscoveryListener? = null
    private val beat = object : Runnable { override fun run() { (wires.values + fresh).forEach { it.beat() }; reach(); main.postDelayed(this, 4000) } }

    init {
        runCatching { JSONObject(prefs.getString("friends", "{}")!!) }.getOrNull()?.let { all ->
            for (id in all.keys()) all.getJSONObject(id).let { friends[id] = Friend(it.getString("name"), it.getString("kind"), Secrets.bytes(it.getString("key"))) }
        }
    }

    // On and off

    fun start(account: String) {
        if (account == this.account && server != null) { look(); return tell() }
        stop()
        if (account.isEmpty()) return
        this.account = account
        listen()
        look()
        main.postDelayed(beat, 4000)
        tell()
    }

    fun stop() {
        main.removeCallbacks(beat)
        val s = server; server = null
        runCatching { s?.close() }
        shown?.let { runCatching { nsd.unregisterService(it) } }; shown = null
        rest()
        (wires.values + fresh).toList().forEach { it.close() }
        wires.clear(); fresh.clear(); found.clear(); tried.clear(); account = ""
        tell()
    }

    /** Off the screen the search only costs battery, unless a device is connected and may have to be found again. */
    fun screen(on: Boolean) { if (account.isEmpty()) return; if (on) look() else if (wires.values.none { it.open }) rest() }

    private fun listen() {
        val s = runCatching { ServerSocket(47115) }.recoverCatching { ServerSocket(0) }.getOrNull() ?: return
        server = s
        Thread {
            while (!s.isClosed) {
                val line = runCatching { s.accept() }.getOrNull() ?: continue
                main.post { if (server === s && fresh.size < 8) fresh.add(Wire(this, line, null, false)) else runCatching { line.close() } }
            }
        }.apply { isDaemon = true }.start()
        val info = NsdServiceInfo().apply {
            serviceName = "Raag $me"; serviceType = TYPE; port = s.localPort
            setAttribute("v", "1"); setAttribute("id", me); setAttribute("name", name); setAttribute("kind", "android"); setAttribute("tag", Secrets.tag(account, me))
        }
        val l = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(i: NsdServiceInfo) {}
            override fun onRegistrationFailed(i: NsdServiceInfo, e: Int) { main.post { if (shown === this) shown = null } }
            override fun onServiceUnregistered(i: NsdServiceInfo) {}
            override fun onUnregistrationFailed(i: NsdServiceInfo, e: Int) {}
        }
        shown = l
        runCatching { nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, l) }.onFailure { shown = null }
    }

    private fun look() {
        if (search != null) return
        val l = object : NsdManager.DiscoveryListener {
            override fun onServiceFound(i: NsdServiceInfo) { main.post { if (search === this && !i.serviceName.contains(me)) { asks.addLast(i); resolve() } } }
            override fun onServiceLost(i: NsdServiceInfo) { main.post { if (search === this && found.values.removeAll { it.service == i.serviceName }) tell() } }
            override fun onDiscoveryStarted(t: String) {}
            override fun onDiscoveryStopped(t: String) {}
            override fun onStartDiscoveryFailed(t: String, e: Int) { main.post { if (search === this) search = null }; if (account.isNotEmpty()) main.postDelayed({ if (account.isNotEmpty()) look() }, 5000) }
            override fun onStopDiscoveryFailed(t: String, e: Int) {}
        }
        search = l
        runCatching { nsd.discoverServices(TYPE, NsdManager.PROTOCOL_DNS_SD, l) }.onFailure { search = null }
    }

    private fun rest() { search?.let { runCatching { nsd.stopServiceDiscovery(it) } }; search = null; asks.clear(); asking = false }

    /** Android looks up one device at a time and refuses a second question while the first is open. */
    private val asks = ArrayDeque<NsdServiceInfo>()
    private var asking = false
    private fun resolve() {
        if (asking) return
        val i = asks.removeFirstOrNull() ?: return
        asking = true
        fun next() { main.post { asking = false; resolve() } }
        @Suppress("DEPRECATION") runCatching {
            nsd.resolveService(i, object : NsdManager.ResolveListener {
                override fun onResolveFailed(s: NsdServiceInfo, e: Int) = next()
                override fun onServiceResolved(s: NsdServiceInfo) {
                    fun text(k: String) = s.attributes[k]?.let { String(it) } ?: ""
                    val all = if (Build.VERSION.SDK_INT >= 34) s.hostAddresses else listOfNotNull(s.host)
                    val at = all.find { it is Inet4Address } ?: all.firstOrNull()
                    val id = text("id")
                    main.post { if (at != null && Secrets.isId(id) && id != me && search != null) { found[id] = Found(id, text("name").ifEmpty { "Device" }, text("kind"), text("tag"), at, s.port, s.serviceName); reach(); tell() } }
                    next()
                }
            })
        }.onFailure { next() }
    }

    /** Test builds only: an emulator cannot be found over Wi-Fi, so a test says where the other device is. */
    fun add(p: JSONObject) {
        if (!BuildConfig.DEBUG) return
        val id = p.getString("id")
        found[id] = Found(id, p.optString("name", "Test"), p.optString("kind", "mac"), Secrets.tag(account, id), InetAddress.getByAddress(byteArrayOf(10, 0, 2, 2)), p.getInt("port"), "test")
        reach(); tell()
    }

    // What the interface asks for

    fun connect(id: String) {
        val f = found[id] ?: return
        if (wires[id] != null) return
        wires[id] = Wire(this, Socket(), f, !knows(id))
        tell()
    }

    private fun knows(id: String) = id in friends && id !in strangers
    fun answer(id: String, yes: Boolean) { wires[id]?.answer(yes) }
    /** Stops waiting for the other device to allow it. */
    fun cancel(id: String) { wires[id]?.close(); tell() }

    fun forget(id: String) {
        wires[id]?.send(JSONObject().put("t", "forget"))
        friends.remove(id); save()
        wires[id]?.close(after = 300)
        tell()
    }

    fun send(id: String, data: Any?) { wires[id]?.takeIf { it.open }?.send(JSONObject().put("t", "app").put("d", data ?: JSONObject.NULL)) }

    // Keeping in touch

    /** Calls the devices you have allowed. The one with the lower id calls first, so they do not both call at once. */
    private fun reach() {
        val now = System.currentTimeMillis()
        for ((id, f) in found.toMap()) {
            if (!knows(id) || wires[id] != null || f.tag != Secrets.tag(account, id)) continue
            val last = tried[id]
            if (last == null && me > id) { tried[id] = now; continue }
            if (last != null && now - last < 6000) continue
            tried[id] = now
            connect(id)
        }
    }

    fun tell() {
        val list = (found.keys + friends.keys + wires.keys).map { id ->
            val f = found[id]; val w = wires[id]; val friend = friends[id]
            JSONObject().put("id", id).put("name", w?.name ?: f?.name ?: friend?.name ?: "Device").put("kind", w?.kind ?: f?.kind ?: friend?.kind ?: "").put("near", f != null || w?.open == true)
                .put("same", f == null || f.tag == Secrets.tag(account, id)).put("known", knows(id)).put("on", w?.open ?: false)
                .put("asking", w?.asking ?: "").put("code", w?.code ?: "").put("offset", w?.offset ?: 0.0)
        }.sortedBy { it.getString("name") + it.getString("id") }
        emit("link.devices", JSONObject().put("running", account.isNotEmpty()).put("blocked", false).put("me", me).put("name", name).put("list", JSONArray(list)))
    }

    private fun save() {
        val all = JSONObject()
        for ((id, f) in friends) all.put(id, JSONObject().put("name", f.name).put("kind", f.kind).put("key", Secrets.text(f.key)))
        prefs.edit().putString("friends", all.toString()).apply()
    }

    // What a wire reports

    fun friend(id: String) = friends[id]

    /** The caller has said who it is. Two devices can call each other at the same moment: both keep the call of the lower id. */
    fun named(w: Wire): Boolean {
        fresh.remove(w)
        val old = wires[w.id]
        if (old != null && old !== w) {
            if (old.calling && me < w.id && System.currentTimeMillis() - old.began < 5000) return false
            old.close(quiet = true)
        }
        wires[w.id] = w
        return true
    }

    fun opened(w: Wire, key: ByteArray?) {
        strangers.remove(w.id)
        val f = friends[w.id]
        if (key != null) { friends[w.id] = Friend(w.name, w.kind, key); save() }
        else if (f != null && f.name != w.name) { friends[w.id] = Friend(w.name, w.kind, f.key); save() }
        tell()
    }

    fun closed(w: Wire, why: String) {
        fresh.remove(w)
        if (wires[w.id] !== w) return
        wires.remove(w.id)
        tried[w.id] = System.currentTimeMillis()
        if (why == "stranger") strangers.add(w.id)
        if (why == "forget") { friends.remove(w.id); save() }
        if (why.isNotEmpty()) emit("link.closed", JSONObject().put("id", w.id).put("name", w.name).put("why", why))
        tell()
    }

    fun got(w: Wire, data: Any?) = emit("link.message", JSONObject().put("id", w.id).put("offset", w.offset).put("data", data ?: JSONObject.NULL))

    companion object { private const val TYPE = "_raag._tcp" }
}

/**
 * One connection. Each frame is four bytes of length and then its content: plain while the two introduce themselves, and
 * encrypted from then on.
 */
class Wire(private val link: Link, private val line: Socket, target: Link.Found?, private var pairing: Boolean) {
    var id = target?.id ?: ""; private set
    var name = target?.name ?: ""; private set
    var kind = target?.kind ?: ""; private set
    var open = false; private set
    /** `them` while the other device decides, `you` while this one does. */
    var asking = ""; private set
    var code = ""; private set
    /** How far the other device's clock is ahead of this one, in milliseconds. */
    var offset = 0.0; private set
    val calling = target != null
    val began = System.currentTimeMillis()
    private var step = 0
    @Volatile private var dead = false
    @Volatile private var secret = false      // Encrypted from here on, so larger frames are fine.
    private val nonce = Secrets.random(16)
    private val pair by lazy { KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair() }
    private var theirs = ByteArray(0)
    private var commit = ByteArray(0)
    private var keys: Secrets.Keys? = null
    private var sent = 0L
    private var received = 0L
    private var heard = System.currentTimeMillis()
    private val trips = ArrayDeque<Pair<Double, Double>>()
    private val out = Executors.newSingleThreadExecutor()

    init {
        Thread {
            try {
                if (target != null) line.connect(InetSocketAddress(target.address, target.port), 6000)
                line.tcpNoDelay = true
                if (target != null) link.main.post { hello() }
                val from = DataInputStream(line.getInputStream().buffered())
                while (!dead) {
                    val size = from.readInt()
                    if (size <= 0 || size > (if (secret) 2_000_000 else 4096)) break
                    val d = ByteArray(size)
                    from.readFully(d)
                    // The next frame may only be readable with the keys this one brings, so wait until it has been dealt with.
                    val done = java.util.concurrent.CountDownLatch(1)
                    link.main.post { try { if (!dead) { heard = System.currentTimeMillis(); arrived(d) } } finally { done.countDown() } }
                    done.await()
                }
                link.main.post { close("lost") }
            } catch (e: Exception) { link.main.post { close("lost") } }
        }.apply { isDaemon = true }.start()
    }

    private fun hello() {
        if (dead || step != 0) return
        step = 1
        val m = about().put("mode", if (pairing) "pair" else "open")
        if (pairing) m.put("commit", Secrets.text(Secrets.commit(Secrets.raw(pair.public as ECPublicKey), nonce)))
        plain(m)
    }
    private fun about() = JSONObject().put("v", 1).put("id", link.me).put("name", link.name).put("kind", "android").put("nonce", Secrets.text(nonce))

    // Introductions

    private fun introduce(m: JSONObject) {
        if (m.has("no")) return close(m.getString("no"))
        fun bytes(k: String) = runCatching { Secrets.bytes(m.optString(k)) }.getOrDefault(ByteArray(0))
        when {
            !calling && step == 0 -> {
                val who = m.optString("id")
                if (m.optInt("v") != 1 || !Secrets.isId(who) || who == link.me || bytes("nonce").size != 16) return close()
                id = who; name = m.optString("name", "Device").take(60); kind = if (m.optString("kind") == "mac") "mac" else "android"
                pairing = m.optString("mode") == "pair"
                theirs = bytes("nonce")
                if (!link.named(this)) return close(quiet = true)
                if (pairing) {
                    commit = bytes("commit")
                    plain(about().put("pub", Secrets.text(Secrets.raw(pair.public as ECPublicKey))))
                    step = 1
                } else {
                    val friend = link.friend(id) ?: run { plain(JSONObject().put("no", "stranger")); return close(after = 500) }
                    plain(about())
                    agree(friend.key, "open")
                }
            }
            !calling && step == 1 -> {
                val pub = bytes("pub")
                if (!MessageDigest.isEqual(Secrets.commit(pub, theirs), commit)) return close()
                agree(Secrets.shared(pair.private, pub) ?: return close(), "pair")
            }
            calling && step == 1 -> {
                if (m.optString("id") != id || bytes("nonce").size != 16) return close()
                theirs = bytes("nonce")
                if (pairing) {
                    val shared = Secrets.shared(pair.private, bytes("pub")) ?: return close()
                    plain(JSONObject().put("pub", Secrets.text(Secrets.raw(pair.public as ECPublicKey))))
                    agree(shared, "pair")
                } else agree((link.friend(id) ?: return close()).key, "open")
            }
            else -> close()
        }
    }

    /** Both sides now have the same secret. Each proves that it is signed in to the same account. */
    private fun agree(shared: ByteArray, mode: String) {
        val mine = link.me to nonce; val other = id to theirs
        val k = Secrets.Keys(shared, mode, if (calling) mine else other, if (calling) other else mine)
        keys = k; secret = true
        step = 9
        if (pairing) { code = k.code; if (calling) asking = "them" }
        if (calling || !pairing) prove()
        link.tell()
    }

    private fun prove() { keys?.let { send(JSONObject().put("t", "proof").put("p", Secrets.text(it.proof(link.account, if (calling) "caller" else "called")))) } }

    fun answer(yes: Boolean) {
        val k = keys
        if (asking != "you" || k == null) return
        asking = ""
        if (!yes) { send(JSONObject().put("t", "no").put("why", "declined")); return close(after = 300) }
        prove()
        start(k)
    }

    private fun start(k: Secrets.Keys) {
        open = true; asking = ""; code = ""
        link.opened(this, if (pairing) k.friend else null)
        for (i in 0 until 5) link.main.postDelayed(::ping, i * 120L)
    }

    // Messages

    private fun ping() { if (open) send(JSONObject().put("t", "ping").put("a", System.currentTimeMillis())) }

    fun beat() {
        val quiet = System.currentTimeMillis() - heard
        // Someone may need a minute to look at the numbers on both screens.
        if (quiet > (if (open) 15_000 else if (asking.isEmpty()) 12_000 else 120_000)) return close(if (open || asking.isEmpty()) "lost" else "late")
        ping()
    }

    private fun take(m: JSONObject) {
        when (m.optString("t")) {
            "proof" -> {
                val k = keys ?: return
                if (open) return
                if (!MessageDigest.isEqual(Secrets.bytes(m.optString("p")), k.proof(link.account, if (calling) "called" else "caller"))) { send(JSONObject().put("t", "no").put("why", "account")); return close("account", after = 300) }
                if (pairing && !calling) { asking = "you"; link.tell() } else start(k)
            }
            "no" -> close(m.optString("why", "declined"))
            "forget" -> close("forget")
            "ping" -> send(JSONObject().put("t", "pong").put("a", m.opt("a")).put("b", System.currentTimeMillis()))
            "pong" -> {
                val now = System.currentTimeMillis().toDouble(); val a = m.getDouble("a"); val b = m.getDouble("b")
                trips.addLast((now - a) to (b - (a + now) / 2)); if (trips.size > 10) trips.removeFirst()
                // The quickest round trip says the most about the other clock.
                val best = trips.minByOrNull { it.first }!!.second
                if (Math.abs(best - offset) > 4) { offset = best; link.tell() }
            }
            "app" -> if (open) link.got(this, m.opt("d"))
        }
    }

    fun send(m: JSONObject) {
        val k = keys ?: return
        if (dead) return
        frame(Secrets.seal(if (calling) k.caller else k.called, sent++, m.toString().toByteArray()))
    }

    private fun plain(m: JSONObject) = frame(m.toString().toByteArray())

    private fun frame(d: ByteArray) {
        if (out.isShutdown) return
        out.execute { runCatching { line.getOutputStream().write(ByteBuffer.allocate(4 + d.size).putInt(d.size).put(d).array()) }.onFailure { link.main.post { close("lost") } } }
    }

    private fun arrived(d: ByteArray) {
        val k = keys
        val text = if (k == null) d else Secrets.unseal(if (calling) k.called else k.caller, received++, d) ?: return close()
        val m = runCatching { JSONObject(String(text)) }.getOrNull() ?: return close()
        if (k == null) introduce(m) else runCatching { take(m) }.onFailure { close() }
    }

    fun close(why: String = "", quiet: Boolean = false, after: Long = 0) {
        if (dead) return
        dead = true; open = false
        if (!quiet) link.closed(this, why)
        val end = Runnable { out.shutdown(); Thread { runCatching { line.close() } }.start() }
        if (after == 0L) end.run() else link.main.postDelayed(end, after)
    }
}

/** The cryptography, all from Android's own library. Link.swift has the same with Apple's. */
object Secrets {
    fun random(n: Int) = ByteArray(n).also { SecureRandom().nextBytes(it) }
    fun text(b: ByteArray): String = Base64.encodeToString(b, Base64.NO_WRAP)
    fun bytes(s: String): ByteArray = Base64.decode(s, Base64.NO_WRAP)
    fun isId(s: String) = Regex("[0-9a-f]{16}").matches(s)
    private fun sha(vararg parts: ByteArray) = MessageDigest.getInstance("SHA-256").apply { parts.forEach(::update) }.digest()
    private fun hmac(key: ByteArray, vararg parts: ByteArray) = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(key, "HmacSHA256")); parts.forEach(::update) }.doFinal()

    /** Lets devices on one account recognise each other without putting the account itself on the network. */
    fun tag(account: String, id: String) = sha("raag account $account $id".toByteArray()).take(8).joinToString("") { "%02x".format(it) }

    /** The caller's public key, sealed before it has seen the other one. Nobody in between can then try keys until the numbers match. */
    fun commit(pub: ByteArray, nonce: ByteArray) = sha(pub, nonce)

    /** A public key as 65 bytes: 4, x and y. */
    fun raw(key: ECPublicKey): ByteArray {
        fun fixed(n: java.math.BigInteger) = n.toByteArray().let { b -> if (b.size > 32) b.copyOfRange(b.size - 32, b.size) else ByteArray(32 - b.size) + b }
        return byteArrayOf(4) + fixed(key.w.affineX) + fixed(key.w.affineY)
    }

    fun shared(mine: PrivateKey, theirs: ByteArray): ByteArray? = runCatching {
        require(theirs.size == 65 && theirs[0] == 4.toByte())
        val curve = AlgorithmParameters.getInstance("EC").apply { init(ECGenParameterSpec("secp256r1")) }.getParameterSpec(ECParameterSpec::class.java)
        val point = ECPoint(java.math.BigInteger(1, theirs.copyOfRange(1, 33)), java.math.BigInteger(1, theirs.copyOfRange(33, 65)))
        val field = (curve.curve.field as java.security.spec.ECFieldFp).p
        // Only a point on the curve is a key. Anything else could be made to give this device's own away.
        require(point.affineX < field && point.affineY < field && (point.affineY.pow(2) - (point.affineX.pow(3) + curve.curve.a * point.affineX + curve.curve.b)).mod(field).signum() == 0)
        val key = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point, curve))
        KeyAgreement.getInstance("ECDH").apply { init(mine); doPhase(key, true) }.generateSecret()
    }.getOrNull()

    /** Each direction has its own key, so a plain count never repeats. */
    private fun cipher(mode: Int, key: ByteArray, n: Long) = Cipher.getInstance("AES/GCM/NoPadding").apply { init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, ByteBuffer.allocate(12).putInt(0).putLong(n).array())) }
    fun seal(key: ByteArray, n: Long, d: ByteArray): ByteArray = cipher(Cipher.ENCRYPT_MODE, key, n).doFinal(d)
    fun unseal(key: ByteArray, n: Long, d: ByteArray): ByteArray? = runCatching { cipher(Cipher.DECRYPT_MODE, key, n).doFinal(d) }.getOrNull()

    class Keys(secret: ByteArray, mode: String, a: Pair<String, ByteArray>, b: Pair<String, ByteArray>) {
        val caller: ByteArray
        val called: ByteArray
        /** Kept, so these two devices know each other next time. */
        val friend: ByteArray
        val code: String
        private val root: ByteArray

        init {
            // HKDF with SHA-256.
            val seed = hmac(sha(a.second, b.second), secret); val info = "raag $mode ${a.first} ${b.first}".toByteArray()
            var out = ByteArray(0); var last = ByteArray(0); var i = 1
            while (out.size < 132) { last = hmac(seed, last, info, byteArrayOf(i++.toByte())); out += last }
            caller = out.copyOfRange(0, 32); called = out.copyOfRange(32, 64); friend = out.copyOfRange(64, 96); root = out.copyOfRange(96, 128)
            code = "%04d".format((ByteBuffer.wrap(out, 128, 4).int.toLong() and 0xffffffffL) % 10_000)
        }

        fun proof(account: String, role: String) = hmac(root, "$role $account".toByteArray())
    }
}
