package app.raag.player

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.MediaStore
import android.util.Size
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream

/** Songs stored on this phone, listed by Android's media library and played by its own decoder. */
class DeviceMusic(private val context: Context, private val emit: (String, JSONObject) -> Unit) {
    private val source = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
    private val main = Handler(Looper.getMainLooper())
    private var player: MediaPlayer? = null
    private var id = ""
    private var level = 1f
    private val sound = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
    private val audio = context.getSystemService(AudioManager::class.java)
    private var interrupted = false      // Paused by a call or an alarm, not by a person.
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(sound).setOnAudioFocusChangeListener {
        when (it) {
            AudioManager.AUDIOFOCUS_LOSS -> { pause(); interrupted = false }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> if (player?.isPlaying == true) { pause(); interrupted = true }
            AudioManager.AUDIOFOCUS_GAIN -> if (interrupted) play()
        }
    }.build()
    private val ticker = object : Runnable {
        override fun run() {
            val p = player ?: return
            if (p.isPlaying) emit("device.time", JSONObject().put("id", id).put("at", p.currentPosition / 1000.0).put("of", p.duration / 1000.0))
            main.postDelayed(this, 500)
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

    fun art(id: String): ByteArrayInputStream? = picture(id)?.let { b -> ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.JPEG, 85, it) }.let { ByteArrayInputStream(it.toByteArray()) } }

    private fun state(s: String) = emit("device.state", JSONObject().put("id", id).put("state", s))

    fun load(key: String, at: Double): Boolean {
        release()
        id = key
        val uri = ContentUris.withAppendedId(source, key.toLongOrNull() ?: return false)
        val p = MediaPlayer()
        return try {
            p.setAudioAttributes(sound)
            p.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK)
            p.setDataSource(context, uri)
            p.setVolume(level, level)
            p.setOnPreparedListener { if (at > 0) it.seekTo((at * 1000).toLong(), MediaPlayer.SEEK_CLOSEST); play(); main.post(ticker) }
            p.setOnCompletionListener { PlaybackService.stayAwake(context); state("ended") }
            p.setOnErrorListener { _, _, _ -> state("paused"); true }
            p.prepareAsync()
            player = p
            true
        } catch (e: Exception) { p.release(); false }
    }

    fun play() {
        val p = player ?: return
        interrupted = false
        if (audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return state("paused")
        p.start(); state("playing")
    }

    fun pause() { interrupted = false; player?.takeIf { it.isPlaying }?.let { it.pause(); state("paused") } }
    fun seek(at: Double) { player?.seekTo((at * 1000).toLong(), MediaPlayer.SEEK_CLOSEST) }
    fun volume(v: Double) { level = v.toFloat().coerceIn(0f, 1f); player?.setVolume(level, level) }
    fun release() { main.removeCallbacks(ticker); player?.release(); player = null; audio.abandonAudioFocusRequest(focus) }
}
