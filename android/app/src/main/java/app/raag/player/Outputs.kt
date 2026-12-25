package app.raag.player

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.bluetooth.BluetoothManager
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaRoute2Info
import android.media.MediaRouter2
import android.media.RouteDiscoveryPreference
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.annotation.RequiresApi
import org.json.JSONArray
import org.json.JSONObject

/**
 * The speakers and headphones this phone can play to.
 *
 * Android itself decides where sound goes, and how many devices may play at once depends on the phone and on what is
 * connected. Raag asks Android's media router, so it only offers what this phone can really do.
 */
class Outputs(private val screen: Activity, private val emit: () -> Unit, private val say: (String) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val audio = screen.getSystemService(AudioManager::class.java)
    private val router = if (Build.VERSION.SDK_INT >= 30) runCatching { MediaRouter2.getInstance(screen) }.getOrNull() else null
    private val tell = Runnable { emit() }
    private var stop: (() -> Unit)? = null

    /** Connecting one pair of earbuds causes a burst of these, so answer once it is over. */
    private fun changed() { main.removeCallbacks(tell); main.postDelayed(tell, 200) }

    private val coming = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(d: Array<AudioDeviceInfo>) = changed()
        override fun onAudioDevicesRemoved(d: Array<AudioDeviceInfo>) = changed()
    }

    init {
        audio.registerAudioDeviceCallback(coming, main)
        if (Build.VERSION.SDK_INT >= 30) router?.let(::follow)
    }

    @RequiresApi(30)
    private fun follow(r: MediaRouter2) {
        val run = screen.mainExecutor
        val routes = object : MediaRouter2.RouteCallback() {
            @Deprecated("Android 14 has a newer one, which calls these too") override fun onRoutesAdded(l: List<MediaRoute2Info>) = changed()
            @Deprecated("Android 14 has a newer one, which calls these too") override fun onRoutesRemoved(l: List<MediaRoute2Info>) = changed()
            @Deprecated("Android 14 has a newer one, which calls these too") override fun onRoutesChanged(l: List<MediaRoute2Info>) = changed()
            override fun onRoutesUpdated(l: List<MediaRoute2Info>) = changed()
        }
        val moves = object : MediaRouter2.TransferCallback() {
            override fun onTransfer(a: MediaRouter2.RoutingController, b: MediaRouter2.RoutingController) = changed()
            override fun onTransferFailure(route: MediaRoute2Info) { say("Android did not switch to ${route.name}. Try the phone’s own sound panel."); changed() }
        }
        val controls = object : MediaRouter2.ControllerCallback() { override fun onControllerUpdated(c: MediaRouter2.RoutingController) = changed() }
        r.registerRouteCallback(run, routes, RouteDiscoveryPreference.Builder(listOf(MediaRoute2Info.FEATURE_LIVE_AUDIO), false).build())
        r.registerTransferCallback(run, moves)
        r.registerControllerCallback(run, controls)
        stop = { r.unregisterRouteCallback(routes); r.unregisterTransferCallback(moves); r.unregisterControllerCallback(controls) }
    }

    fun close() { main.removeCallbacks(tell); audio.unregisterAudioDeviceCallback(coming); stop?.invoke(); stop = null }

    /** Without the Nearby devices permission Android names only what plays now, not the other Bluetooth devices. */
    val permissions = if (Build.VERSION.SDK_INT >= 31) arrayOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN) else emptyArray()
    val allowed get() = permissions.all { screen.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }

    fun state(): JSONObject {
        val list = JSONArray()
        var many = false
        val r = router
        if (Build.VERSION.SDK_INT >= 30 && r != null && allowed && r.systemController.selectedRoutes.isNotEmpty()) {
            val c = r.systemController
            val on = c.selectedRoutes.map { it.id }.toSet(); val more = c.selectableRoutes.map { it.id }.toSet(); val less = c.deselectableRoutes.map { it.id }.toSet()
            many = more.isNotEmpty() || on.size > 1
            val models = models()
            for (route in routes(r)) {
                val kind = kind(route); val name = name(route); val model = if (kind == "bluetooth") models[name] else null
                list.put(entry(route.id, model ?: name, kind, route.id in on, route.id in more || (on.size > 1 && route.id in less)).apply { if (model != null && model != name) put("nick", name) })
            }
        } else for (d in devices()) list.put(entry("audio:${d.id}", name(d), kind(d.type), d.id in now(), false))
        return JSONObject().put("list", list).put("many", many).put("ask", !allowed).put("panel", Build.VERSION.SDK_INT >= 34)
    }

    private fun entry(id: String, name: String, kind: String, on: Boolean, joins: Boolean) = JSONObject().put("id", id).put("name", name).put("kind", kind).put("on", on).put("joins", joins).put("level", JSONObject.NULL)

    @RequiresApi(30)
    private fun routes(r: MediaRouter2) = (r.systemController.selectedRoutes + r.routes.filter { it.isSystemRoute } + r.systemController.selectableRoutes).distinctBy { it.id }.sortedBy { it.name.toString().lowercase() }

    /** Turns one device on or off. Where this phone cannot combine them, turning one on moves the sound to it. */
    fun play(id: String, on: Boolean): String? {
        val r = router
        if (Build.VERSION.SDK_INT < 30 || r == null) return "Use this phone’s own sound panel to choose where music plays."
        if (id.startsWith("audio:")) return "Allow Nearby devices first."
        val c = r.systemController
        val route = routes(r).find { it.id == id } ?: return "That device is no longer connected."
        val playing = c.selectedRoutes.map { it.id }
        if (on) {
            if (id in playing) return null
            if (c.selectableRoutes.any { it.id == id }) c.selectRoute(route) else r.transferTo(route)
        } else {
            if (id !in playing) return null
            if (playing.size < 2) return "Turn on another device to move the music there."
            if (c.deselectableRoutes.any { it.id == id }) c.deselectRoute(route) else r.transferTo(c.selectedRoutes.first { it.id != id })
        }
        main.postDelayed(tell, 1500)      // Bluetooth takes a moment, and Android does not always say when it is done.
        return null
    }

    /** The phone's own list, which has whatever its maker adds, such as playing to two pairs of earbuds. */
    fun panel(): Boolean {
        if (Build.VERSION.SDK_INT >= 34 && router?.showSystemOutputSwitcher() == true) return true
        return runCatching { screen.startActivity(Intent(Settings.Panel.ACTION_VOLUME)) }.isSuccess
    }

    // Names

    private val media = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()

    private fun devices() = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).filter { kind(it.type) != "" }.distinctBy { kind(it.type) to it.productName.toString() }

    private fun now(): Set<Int> {
        val all = devices()
        if (Build.VERSION.SDK_INT >= 33) {
            val types = audio.getAudioDevicesForAttributes(media)
            val on = all.filter { d -> types.any { it.type == d.type && (it.address.isEmpty() || d.address.isEmpty() || it.address == d.address) } }
            if (on.isNotEmpty()) return on.map { it.id }.toSet()
        }
        return setOfNotNull((all.find { kind(it.type) == "bluetooth" } ?: all.find { kind(it.type) in setOf("wired", "usb") } ?: all.firstOrNull())?.id)
    }

    /** Android calls a Bluetooth device by the name its owner gave it. This finds the model behind that name. */
    private fun models(): Map<String, String> = runCatching {
        screen.getSystemService(BluetoothManager::class.java).adapter.bondedDevices.orEmpty()
            .mapNotNull { d -> d.name?.takeIf { it.isNotBlank() }?.let { (d.alias ?: it) to it } }.toMap()
    }.getOrDefault(emptyMap())

    private fun name(d: AudioDeviceInfo) = named(kind(d.type), d.productName?.toString().orEmpty())
    @RequiresApi(30) private fun name(r: MediaRoute2Info) = named(kind(r), r.name.toString())
    /** Android gives the phone's own speaker the name of the phone, and a plain headphone plug has no name at all. */
    private fun named(kind: String, name: String) = when {
        kind == "builtin" -> "Phone speaker"
        kind == "wired" && (name.isEmpty() || name == Build.MODEL) -> "Headphones"
        else -> name.ifEmpty { "Speaker" }
    }

    @RequiresApi(30)
    private fun kind(r: MediaRoute2Info): String {
        if (Build.VERSION.SDK_INT >= 34) when (r.type) {
            MediaRoute2Info.TYPE_BUILTIN_SPEAKER -> return "builtin"
            MediaRoute2Info.TYPE_WIRED_HEADSET, MediaRoute2Info.TYPE_WIRED_HEADPHONES -> return "wired"
            MediaRoute2Info.TYPE_BLUETOOTH_A2DP, MediaRoute2Info.TYPE_HEARING_AID, MediaRoute2Info.TYPE_BLE_HEADSET -> return "bluetooth"
            MediaRoute2Info.TYPE_USB_DEVICE, MediaRoute2Info.TYPE_USB_ACCESSORY, MediaRoute2Info.TYPE_USB_HEADSET, MediaRoute2Info.TYPE_DOCK -> return "usb"
            MediaRoute2Info.TYPE_HDMI, MediaRoute2Info.TYPE_HDMI_ARC, MediaRoute2Info.TYPE_HDMI_EARC -> return "screen"
            MediaRoute2Info.TYPE_UNKNOWN -> {}
            else -> return "other"
        }
        // Older phones do not say what a route is, so ask which kind of sound device carries its name.
        return audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).filter { kind(it.type) != "" }.let { all -> all.find { kind(it.type) != "builtin" && it.productName.toString() == r.name.toString() } }?.let { kind(it.type) }
            ?: if (r.id.contains("DEVICE_ROUTE", true) || r.name.toString() == Build.MODEL) "builtin" else "bluetooth"
    }

    private fun kind(type: Int) = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "builtin"
        AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_LINE_ANALOG, AudioDeviceInfo.TYPE_AUX_LINE -> "wired"
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_HEARING_AID, 26 /* BLE headset */, 27 /* BLE speaker */, 30 /* BLE broadcast */ -> "bluetooth"
        AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_ACCESSORY, AudioDeviceInfo.TYPE_DOCK -> "usb"
        AudioDeviceInfo.TYPE_HDMI, AudioDeviceInfo.TYPE_HDMI_ARC -> "screen"
        else -> ""      // The earpiece, phone calls and Android's own channels are not places to play music.
    }
}
