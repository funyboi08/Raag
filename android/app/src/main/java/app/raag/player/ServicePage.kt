package app.raag.player

import android.annotation.SuppressLint
import android.content.Context
import android.content.MutableContextWrapper
import android.webkit.WebView
import androidx.webkit.WebViewCompat
import org.json.JSONObject

/** One service's web player. What it plays shows on the lock screen and in the control panel, and earbuds work on it. */
@SuppressLint("ViewConstructor")
class ServicePage(private val holder: MutableContextWrapper, private val id: String, private val name: String) : WebView(holder) {
    private var ended = false
    private val control: (String, Double) -> Unit = { what, at ->
        if (!ended) evaluateJavascript("window.__raagMedia && window.__raagMedia(${JSONObject.quote(what)},$at)", null)
    }

    fun listen(pages: Set<String>) {
        WebViewCompat.addWebMessageListener(this, "raagMedia", pages) { _, message, _, isMain, _ ->
            if (!isMain || ended) return@addWebMessageListener
            val p = runCatching { JSONObject(message.data ?: "") }.getOrNull() ?: return@addWebMessageListener
            if (p.optString("title").isEmpty()) p.put("title", name)
            PlaybackService.page(holder, p.put("service", id), control)
        }
        WebViewCompat.addDocumentStartJavaScript(this, holder.assets.open("inject/media.js").bufferedReader().use { it.readText() }, pages)
    }

    /** The page outlives the screen it was opened on, so it must not hold on to it. */
    fun enter(c: Context) { holder.baseContext = c }
    fun leave(app: Context) { holder.baseContext = app }
    fun plays() = PlaybackService.playsPage(control)
    fun end() { if (ended) return; ended = true; PlaybackService.left(holder, control); destroy() }
}
