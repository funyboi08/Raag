package app.raag.player

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.view.KeyEvent
import org.json.JSONObject
import java.util.concurrent.Executors

/** Lock screen, notification, headset and watch controls. Keeps Android from closing Raag while music plays. */
class PlaybackService : Service() {
    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(i: Intent?, flags: Int, startId: Int): Int {
        running = this
        startForeground(1, notification(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        foreground = true
        onRunningChange?.invoke(true)
        rest()
        i?.action?.let { press(this, it) }
        return START_NOT_STICKY
    }

    private val main = Handler(Looper.getMainLooper())
    private val letGo = Runnable {
        if (SavingService.isBusy && !playing) rest()      // Songs are still being saved, and that would stop with it.
        else if (!playing) {
            stopForeground(STOP_FOREGROUND_DETACH)
            foreground = false
            onRunningChange?.invoke(false)
        }
    }

    /**
     * A paused song keeps its place for half an hour. Android closes a service that steps back sooner than that about a
     * minute later, and then earbuds, the lock screen and the control panel have nothing left to talk to.
     */
    private fun rest() { main.removeCallbacks(letGo); if (!playing) main.postDelayed(letGo, 30 * 60_000L) }

    override fun onTaskRemoved(i: Intent?) { stopForeground(STOP_FOREGROUND_REMOVE); foreground = false; onRunningChange?.invoke(false); close(); stopSelf() }
    override fun onDestroy() { main.removeCallbacks(letGo); running = null; foreground = false; onRunningChange?.invoke(false); releaseWakeLock(); super.onDestroy() }

    companion object {
        var onCommand: ((String, Double) -> Unit)? = null
        var onRunningChange: ((Boolean) -> Unit)? = null
        /** Spotify, Apple Music or Amazon Music on its own page, while that is what plays. The buttons are its then. */
        private var outside: ((String, Double) -> Unit)? = null
        private val work = Executors.newSingleThreadExecutor()
        private var running: PlaybackService? = null
        private var foreground = false
        val isRunning get() = running != null && foreground
        private var session: MediaSession? = null
        private var playing = false
        private var title = ""
        private var artist = ""
        private var artUrl = ""
        private var service = ""
        private var art: Bitmap? = null
        /** What the lock screen shows now. Handing Android the same picture again costs a megabyte each time. */
        private var described = ""
        private var posted = ""

        private var awake: PowerManager.WakeLock? = null

        /** Keeps the phone awake until playback starts or fails, for 30 seconds at most. */
        fun stayAwake(c: Context) {
            val lock = awake ?: c.applicationContext.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "raag:next").apply { setReferenceCounted(false) }.also { awake = it }
            lock.acquire(30_000L)
        }

        fun releaseWakeLock() { awake?.let { if (it.isHeld) it.release() } }

        fun hasController() = outside != null || onCommand != null

        /** Every button ends up here: earbuds, headset, car, watch, lock screen and control panel. */
        fun press(c: Context, name: String, at: Double = 0.0) {
            stayAwake(c)
            val app = c.applicationContext
            // Android allows this from the background right after a media button, and Raag needs it to keep playing there.
            if (running == null) runCatching { app.startForegroundService(Intent(app, PlaybackService::class.java)) }
            else if (!foreground && name != "pause") {
                running?.let { r ->
                    runCatching {
                        r.startForeground(1, notification(r), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
                        foreground = true
                        onRunningChange?.invoke(true)
                        r.rest()
                    }
                }
            }
            (outside ?: onCommand)?.invoke(name, at)
        }

        /** When Android closed Raag completely, a media button posts a notification that opens it again. */
        fun notifyOpen(c: Context) {
            val app = c.applicationContext
            val nm = app.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel("playing", "Now playing", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
            val open = PendingIntent.getActivity(app, 2, Intent(app, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE)
            val note = Notification.Builder(app, "playing").setSmallIcon(R.drawable.ic_mono).setContentTitle("Raag").setContentText("Tap to open Raag and resume playback")
                .setContentIntent(open).setAutoCancel(true).setVisibility(Notification.VISIBILITY_PUBLIC).build()
            runCatching { nm.notify(1, note) }
        }

        /** Keeps controls alive and paused if a web view process had to be rebuilt. */
        fun setPaused(c: Context) {
            playing = false; posted = ""
            releaseWakeLock()
            session?.setPlaybackState(PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP or PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO)
                .setState(PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 0f).build())
            running?.let { r -> post(r); r.rest() }
        }

        fun close() { outside = null; releaseWakeLock(); session?.release(); session = null; described = ""; posted = "" }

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
                if (Build.VERSION.SDK_INT >= 31) it.setMediaButtonBroadcastReceiver(ComponentName(app, MediaButtonReceiver::class.java))
                else @Suppress("DEPRECATION") it.setMediaButtonReceiver(PendingIntent.getBroadcast(app, 0, Intent(Intent.ACTION_MEDIA_BUTTON).setComponent(ComponentName(app, MediaButtonReceiver::class.java)), PendingIntent.FLAG_IMMUTABLE))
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
            // Without a length Android draws no progress bar, so the interface sends this again once the player knows it.
            fun describe() {
                val now = "$title|$artist|${p.optString("album")}|$length|${art?.generationId}"
                if (now == described) return
                described = now
                s.setMetadata(MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title).putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                    .putString(MediaMetadata.METADATA_KEY_ALBUM, p.optString("album")).putLong(MediaMetadata.METADATA_KEY_DURATION, if (length > 0) length else -1).putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art).build())
            }
            val url = p.optString("art")
            if (url != artUrl) {
                artUrl = url; art = null
                work.execute {
                    val got = runCatching {
                        if ("/device-art/" in url) saved(url)
                        else if (url.startsWith("https://")) Kept.of(app).cover(url)?.let { BitmapFactory.decodeByteArray(it, 0, it.size) } else null
                    }.getOrNull()
                    Handler(Looper.getMainLooper()).post { if (url == artUrl && session === s) { art = got; describe(); running?.let { posted = ""; post(it) } } }
                }
            }
            describe()
            s.setPlaybackState(PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP or PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO)
                .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, (p.optDouble("at", 0.0) * 1000).toLong(), if (playing && !p.optBoolean("loading")) 1f else 0f).build())      // The bar waits while the song is still coming.
            // Release the wake lock once playback has actually started or settled into pause.
            if (!playing || !p.optBoolean("loading", false)) releaseWakeLock()
            // Android only lets a visible app start this service; one that is already running just updates.
            if (running == null) { if (playing) runCatching { app.startForegroundService(Intent(app, PlaybackService::class.java)) } }
            else running?.let { r ->
                // The bar moves by itself. The notification only has to change when something in it does.
                val now = "$title|$artist|$playing|$service|${art?.generationId}"
                if (now == posted && foreground == playing) return@let r.rest()
                posted = now
                if (playing) {
                    val ok = runCatching { r.startForeground(1, notification(r), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK) }.isSuccess
                    if (ok && !foreground) { foreground = true; onRunningChange?.invoke(true) }
                    if (!ok) post(r)
                } else post(r)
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

/** Handles earphone and Bluetooth media buttons even after PlaybackService has stepped back or Raag was closed. */
class MediaButtonReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent?) {
        if (i?.action != Intent.ACTION_MEDIA_BUTTON) return
        val ev = if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent::class.java)
        else @Suppress("DEPRECATION") i.getParcelableExtra(Intent.EXTRA_KEY_EVENT)
        if (ev == null || ev.action != KeyEvent.ACTION_DOWN || ev.repeatCount > 0) return
        val name = when (ev.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY -> "play"
            KeyEvent.KEYCODE_MEDIA_PAUSE, KeyEvent.KEYCODE_MEDIA_STOP -> "pause"
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> "toggle"
            KeyEvent.KEYCODE_MEDIA_NEXT -> "next"
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> "previous"
            else -> return
        }
        if (PlaybackService.hasController()) PlaybackService.press(c, name)
        else PlaybackService.notifyOpen(c)
    }
}
