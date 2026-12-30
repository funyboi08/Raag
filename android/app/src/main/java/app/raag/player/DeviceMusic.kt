package app.raag.player

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.MediaStore
import android.util.Size
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/** Songs stored on this phone, listed by Android's media library, and free music from the web. Both play in Android's own player, so they go on in the background. */
class DeviceMusic(private val context: Context, private val emit: (String, JSONObject) -> Unit) {
    private val source = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
    private val main = Handler(Looper.getMainLooper())
    private var player: MediaPlayer? = null
    private var ready = false
    private var preparing = false
    private var web = false
    private var slow: WebSource? = null
    private var ahead: Pair<String, WebSource>? = null
    private val kept = Kept.of(context)
    private var wanted = false           // Whether it should play once it is ready.
    private val wifi = context.applicationContext.getSystemService(WifiManager::class.java).let {
        @Suppress("DEPRECATION") it.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "raag:stream").apply { setReferenceCounted(false) }
    }
    private var id = ""
    private var lastKey = ""
    private var lastUrl = ""
    private var lastAt = 0.0
    private var level = 1f
    private val sound = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
    private val audio = context.getSystemService(AudioManager::class.java)
    private var interrupted = false      // Paused by a call or an alarm, or waiting for focus to return.
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(sound).setAcceptsDelayedFocusGain(true).setOnAudioFocusChangeListener({
        when (it) {
            AudioManager.AUDIOFOCUS_LOSS -> { pause(); interrupted = false }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> if (player?.isPlaying == true) { pause(); interrupted = true }
            AudioManager.AUDIOFOCUS_GAIN -> if (interrupted) { PlaybackService.stayAwake(context); play(hasFocus = true) }
        }
    }, main).build()
    private var gap = 500L
    private val ticker = object : Runnable {
        override fun run() {
            val p = player ?: return
            // Live radio has no length.
            if (p.isPlaying) {
                val at = p.currentPosition / 1000.0
                lastAt = at
                emit("device.time", JSONObject().put("id", id).put("at", at).put("of", p.duration.coerceAtLeast(0) / 1000.0))
            }
            main.postDelayed(this, gap)
        }
    }

    fun scan(): JSONArray {
        val out = JSONArray()
        val columns = arrayOf(MediaStore.Audio.Media._ID, MediaStore.Audio.Media.TITLE, MediaStore.Audio.Media.ARTIST, MediaStore.Audio.Media.ALBUM, MediaStore.Audio.Media.DURATION, MediaStore.Audio.Media.RELATIVE_PATH)
        context.contentResolver.query(source, columns, "${MediaStore.Audio.Media.IS_MUSIC} != 0 AND ${MediaStore.Audio.Media.DURATION} > 1000", null, "${MediaStore.Audio.Media.ARTIST} COLLATE NOCASE, ${MediaStore.Audio.Media.TITLE} COLLATE NOCASE")?.use { c ->
            while (c.moveToNext()) {
                val key = c.getLong(0).toString()
                fun text(i: Int) = c.getString(i)?.takeIf { it != MediaStore.UNKNOWN_STRING } ?: ""
                // A file without tags is often named "Artist - Title".
                val parts = text(1).split(" - ", limit = 2)
                val named = text(2).isEmpty() && parts.size == 2
                val title = if (named) parts[1] else text(1); val artist = if (named) parts[0] else text(2)
                out.put(JSONObject().put("id", "local:$key").put("localId", key).put("title", title).put("artist", artist).put("album", text(3)).put("duration", c.getLong(4) / 1000.0).put("art", "https://appassets.androidplatform.net/device-art/$key").put("saved", c.getString(5)?.startsWith("Music/Raag") == true))
            }
        }
        return out
    }

    fun picture(id: String, px: Int = 600): Bitmap? = id.toLongOrNull()?.let { runCatching { context.contentResolver.loadThumbnail(ContentUris.withAppendedId(source, it), Size(px, px), null) }.getOrNull() }

    /** The cover of a file, as small as it will be drawn: "96/12" is song 12 at 96 pixels. Making one takes Android a moment, so it is kept. */
    fun art(address: String): ByteArray? {
        val id = address.substringAfterLast('/'); val px = (address.substringBefore('/', "").toIntOrNull() ?: 600).coerceIn(48, 600)
        return kept.made("device-$px-$id") { picture(id, px)?.let { b -> ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.JPEG, 88, it) }.toByteArray() } }
    }

    private fun state(s: String) = emit("device.state", JSONObject().put("id", id).put("state", s))

    /** Plays a file on this phone, or free music: from its saved copy if there is one, or else from its address on the web. */
    fun load(key: String, at: Double, url: String = "", plain: Boolean = false): Boolean {
        release()
        id = key; lastKey = key; lastUrl = url; lastAt = at; wanted = true; preparing = true
        val copy = if (url.startsWith("https://")) kept.song(key) else null
        web = url.startsWith("https://") && copy == null
        val uri = if (url.startsWith("https://")) Uri.parse(url) else ContentUris.withAppendedId(source, key.toLongOrNull() ?: return false.also { preparing = false })
        val p = MediaPlayer()
        return try {
            p.setAudioAttributes(sound)
            p.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK)
            if (copy != null) p.setDataSource(copy.path)
            else if (!plain && WebSource.suits(url)) p.setDataSource((ahead?.takeIf { it.first == key }?.second?.also { ahead = null } ?: source(key, url)).also { s ->
                slow = s
                s.onWait = { waits -> main.post { if (player === p && ready && wanted) state(if (waits) "loading" else "playing") } }
            })
            else if (web) p.setDataSource(url) else p.setDataSource(context, uri)
            p.setVolume(level, level)
            p.setOnPreparedListener {
                preparing = false
                if (at > 0) it.seekTo((at * 1000).toLong(), MediaPlayer.SEEK_CLOSEST)
                ready = true
                if (wanted) play()
                main.post(ticker)
            }
            p.setOnCompletionListener { PlaybackService.stayAwake(context); state("ended") }
            p.setOnErrorListener { _, _, _ ->
                val waiting = interrupted
                val pieces = slow != null; val cut = slow?.cut == true
                val wasWanted = wanted && !waiting
                ready = false; preparing = false
                if (!waiting) wanted = false
                main.removeCallbacks(ticker)
                slow?.close(); slow = null
                if (pieces && !cut) kept.forget(id)      // It may be the reason. A lost connection says nothing about what is here already.
                runCatching { p.release() }
                if (player === p) player = null
                if (wifi.isHeld) wifi.release()
                // A dropped connection while paused or waiting on a call must not skip; the next play() loads it again.
                if (copy != null) { copy.delete(); emit("song.lost", JSONObject().put("id", id)) }
                // A saved copy that does not play is worth less than none, and a site that does not send pieces still plays the ordinary way.
                if (wasWanted && (copy != null || (pieces && !url.startsWith("https://archive.org/")))) { if (!load(lastKey, lastAt, lastUrl, plain = copy == null)) emit("device.error", JSONObject().put("id", id)) }
                else if (wasWanted && web) emit("device.error", JSONObject().put("id", id))
                else state(if (waiting) "waiting" else "paused")
                true
            }
            if (web) {
                p.setOnInfoListener { it, what, _ ->
                    if (what == MediaPlayer.MEDIA_INFO_BUFFERING_START) state("loading")
                    else if (what == MediaPlayer.MEDIA_INFO_BUFFERING_END) state(if (it.isPlaying) "playing" else "paused")
                    false
                }
            }
            p.prepareAsync()
            player = p
            true
        } catch (e: Exception) { preparing = false; p.release(); false }
    }

    fun play(hasFocus: Boolean = false) {
        interrupted = false; wanted = true
        if (preparing) return state("loading")
        if (!ready || player == null) {
            if (lastKey.isEmpty()) return state("paused")
            state("loading")
            if (!load(lastKey, if (lastKey.startsWith("radio:")) 0.0 else lastAt, lastUrl)) state("paused")
            return
        }
        val p = player ?: return
        val grant = if (hasFocus) AudioManager.AUDIOFOCUS_REQUEST_GRANTED else audio.requestAudioFocus(focus)
        when (grant) {
            AudioManager.AUDIOFOCUS_REQUEST_GRANTED -> {
                if (web) wifi.acquire()      // The connection has to stay up while the screen is off.
                p.start(); state("playing")
            }
            AudioManager.AUDIOFOCUS_REQUEST_DELAYED -> {
                interrupted = true
                state("waiting")
            }
            else -> {
                interrupted = true
                state("paused")
            }
        }
    }

    fun pause() {
        interrupted = false; wanted = false
        if (wifi.isHeld) wifi.release()
        val p = player ?: return
        if (ready) {
            lastAt = p.currentPosition / 1000.0
            if (p.isPlaying) p.pause()
            // Exactly where it stopped. While Raag is hidden, the last report of the time can be seconds old.
            if (!id.startsWith("radio:")) emit("device.time", JSONObject().put("id", id).put("at", lastAt).put("of", p.duration.coerceAtLeast(0) / 1000.0))
        }
        state("paused")
    }
    fun seek(at: Double) { lastAt = at; player?.takeIf { ready }?.seekTo((at * 1000).toLong(), MediaPlayer.SEEK_CLOSEST) }
    /** A song from the web. What is here of it already, from the last time it played, is not fetched again. */
    private fun source(key: String, url: String) = WebSource(key, url) { ok -> if (ok) emit("song.kept", JSONObject().put("id", key)) }
    /** Has the start of the next free song here, so moving on to it is quick. */
    fun prepare(key: String, url: String) {
        if (key == id || ahead?.first == key) return
        ahead?.second?.close(); ahead = null
        if (kept.song(key) == null && WebSource.suits(url)) ahead = key to source(key, url).also { it.begin() }
    }
    /** How often to report the time. It costs power, so Raag asks for less while nobody can see it. */
    fun beat(ms: Long) { gap = ms; main.removeCallbacks(ticker); if (ready) main.post(ticker) }
    /** Songs that someone asked to download. They come without being played, each into a file of its own. */
    private val fetching = java.util.concurrent.ConcurrentHashMap<String, WebSource>()
    /** Says what is wrong, or nothing when the song is on its way. */
    fun fetch(key: String, url: String): String? {
        if (kept.song(key) != null) { emit("song.kept", JSONObject().put("id", key)); return null }
        if (fetching.containsKey(key)) return null
        if (!WebSource.suits(url) || key.startsWith("radio:")) return "This cannot be downloaded."
        fun done(ok: Boolean) { fetching.remove(key); emit(if (ok) "song.kept" else "song.failed", JSONObject().put("id", key)) }
        val s = WebSource(key, url, { emit("song.part", JSONObject().put("id", key).put("part", it)) }, ::done)
        fetching[key] = s
        if (s.download()) return null
        fetching.remove(key); s.drop()
        return "full"
    }
    fun stopFetching(key: String) { fetching.remove(key)?.drop() }
    /** Raag closes. What was not finished starts again the next time. */
    fun stopAll() = fetching.keys.toList().forEach(::stopFetching)
    /** Keeps the song that is playing on this phone. False when the phone is too full. */
    fun keep(key: String, more: Boolean) = kept.song(key) != null || key != id || slow?.keep(more) ?: true
    fun volume(v: Double) { level = v.toFloat().coerceIn(0f, 1f); player?.setVolume(level, level) }
    fun release() { main.removeCallbacks(ticker); slow?.close(); slow = null; player?.release(); player = null; ready = false; preparing = false; if (wifi.isHeld) wifi.release(); audio.abandonAudioFocusRequest(focus) }
}
