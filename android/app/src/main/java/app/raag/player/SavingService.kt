package app.raag.player

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

/**
 * Keeps Raag awake while songs are still being saved and nobody looks at it. When nothing plays, Android puts an app to sleep a
 * few seconds after it leaves the screen, and saving stood still until someone opened Raag again. It runs only while Raag is off
 * the screen and there is something to save. A song that plays already keeps Raag awake by itself.
 */
class SavingService : Service() {
    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(i: Intent?, flags: Int, startId: Int): Int {
        // Android expects this from every service it was asked to start, also when there is nothing left to do by now.
        val ok = runCatching { startForeground(2, notification(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) }.isSuccess
        if (!ok || onScreen) { stopSelf(); return START_NOT_STICKY }
        running = this
        onRunningChange?.invoke(true)
        look()
        return START_NOT_STICKY
    }

    /** Android gives this kind of service six hours a day. The rest is saved the next time Raag is open. */
    override fun onTimeout(startId: Int, fgsType: Int) = stopSelf()
    override fun onTaskRemoved(i: Intent?) = stopSelf()
    override fun onDestroy() {
        main.removeCallbacks(end)
        if (running === this) { running = null; onRunningChange?.invoke(false) }
        awake?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }

    companion object {
        var onRunningChange: ((Boolean) -> Unit)? = null
        private val main = Handler(Looper.getMainLooper())
        private var running: SavingService? = null
        val isRunning get() = running != null
        private var onScreen = true
        private var left = 0
        private var title = ""
        private var part = 0
        private var wait = ""
        /** Songs are on their way right now. */
        val isBusy get() = left > 0 && wait.isEmpty()
        private var awake: PowerManager.WakeLock? = null
        private val end = Runnable { running?.stopSelf() }

        /** The interface says how many songs still have to come, and what they wait for if they do. */
        fun update(left: Int, title: String, part: Int, wait: String) {
            this.left = left; this.title = title; this.part = part; this.wait = wait
            running?.let { r -> r.getSystemService(NotificationManager::class.java).notify(2, notification(r)); look() }
        }

        /** Raag leaves the screen. Android allows a service like this one to start only until then. */
        fun leave(c: Context) {
            onScreen = false
            if (isBusy && running == null && !PlaybackService.isRunning) runCatching { c.startForegroundService(Intent(c, SavingService::class.java)) }
        }
        fun back() { onScreen = true; running?.stopSelf() }

        /** Goes on while songs come. A lost connection is often back within minutes, and Wi-Fi may take all day. */
        private fun look() {
            val r = running ?: return
            main.removeCallbacks(end)
            if (!isBusy) { main.postDelayed(end, if (left > 0 && wait == "away") 5 * 60_000L else 15_000L); return }
            val lock = awake ?: r.applicationContext.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "raag:save").apply { setReferenceCounted(false) }.also { awake = it }
            lock.acquire(10 * 60_000L)      // Asked for again with every bit of progress, so a song that hangs does not cost the whole battery.
        }

        private fun notification(c: Context): Notification {
            c.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel("saving", "Saving songs", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
            return Notification.Builder(c, "saving").setSmallIcon(R.drawable.ic_mono)
                .setContentTitle(if (left == 1) "Saving 1 song" else if (left > 1) "Saving $left songs" else "Songs are saved")
                .setContentText(if (wait == "away") "Waiting for internet" else title)
                .apply { if (isBusy) setProgress(100, part, part == 0) }
                .setContentIntent(PendingIntent.getActivity(c, 3, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
                .setOnlyAlertOnce(true).setOngoing(true).build()
        }
    }
}
