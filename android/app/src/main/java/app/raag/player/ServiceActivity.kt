package app.raag.player

import android.annotation.SuppressLint
import android.app.Activity
import android.content.MutableContextWrapper
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import androidx.webkit.WebViewCompat
import org.json.JSONObject

/** Spotify, Apple Music and Amazon Music, each on its own website with its own sign-in, plus one Import button. */
class ServiceActivity : Activity() {
    companion object {
        val SERVICES = mapOf("spotify" to ("Spotify" to "https://open.spotify.com/"), "apple" to ("Apple Music" to "https://music.apple.com/"), "amazon" to ("Amazon Music" to "https://music.amazon.com/"))
        /** The list just read, waiting for the main screen to pick it up. */
        var imported: JSONObject? = null

        /** A page whose music goes on after its screen was closed. Opening the same service again picks it up. */
        private var kept: Pair<String, ServicePage>? = null
        fun drop() { kept?.second?.let { if (it.parent == null) it.end() }; kept = null }

        /** These two are built for wide windows. Lay them out at tablet width so the whole page fits the screen. */
        private val WIDE = setOf("https://open.spotify.com") + listOf("com", "in", "co.uk", "de", "fr", "it", "es", "ca", "com.au", "co.jp", "com.br", "com.mx").map { "https://music.amazon.$it" }
        private const val FIT = "(()=>{const fit=()=>{const m=document.querySelector('meta[name=viewport]');if(m&&m.content!=='width=820')m.content='width=820'};const o=new MutationObserver(fit);o.observe(document,{childList:true,subtree:true});addEventListener('load',()=>{fit();o.disconnect()})})()"
    }

    private lateinit var web: ServicePage
    private var service = ""
    private lateinit var button: Button
    private val main = Handler(Looper.getMainLooper())

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val id = intent.getStringExtra("service") ?: return finish()
        val (name, address) = SERVICES[id] ?: return finish()
        val dp = resources.displayMetrics.density
        val dark = when (getSharedPreferences("raag", MODE_PRIVATE).getString("theme", "follow")) { "dark" -> true; "light" -> false; else -> resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES }
        val back = getColor(if (dark) R.color.dark_back else R.color.light_back)
        service = id
        val before = kept?.takeIf { it.first == id }?.second
        if (before == null) drop() else kept = null
        web = before?.also { it.enter(this) } ?: ServicePage(MutableContextWrapper(this), id, name).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mediaPlaybackRequiresUserGesture = false
            // The same thing Chrome's "Desktop site" switch does: these services hide their web player from phones.
            settings.userAgentString = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${Regex("Chrome/(\\d+)").find(WebSettings.getDefaultUserAgent(context))?.groupValues?.get(1) ?: "140"}.0.0.0 Safari/537.36"
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.setSupportZoom(true); settings.builtInZoomControls = true; settings.displayZoomControls = false
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = r.url.scheme != "https"
                override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
                    val page = v as? ServicePage
                    if (page != null) {
                        (page.parent as? android.view.ViewGroup)?.removeView(page)
                        page.end()
                        if (kept?.second === page) kept = null
                    }
                    if (!isFinishing && !isDestroyed) finish()
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                // Paid streams are protected. Allow the protected player and nothing else, such as the camera.
                override fun onPermissionRequest(r: PermissionRequest) =
                    if (PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID in r.resources) r.grant(arrayOf(PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID)) else r.deny()
            }
            WebViewCompat.addDocumentStartJavaScript(this, FIT, WIDE)
            listen(WIDE + "https://music.apple.com")
        }
        button = Button(this).apply { text = "Import this playlist"; isAllCaps = false; textSize = 15f; setTextColor(getColor(if (dark) R.color.dark_back else R.color.white)); background = pill(dark); setPadding((18 * dp).toInt(), 0, (18 * dp).toInt(), 0); setOnClickListener { read(id) } }
        val bar = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding((20 * dp).toInt(), (8 * dp).toInt(), (12 * dp).toInt(), (8 * dp).toInt())
            addView(TextView(context).apply { text = name; textSize = 20f; setTextColor(getColor(if (dark) R.color.dark_text else R.color.light_text)) }, LinearLayout.LayoutParams(0, -2, 1f))
            addView(button, LinearLayout.LayoutParams(-2, (42 * dp).toInt()))
        }
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(back); addView(bar, LinearLayout.LayoutParams(-1, -2)); addView(web, LinearLayout.LayoutParams(-1, 0, 1f)) }
        box.setOnApplyWindowInsetsListener { v, w ->
            if (Build.VERSION.SDK_INT >= 30) w.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime()).let { v.setPadding(it.left, it.top, it.right, it.bottom) }
            else @Suppress("DEPRECATION") v.setPadding(0, w.systemWindowInsetTop, 0, w.systemWindowInsetBottom)
            w
        }
        setContentView(box)
        if (Build.VERSION.SDK_INT >= 30 && !dark) WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS.or(WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS).let { window.insetsController?.setSystemBarsAppearance(it, it) }
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
        if (before == null) web.loadUrl(address)
    }

    private fun back() { if (web.canGoBack()) web.goBack() else finish() }
    @Deprecated("Used below Android 13") override fun onBackPressed() = back()
    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        if (::web.isInitialized) {
            (web.parent as? android.view.ViewGroup)?.removeView(web)
            web.leave(applicationContext)
            if (web.plays()) kept = service to web else { web.end(); if (kept?.second === web) kept = null }
        }
        super.onDestroy()
    }

    private fun read(id: String) {
        button.isEnabled = false
        web.evaluateJavascript(assets.open("inject/reader.js").bufferedReader().use { it.readText() }, null)
        poll(id, 0)
    }

    private fun poll(id: String, round: Int) {
        main.postDelayed({
            web.evaluateJavascript("JSON.stringify(window.__raagRead||null)") { raw ->
                val r = unquote(raw)?.takeIf { it != "null" }?.let { JSONObject(it) }
                when (r?.optString("status")) {
                    "reading" -> if (round < 500) { button.text = "Reading ${r.optInt("count")} songs"; poll(id, round + 1) } else stop("This page took too long to read.")
                    "done" -> if ((r.optJSONArray("rows")?.length() ?: 0) == 0) stop("No songs found on this page.") else { imported = r.put("service", id); finish() }
                    "error" -> stop(r.optString("error"))
                    else -> stop("That page closed before Raag finished reading it.")
                }
            }
        }, 300)
    }

    private fun stop(why: String) { button.isEnabled = true; button.text = "Import this playlist"; Toast.makeText(this, why, Toast.LENGTH_LONG).show() }
}
