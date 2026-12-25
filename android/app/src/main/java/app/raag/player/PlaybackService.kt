package app.raag.player

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import org.json.JSONObject
import java.net.URL
import java.util.concurrent.Executors

/** Lock screen, notification, headset and watch controls. Keeps Android from closing Raag while music plays. */
class PlaybackService : Service() {
    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(i: Intent?, flags: Int, startId: Int): Int {
        running = this
        startForeground(1, notification(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        rest()
        i?.action?.let { press(this, it) }
        return START_NOT_STICKY
    }

    private val main = Handler(Looper.getMainLooper())
    private val letGo = Runnable { if (!playing) stopForeground(STOP_FOREGROUND_DETACH) }

    /**
     * A paused song keeps its place for half an hour. Android closes a service that steps back sooner than that about a
     * minute later, and then earbuds, the lock screen and the control panel have nothing left to talk to.
     */
    private fun rest() { main.removeCallbacks(letGo); if (!playing) main.postDelayed(letGo, 30 * 60_000L) }

    override fun onTaskRemoved(i: Intent?) { stopForeground(STOP_FOREGROUND_REMOVE); close(); stopSelf() }
    override fun onDestroy() { main.removeCallbacks(letGo); running = null; super.onDestroy() }

    companion object {
        var onCommand: ((String, Double) -> Unit)? = null
        /** Spotify, Apple Music or Amazon Music on its own page, while that is what plays. The buttons are its then. */
        private var outside: ((String, Double) -> Unit)? = null
        private val work = Executors.newSingleThreadExecutor()
        private var running: PlaybackService? = null
        private var session: MediaSession? = null
        private var playing = false
        private var title = ""
        private var artist = ""
        private var artUrl = ""
        private var service = ""
        private var art: Bitmap? = null

        private var awake: PowerManager.WakeLock? = null

        /** Keeps the phone awake for the moment between a button, or the end of a song, and the sound that follows. */
        fun stayAwake(c: Context) {
            val lock = awake ?: c.applicationContext.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "raag:next").apply { setReferenceCounted(false) }.also { awake = it }
            lock.acquire(10_000)
        }

        /** Every button ends up here: earbuds, headset, car, watch, lock screen and control panel. */
        private fun press(c: Context, name: String, at: Double = 0.0) {
            stayAwake(c)
            // Android allows this from the background right after a media button, and Raag needs it to keep playing there.
            if (running == null) runCatching { c.startForegroundService(Intent(c, PlaybackService::class.java)) }
            (outside ?: onCommand)?.invoke(name, at)
        }

        fun close() { outside = null; session?.release(); session = null }

        /** One of the other services' pages started, paused or changed its song. Only one thing plays at a time. */
        fun page(c: Context, p: JSONObject, control: (String, Double) -> Unit) {
            if (outside !== control) {
                if (!p.optBoolean("playing")) return
                val before = outside
                outside = control
                (before ?: onCommand)?.invoke("pause", 0.0)
            }
            show(c, p) { null }
        }

        /** That page closed. */
        fun left(c: Context, control: (String, Double) -> Unit) {
            if (outside !== control) return
            show(c, JSONObject().put("title", title).put("artist", artist).put("art", artUrl)) { null }
            outside = null
        }

        fun playsPage(control: (String, Double) -> Unit) = outside === control && playing

        /** Raag's own player. */
        fun update(c: Context, p: JSONObject, device: DeviceMusic) {
            outside?.let { page -> if (!p.optBoolean("playing")) return; outside = null; page("pause", 0.0); ServiceActivity.drop() }
            show(c, p) { url -> device.picture(Uri.parse(url).lastPathSegment ?: "", 512) }
        }

        private fun buttons(c: Context) = listOf(
            Triple(android.R.drawable.ic_media_previous, "Previous", button(c, "previous")),
            if (playing) Triple(android.R.drawable.ic_media_pause, "Pause", button(c, "pause")) else Triple(android.R.drawable.ic_media_play, "Play", button(c, "play")),
            Triple(android.R.drawable.ic_media_next, "Next", button(c, "next")),
        )
        private fun button(c: Context, name: String) = PendingIntent.getForegroundService(c, name.hashCode(), Intent(c, PlaybackService::class.java).setAction(name), PendingIntent.FLAG_IMMUTABLE)

        private fun show(c: Context, p: JSONObject, saved: (String) -> Bitmap?) {
            val app = c.applicationContext
            title = p.optString("title"); artist = p.optString("artist"); playing = p.optBoolean("playing")
            val s = session ?: MediaSession(app, "Raag").also {
                session = it
                it.setCallback(object : MediaSession.Callback() {
                    override fun onPlay() = press(app, "play")
                    override fun onPause() = press(app, "pause")
                    override fun onStop() = press(app, "pause")
                    override fun onSkipToNext() = press(app, "next")
                    override fun onSkipToPrevious() = press(app, "previous")
                    override fun onSeekTo(ms: Long) = press(app, "seek", ms / 1000.0)
                })
                it.isActive = true
            }
            service = if (outside == null) "" else p.optString("service", service)
            s.setSessionActivity(screen(app))
            val length = (p.optDouble("of", 0.0) * 1000).toLong()
            fun describe() = s.setMetadata(MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title).putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, p.optString("album")).putLong(MediaMetadata.METADATA_KEY_DURATION, length).putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art).build())
            val url = p.optString("art")
            if (url != artUrl) {
                artUrl = url; art = null
                work.execute {
                    val got = runCatching {
                        if ("/device-art/" in url) saved(url)
                        else if (url.startsWith("https://")) URL(url).openStream().use { BitmapFactory.decodeStream(it) } else null
                    }.getOrNull()
                    Handler(Looper.getMainLooper()).post { if (url == artUrl && session === s) { art = got; describe(); running?.let { post(it) } } }
                }
            }
            describe()
            s.setPlaybackState(PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP or PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO)
                .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, (p.optDouble("at", 0.0) * 1000).toLong(), if (playing) 1f else 0f).build())
            // Android only lets a visible app start this service; one that is already running just updates.
            if (running == null) { if (playing) runCatching { app.startForegroundService(Intent(app, PlaybackService::class.java)) } }
            else running?.let { r ->
                if (playing) runCatching { r.startForeground(1, notification(r), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK) } else post(r)
                r.rest()
            }
        }

        /** What a tap on the controls opens: Raag, or the service page that is playing. */
        private fun screen(c: Context): PendingIntent =
            if (service.isEmpty()) PendingIntent.getActivity(c, 0, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
            else PendingIntent.getActivity(c, service.hashCode(), Intent(c, ServiceActivity::class.java).putExtra("service", service).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)

        private fun post(c: Context) = c.getSystemService(NotificationManager::class.java).notify(1, notification(c))

        private fun notification(c: Context): Notification {
            c.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel("playing", "Now playing", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
            return Notification.Builder(c, "playing").setSmallIcon(R.drawable.ic_mono).setContentTitle(title).setContentText(artist).setLargeIcon(art)
                .setContentIntent(screen(c))
                .setVisibility(Notification.VISIBILITY_PUBLIC).setOngoing(playing)
                .apply { buttons(c).forEach { (icon, label, press) -> addAction(Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(c, icon), label, press).build()) } }
                .setStyle(Notification.MediaStyle().setMediaSession(session?.sessionToken).setShowActionsInCompactView(0, 1, 2)).build()
        }
    }
}
