package app.raag.player

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.media.AudioManager
import android.media.audiofx.AudioEffect
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.window.OnBackInvokedDispatcher
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ProfileStore
import androidx.webkit.UserAgentMetadata
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.File
import java.util.concurrent.Executors

private const val APP = "https://appassets.androidplatform.net"
// YouTube Music's smallest page. Its home page keeps the player waiting while it draws covers that nobody sees.
private const val HOME = "https://music.youtube.com/moods_and_genres"
// The one page that YouTube Music itself keeps on the device. It opens without internet, and plays what was downloaded.
private const val START = "https://music.youtube.com/"
private const val YT_APP = "com.google.android.apps.youtube.music"
private const val SIGN_IN = "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F"

/** Holds the interface and the YouTube Music engine, and carries messages between them. */
class MainActivity : Activity() {
    /** Keeps a web view awake in the background while allowed, so timers and media resume without sleeping. */
    private class AwakeWebView(context: Context) : WebView(context) {
        var keepAwake = false
            set(value) {
                if (field == value) return
                field = value
                if (value) {
                    super.onWindowVisibilityChanged(View.VISIBLE)
                    onResume()
                    resumeTimers()
                } else if (windowVisibility != View.VISIBLE) {
                    super.onWindowVisibilityChanged(windowVisibility)
                }
            }
        override fun onWindowVisibilityChanged(visibility: Int) {
            super.onWindowVisibilityChanged(if (keepAwake) View.VISIBLE else visibility)
        }
    }

    private lateinit var root: FrameLayout
    private lateinit var ui: AwakeWebView
    private lateinit var engine: AwakeWebView
    private lateinit var engineBox: LinearLayout
    private lateinit var engineDone: Button
    private lateinit var device: DeviceMusic
    private lateinit var outputs: Outputs
    private lateinit var link: Link
    private var outputsAsk: String? = null
    private val main = Handler(Looper.getMainLooper())
    private val work = Executors.newFixedThreadPool(3)
    private var toUi: JavaScriptReplyProxy? = null
    private var engineReady = false
    /**
     * YouTube Music offers its own Download, for Premium, on its website for computers and not on the one for phones. So with
     * Premium the player page is that one, the same thing Chrome's "Desktop site" switch does. Anyone else keeps the page for phones.
     */
    private var wide = false
    private var changes = 0
    private var isPremium = false
    private val pending = ArrayDeque<Triple<String, String, String>>()
    private var chooser: ValueCallback<Array<Uri>>? = null
    private var scanFor: String? = null
    private var insets = 0 to 0
    private var typing = false      // The on-screen keyboard is open.
    private var engineStarted = false
    private var drawn = false
    private var onScreen = true
    private var cover: View? = null
    private val prefs by lazy { getSharedPreferences("raag", MODE_PRIVATE) }
    private var ownProcess = false
    private var mover: WebView? = null
    private var oldLibrary: String? = null
    private var libraryAsk: String? = null

    private val onKey: (String, Double) -> Unit = { name, at -> main.post { if (!isDestroyed) command(name, at) } }
    private val onServiceRunning: (Boolean) -> Unit = { main.post { if (!isDestroyed) updateAwake() } }

    // Pull out the headphones and the music stops, whatever is playing it.
    private val unplugged = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) = command("pause", 0.0)
    }

    private val downloaded = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val id = i.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1)
            getSystemService(DownloadManager::class.java).query(DownloadManager.Query().setFilterById(id)).use { q ->
                if (!q.moveToFirst()) return
                val ok = q.getInt(q.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)) == DownloadManager.STATUS_SUCCESSFUL
                event("download.done", JSONObject().put("ok", ok).put("title", q.getString(q.getColumnIndexOrThrow(DownloadManager.COLUMN_TITLE)) ?: ""))
            }
            // Android's media library needs a moment to read the new file's tags.
            main.postDelayed({ if (!isDestroyed && canRead()) work.execute { event("device.changed", device.scan()) } }, 1500)
        }
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        device = DeviceMusic(this) { name, data -> event(name, data) }
        outputs = Outputs(this, { event("outputs", outputs.state()) }, { event("say", it) })
        link = Link(applicationContext) { name, data -> event(name, data) }
        root = FrameLayout(this)
        fastScreen()
        wide = prefs.getBoolean("wide", false)
        makeEngine()
        makeInterface()
        paint(startDark())
        setContentView(root)
        // The splash screen stays until the interface has something to show, so there is never an empty page.
        // Newer phones keep it on top while the page draws underneath. Older ones can only put off the first picture.
        if (Build.VERSION.SDK_INT >= 31) splashScreen.setOnExitAnimationListener { if (drawn) uncover(it) else cover = it }
        else root.viewTreeObserver.addOnPreDrawListener(object : android.view.ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean { if (drawn) root.viewTreeObserver.removeOnPreDrawListener(this); return drawn }
        })
        main.postDelayed(::showInterface, 2500)
        root.setOnApplyWindowInsetsListener { _, w ->
            val bars = if (Build.VERSION.SDK_INT >= 30) w.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()) else null
            @Suppress("DEPRECATION") val top = bars?.top ?: w.systemWindowInsetTop
            @Suppress("DEPRECATION") val bottom = bars?.bottom ?: w.systemWindowInsetBottom
            val keyboard = if (Build.VERSION.SDK_INT >= 30) w.getInsets(WindowInsets.Type.ime()).bottom else 0
            val d = resources.displayMetrics.density
            insets = (top / d).toInt() to (if (keyboard > 0) 0 else (bottom / d).toInt())
            typing = if (Build.VERSION.SDK_INT >= 30) keyboard > 0 else android.graphics.Rect().let { root.getWindowVisibleDisplayFrame(it); root.rootView.height - it.bottom > 150 * d }
            root.setPadding(0, 0, 0, keyboard)
            engineBox.setPadding(0, top, 0, bottom)
            sendInsets()
            WindowInsets.CONSUMED.takeIf { Build.VERSION.SDK_INT >= 30 } ?: w
        }
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
        PlaybackService.onCommand = onKey
        PlaybackService.onRunningChange = onServiceRunning
        SavingService.onRunningChange = onServiceRunning
        updateAwake()
        val noisy = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        val done = IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE)
        if (Build.VERSION.SDK_INT >= 33) { registerReceiver(unplugged, noisy, RECEIVER_NOT_EXPORTED); registerReceiver(downloaded, done, RECEIVER_EXPORTED) }
        else { registerReceiver(unplugged, noisy); registerReceiver(downloaded, done) }
        ui.loadUrl("$APP/assets/index.html")
        // With a process of its own the player page cannot hold the interface up, so it loads at the same time.
        if (ownProcess) startEngine()
        main.postDelayed(::startEngine, 4000)      // In case the interface never reports its first picture.
    }

    /** YouTube Music is a heavy page. Let Raag draw itself first, so the app is on screen at once. */
    private fun showInterface() {
        if (drawn || isDestroyed) return
        drawn = true
        root.invalidate()
        if (Build.VERSION.SDK_INT >= 31) (cover as? android.window.SplashScreenView)?.let(::uncover)
        main.postDelayed(::startEngine, 150)
    }

    @androidx.annotation.RequiresApi(31)
    private fun uncover(splash: android.window.SplashScreenView) {
        cover = null
        splash.animate().alpha(0f).setDuration(180).withEndAction { splash.remove(); if (!isDestroyed) paint(startDark()) }
    }

    private fun startEngine() {
        if (engineStarted || isDestroyed) return
        engineStarted = true
        openSite()
    }

    /** Phones often hold apps to a middling refresh rate. Ask for the fastest one this screen has at its present size. */
    private fun fastScreen() {
        @Suppress("DEPRECATION") val screen = (if (Build.VERSION.SDK_INT >= 30) display else windowManager.defaultDisplay) ?: return
        val now = screen.mode
        val best = screen.supportedModes.filter { it.physicalWidth == now.physicalWidth && it.physicalHeight == now.physicalHeight && it.refreshRate < 121f }.maxByOrNull { it.refreshRate } ?: return
        window.attributes = window.attributes.apply { preferredDisplayModeId = best.modeId; preferredRefreshRate = best.refreshRate }
    }

    // Light and dark

    private fun deviceDark(c: Configuration = resources.configuration) = c.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    private fun startDark() = when (prefs.getString("theme", "follow")) { "dark" -> true; "light" -> false; else -> deviceDark() }

    /** Colours what the interface does not draw itself: the window, the status bar's icons and the YouTube Music page's frame. */
    private fun paint(dark: Boolean) {
        val back = getColor(if (dark) R.color.dark_back else R.color.light_back)
        window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(back))
        for (v in listOf(root, ui, engineBox)) v.setBackgroundColor(back)
        engineDone.background = pill(dark); engineDone.setTextColor(getColor(if (dark) R.color.dark_back else R.color.white))
        val light = if (dark) 0 else WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        if (Build.VERSION.SDK_INT >= 30) root.post { window.insetsController?.setSystemBarsAppearance(light, WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS) }
        else @Suppress("DEPRECATION") { root.systemUiVisibility = if (dark) 0 else View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR }
    }

    override fun onConfigurationChanged(c: Configuration) { super.onConfigurationChanged(c); event("system.dark", deviceDark(c)) }

    override fun onPause() { super.onPause(); SavingService.leave(this) }
    override fun onResume() {
        super.onResume()
        SavingService.back()
        ServiceActivity.imported?.let { ServiceActivity.imported = null; event("service.import", it) }
    }

    override fun onStart() { super.onStart(); if (parked) unpark(); onScreen = true; event("screen", true); link.screen(true) }
    override fun onStop() { super.onStop(); onScreen = false; event("screen", false); settle(); link.screen(false) }

    /** Off the screen YouTube Music may stop a song without Premium. Then the buttons must not claim that it plays. */
    private fun settle() {
        if (isPremium) return
        // A song that still loads after the second look will not come either.
        for ((wait, late) in listOf(3000L to false, 8000L to true)) main.postDelayed({ if (!onScreen && !isDestroyed && !isPremium) engine.evaluateJavascript("window.__raag && window.__raag.settle($late)", null) }, wait)
    }

    /** Keeps Raag's own page awake while something plays or is being saved, and YouTube's page only with Premium. */
    private fun updateAwake() {
        val active = PlaybackService.isRunning || SavingService.isRunning
        if (::ui.isInitialized) ui.keepAwake = active
        if (::engine.isInitialized) engine.keepAwake = active && isPremium
    }

    /** With nothing playing in the background, YouTube Music's heavy page gives its memory back. Android then has less reason to close Raag. */
    private var parked = false
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level < TRIM_MEMORY_BACKGROUND || onScreen || PlaybackService.isRunning || SavingService.isRunning || parked || !::engine.isInitialized || !engineReady || engineOnTop()) return
        parked = true; engineReady = false
        engine.loadUrl("about:blank")
        event("ytm.crashed", true)      // The interface then loads the song again when someone presses play.
    }
    private fun unpark() { parked = false; openSite() }
    private fun openSite() = engine.loadUrl(if (getSystemService(ConnectivityManager::class.java).activeNetwork == null) START else HOME)

    override fun onDestroy() {
        unregisterReceiver(unplugged); unregisterReceiver(downloaded)
        // Android can open a new copy of this screen before it closes the old one. Leave the new one's controls alone.
        if (PlaybackService.onCommand === onKey) { PlaybackService.onCommand = null; PlaybackService.onRunningChange = null; PlaybackService.close(); ServiceActivity.drop(); stopService(Intent(this, PlaybackService::class.java)) }
        if (SavingService.onRunningChange === onServiceRunning) { SavingService.onRunningChange = null; SavingService.update(0, "", 0, ""); stopService(Intent(this, SavingService::class.java)) }
        device.release(); device.stopAll(); outputs.close(); link.stop()
        // A page can still have a message on its way here, so the listeners also check isDestroyed.
        main.removeCallbacksAndMessages(null)
        root.removeAllViews()
        ui.destroy(); engine.destroy(); mover?.destroy(); work.shutdown()
        super.onDestroy()
    }

    @Deprecated("Used below Android 13") override fun onBackPressed() = back()

    private fun back() {
        if (engineOnTop()) { if (engine.canGoBack()) engine.goBack() else hideEngine(); return }
        ui.evaluateJavascript("window.__raagBack ? window.__raagBack() : false") { if (it != "true") moveTaskToBack(true) }
    }

    // Views

    private val fill get() = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)

    @SuppressLint("SetJavaScriptEnabled")
    private fun webView() = AwakeWebView(this).apply {
        overScrollMode = View.OVER_SCROLL_NEVER
        isVerticalScrollBarEnabled = false
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.allowFileAccess = false
        settings.allowContentAccess = false
    }

    private fun dress(v: WebView) {
        val chrome = Regex("Chrome/(\\d+)").find(WebSettings.getDefaultUserAgent(this))?.groupValues?.get(1) ?: "140"
        v.settings.userAgentString = if (wide) "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$chrome.0.0.0 Safari/537.36" else null
        if (wide && WebViewFeature.isFeatureSupported(WebViewFeature.USER_AGENT_METADATA)) WebSettingsCompat.setUserAgentMetadata(v.settings, UserAgentMetadata.Builder().setMobile(false).setPlatform("Linux").build())
    }

    private fun changeSite(to: Boolean) { wide = to; prefs.edit().putBoolean("wide", to).apply(); dress(engine) }

    private fun buildEngineView(): AwakeWebView {
        val v = webView()
        dress(v)
        CookieManager.getInstance().setAcceptThirdPartyCookies(v, true)
        // Only YouTube Music's own page can reach this listener.
        WebViewCompat.addWebMessageListener(v, "raagEngine", setOf("https://music.youtube.com")) { _, message, _, isMain, _ ->
            val text = message.data ?: return@addWebMessageListener
            if (!isMain || isDestroyed || v !== engine) return@addWebMessageListener
            if (text.startsWith("{\"type\":\"ready\"")) {
                val about = runCatching { JSONObject(text) }.getOrDefault(JSONObject()); val premium = about.optBoolean("premium")
                // Without internet the page cannot know, so it stays as it is.
                if (premium != wide && !about.optBoolean("away") && changes < 2) { changes++; changeSite(premium); openSite(); return@addWebMessageListener }
                if (premium == wide) changes = 0
                engineReady = true
                runCatching { isPremium = JSONObject(text).optBoolean("premium", false) }
                updateAwake()
                while (pending.isNotEmpty()) pending.removeFirst().let { dispatch(it.first, it.second, it.third) }
            } else if (text.contains("\"premium\":")) {
                runCatching {
                    val m = JSONObject(text)
                    if (m.optString("type") == "reply" && m.optBoolean("ok")) {
                        val r = m.optJSONObject("result")
                        if (r != null && r.has("premium")) {
                            isPremium = r.optBoolean("premium", false); updateAwake()
                            // The page can find out late that this account has Premium. Only the website for computers then offers Download.
                            if (isPremium && !wide && changes < 2 && !PlaybackService.isRunning) { changes++; changeSite(true); openSite() }
                        }
                    }
                }
            }
            deliver("{\"type\":\"engine\",\"data\":$text}")
        }
        WebViewCompat.addDocumentStartJavaScript(v, asset("inject/engine.js"), setOf("https://music.youtube.com"))
        v.webChromeClient = WebChromeClient()
        v.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, r: WebResourceRequest) = r.url.scheme != "https"   // No jumping out to other apps.
            override fun onPageStarted(view: WebView, url: String, icon: android.graphics.Bitmap?) { if (view === engine) engineReady = false }
            override fun onReceivedError(view: WebView, r: WebResourceRequest, e: WebResourceError) {
                if (!r.isForMainFrame || view !== engine) return
                // Wi-Fi without internet looks like a connection until a page fails.
                if (r.url.toString() == HOME) { main.post { if (!isDestroyed && view === engine) engine.loadUrl(START) }; return }
                while (pending.isNotEmpty()) fail(pending.removeFirst().first, "Could not reach YouTube Music. Check your connection.")
                main.postDelayed({ if (!engineReady && !isDestroyed) openSite() }, 8000)
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (isDestroyed || view !== engine) return true
                engineReady = false
                isPremium = false
                updateAwake()
                while (pending.isNotEmpty()) fail(pending.removeFirst().first, "YouTube Music restarted. Press play to continue.")
                val wasTop = engineOnTop()
                engineBox.removeView(engine)
                runCatching { engine.destroy() }
                engine = buildEngineView()
                engineBox.addView(engine, LinearLayout.LayoutParams(-1, 0, 1f))
                if (!wasTop) coverEngine(true)
                updateAwake()
                openSite()
                event("ytm.crashed", true)
                return true
            }
        }
        return v
    }

    private fun makeEngine() {
        engine = buildEngineView()
        engineDone = Button(this).apply { text = "Done"; isAllCaps = false; textSize = 16f; setPadding(48, 0, 48, 0); setOnClickListener { hideEngine() } }
        val bar = FrameLayout(this).apply { addView(engineDone, FrameLayout.LayoutParams(-2, (40 * resources.displayMetrics.density).toInt(), Gravity.END or Gravity.CENTER_VERTICAL)); setPadding(24, 16, 24, 16) }
        engineBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(bar, LinearLayout.LayoutParams(-1, -2))
            addView(engine, LinearLayout.LayoutParams(-1, 0, 1f))
        }
        root.addView(engineBox, fill)
        coverEngine(true)
    }

    private fun buildUiView(initial: Boolean): AwakeWebView {
        val v = webView()
        // Android draws every web view of an app in one process, so the interface would have to wait for YouTube Music's
        // page, which is busy for up to half a second at a time. A profile of its own gives it a process of its own.
        ownProcess = WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
        if (ownProcess) { ProfileStore.getInstance().getOrCreateProfile("interface"); WebViewCompat.setProfile(v, "interface"); if (initial) moveLibrary() }
        WebViewCompat.addDocumentStartJavaScript(v, "window.raagDark=${deviceDark()}", setOf(APP))
        v.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, r: WebResourceRequest): WebResourceResponse? = loader.shouldInterceptRequest(r.url)?.apply {
                responseHeaders = (responseHeaders ?: emptyMap()) + mapOf("Content-Security-Policy" to "default-src 'self'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; connect-src 'self' https://api.audius.co https://archive.org")
            }
            override fun shouldOverrideUrlLoading(view: WebView, r: WebResourceRequest) = !r.url.toString().startsWith("$APP/")
            override fun onPageFinished(view: WebView, url: String) { sendInsets(); if (!onScreen) event("screen", false) }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (isDestroyed || view !== ui) return true
                val wasEngineOnTop = engineOnTop()
                toUi = null
                root.removeView(ui)
                runCatching { ui.destroy() }
                device.pause()
                if (engineReady) engine.evaluateJavascript("window.__raag && window.__raag.dispatch('crash','pause','{}')", null)
                PlaybackService.setPaused(this@MainActivity)
                ui = buildUiView(false)
                ui.setBackgroundColor(getColor(if (startDark()) R.color.dark_back else R.color.light_back))
                root.addView(ui, fill)
                if (wasEngineOnTop) engineBox.bringToFront()
                updateAwake()
                ui.loadUrl("$APP/assets/index.html")
                return true
            }
        }
        v.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                chooser?.onReceiveValue(null); chooser = cb
                startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 1)
                return true
            }
        }
        WebViewCompat.addWebMessageListener(v, "raagNative", setOf(APP)) { _, message, _, isMain, reply ->
            if (!isMain || isDestroyed || v !== ui) return@addWebMessageListener
            toUi = reply
            val m = JSONObject(message.data ?: return@addWebMessageListener)
            handle(m.getString("id"), m.getString("method"), m.optJSONObject("params") ?: JSONObject())
        }
        return v
    }

    private fun makeInterface() {
        ui = buildUiView(true)
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        root.addView(ui, fill)
    }

    private val kept by lazy { Kept.of(this) }
    private val loader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/device-art/") { address -> kept.picture { device.art(address) } }
            // The rest of the address is the cover's own, on the web.
            .addPathHandler("/cover/") { address -> kept.picture(address) }
            .build()
    }

    /**
     * Raag 1.0 kept the library in the profile it shared with YouTube Music. Read it there once and hand it to the
     * interface, which saves it in its own profile. The old copy is left where it was.
     */
    private fun moveLibrary() {
        if (prefs.getBoolean("moved", false)) return
        mover = webView().apply {
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest) = loader.shouldInterceptRequest(r.url)
            }
            WebViewCompat.addWebMessageListener(this, "raagMove", setOf(APP)) { _, message, _, _, _ -> main.post { if (!isDestroyed) moved(message.data ?: "{}") } }
            loadUrl("$APP/assets/move.html")
        }
        main.postDelayed({ if (mover != null && !isDestroyed) moved("") }, 6000)
    }

    private fun moved(library: String) {
        val old = mover ?: return
        mover = null
        oldLibrary = library
        libraryAsk?.let { libraryAsk = null; reply(it, library) }
        main.post { old.destroy() }
    }

    private fun sendInsets() = ui.evaluateJavascript("(r=>{r?.style.setProperty('--inset-top','${insets.first}px');r?.style.setProperty('--inset-bottom','${insets.second}px');r?.toggleAttribute('data-typing',$typing)})(document.documentElement)", null)

    /** The page stays open and playing, but the phone need not draw what the interface covers completely. */
    private fun coverEngine(covered: Boolean) { engineBox.clipBounds = if (covered) android.graphics.Rect(0, 0, 1, 1) else null }

    private fun engineOnTop() = root.getChildAt(root.childCount - 1) === engineBox

    private fun showEngine(signIn: Boolean) {
        coverEngine(false)
        engineBox.bringToFront()
        // Google's own sign-in page. Raag never sees what is typed there.
        if (signIn) { engineReady = false; changes = 0; changeSite(false); engine.loadUrl(SIGN_IN) }
    }

    private fun hideEngine() {
        getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(root.windowToken, 0)
        ui.bringToFront()
        coverEngine(true)
        if (Uri.parse(engine.url ?: "").host != "music.youtube.com") { engineReady = false; openSite() }
    }

    // Messages

    /**
     * Android puts a page to sleep about a minute after it leaves the screen. Messages then wait until it is back, but a
     * direct call still runs. Without this, no button and no next song would work in the background.
     */
    private fun deliver(json: String) {
        main.post {
            if (isDestroyed) return@post
            if (onScreen) toUi?.postMessage(json) else ui.evaluateJavascript("window.__raagEmit && window.__raagEmit(${JSONObject.quote(json)})", null)
        }
    }
    private fun reply(id: String, result: Any? = null) = deliver(JSONObject().put("type", "reply").put("id", id).put("ok", true).put("result", result ?: JSONObject.NULL).toString())
    private fun fail(id: String, why: String) = deliver(JSONObject().put("type", "reply").put("id", id).put("ok", false).put("error", why).toString())
    private fun event(name: String, data: Any) = deliver(JSONObject().put("type", "event").put("name", name).put("data", data).toString())
    private fun command(name: String, at: Double) = event("command", JSONObject().put("name", name).put("at", at))

    private fun dispatch(id: String, method: String, params: String) =
        engine.evaluateJavascript("window.__raag ? (window.__raag.dispatch(${JSONObject.quote(id)},${JSONObject.quote(method)},${JSONObject.quote(params)}),1) : 0") {
            if (it != "1") fail(id, "YouTube Music is not open. Check your connection and try again.")
            else if (!onScreen && !isPremium && (method == "load" || method == "play")) settle()
        }

    private fun handle(id: String, method: String, p: JSONObject) {
        when (method) {
            "ytm" -> {
                val name = p.getString("method"); val params = (p.optJSONObject("params") ?: JSONObject()).toString()
                if (parked) unpark()
                if (engineReady) dispatch(id, name, params) else if (pending.size < 60) pending.add(Triple(id, name, params))
            }
            "ytm.show" -> { showEngine(p.optBoolean("signIn")); reply(id) }
            "ytm.hide" -> { if (engineOnTop()) hideEngine(); reply(id) }
            "ytm.reload" -> { engineReady = false; isPremium = false; updateAwake(); openSite(); reply(id) }
            "ytm.signOut" -> {
                engineReady = false
                isPremium = false
                updateAwake()
                // Clears Google and YouTube only, so other services stay signed in.
                val jar = CookieManager.getInstance()
                for (site in listOf("https://music.youtube.com", "https://www.youtube.com", "https://accounts.google.com", "https://www.google.com")) {
                    val host = Uri.parse(site).host!!; val base = host.substringAfter('.')
                    jar.getCookie(site)?.split(";")?.map { it.substringBefore("=").trim() }?.forEach { n ->
                        for (scope in listOf("", "; Domain=.$base", "; Domain=.$host")) jar.setCookie(site, "$n=; Max-Age=0; Path=/; Secure$scope")
                    }
                }
                WebStorage.getInstance().deleteOrigin("https://music.youtube.com")
                changes = 0; changeSite(false)
                jar.flush(); openSite(); reply(id)
            }
            "service.open" -> {
                val s = p.optString("service")
                if (s in ServiceActivity.SERVICES) { startActivity(Intent(this, ServiceActivity::class.java).putExtra("service", s)); reply(id) } else fail(id, "Unknown service")
            }
            "page.read" -> work.execute { runCatching { PublicPage.read(p.optString("url")) }.fold({ reply(id, it) }, { fail(id, it.message ?: "That page could not be read.") }) }
            "device.list" -> work.execute { reply(id, if (canRead()) device.scan() else JSONArray()) }
            "device.scan" -> if (canRead()) work.execute { reply(id, device.scan()) } else { scanFor = id; requestPermissions(arrayOf(permission), 2) }
            "device.load" -> { if (device.load(p.optString("id"), p.optDouble("at", 0.0), p.optString("url"))) reply(id) else fail(id, "That file has moved or was deleted.") }
            "device.play" -> { device.play(); reply(id) }
            "device.pause" -> { device.pause(); reply(id) }
            "device.seek" -> { device.seek(p.optDouble("at", 0.0)); reply(id) }
            "device.volume" -> { device.volume(p.optDouble("value", 1.0)); reply(id) }
            "device.prepare" -> { device.prepare(p.optString("id"), p.optString("url")); reply(id) }
            "device.beat" -> { device.beat(p.optLong("ms", 500)); reply(id) }
            "song.keep" -> if (device.keep(p.optString("id"), p.optBoolean("extra"))) reply(id) else fail(id, "full")
            "song.fetch" -> device.fetch(p.optString("id"), p.optString("url")).let { if (it == null) reply(id) else fail(id, it) }
            "song.stop" -> { device.stopFetching(p.optString("id")); reply(id) }
            "saving" -> { SavingService.update(p.optInt("left"), p.optString("title"), p.optInt("part"), p.optString("wait")); reply(id) }
            "song.drop" -> work.execute { kept.drop(p.optString("id")); reply(id) }
            "songs.have" -> work.execute { val ids = p.optJSONArray("ids") ?: JSONArray(); reply(id, JSONArray((0 until ids.length()).map { ids.getString(it) }.filter { kept.song(it) != null })) }
            "library.old" -> when {
                !ownProcess || prefs.getBoolean("moved", false) -> reply(id, "")
                oldLibrary != null -> reply(id, oldLibrary)
                else -> libraryAsk = id
            }
            "library.moved" -> { prefs.edit().putBoolean("moved", true).apply(); reply(id) }
            "theme" -> {
                val dark = p.optBoolean("dark", true)
                prefs.edit().putString("theme", if (p.optBoolean("follow")) "follow" else if (dark) "dark" else "light").apply()
                // The next launch opens in the look chosen here, even when the phone uses the other one.
                if (Build.VERSION.SDK_INT >= 31) splashScreen.setSplashScreenTheme(if (p.optBoolean("follow")) 0 else if (dark) R.style.SplashDark else R.style.SplashLight)
                paint(dark); reply(id)
            }
            "drawn" -> { reply(id); ui.postVisualStateCallback(0, object : WebView.VisualStateCallback() { override fun onComplete(r: Long) = showInterface() }) }
            "about" -> reply(id, JSONObject().put("version", BuildConfig.VERSION_NAME).put("equaliser", equaliser().resolveActivity(packageManager) != null).put("ytmApp", packageManager.getLaunchIntentForPackage(YT_APP) != null))
            "equaliser" -> { @Suppress("DEPRECATION") runCatching { startActivityForResult(equaliser(), 3) }.fold({ reply(id) }, { fail(id, "This phone has no equaliser that other apps can open.") }) }
            "ytm.app" -> runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://music.youtube.com/" + when { p.has("videoId") -> "watch?v=" + Uri.encode(p.getString("videoId")); p.has("list") -> "playlist?list=" + Uri.encode(p.getString("list")); else -> "browse/" + Uri.encode(p.optString("browse")) })).setPackage(YT_APP)) }
                .fold({ reply(id) }, { fail(id, "The YouTube Music app is not on this phone.") })
            "download" -> runCatching { download(p.optString("url"), p.optBoolean("wifiOnly", true)) }.fold({ reply(id, JSONObject().put("waiting", true)) }, { fail(id, it.message ?: "That link cannot be downloaded.") })
            "cache.size" -> work.execute { reply(id, JSONObject().put("songs", kept.songsSize()).put("pages", kept.coversSize() + caches().sumOf { d -> d.walkBottomUp().filter { it.isFile }.sumOf { it.length() } })) }
            "cache.clear" -> if (p.optString("what") == "songs") work.execute { kept.clearSongs(); reply(id) }
            else { work.execute { kept.clearCovers() }; ui.clearCache(true); engine.clearCache(true); main.postDelayed({ reply(id) }, 400) }
            "outputs" -> reply(id, outputs.state())
            "outputs.play" -> outputs.play(p.optString("id"), p.optBoolean("on")).let { if (it == null) reply(id, outputs.state()) else fail(id, it) }
            "outputs.allow" -> if (outputs.allowed) reply(id, outputs.state()) else { outputsAsk = id; requestPermissions(outputs.permissions, 4) }
            "outputs.panel" -> if (outputs.panel()) reply(id) else fail(id, "This phone has no sound panel that other apps can open.")
            "link.start" -> { link.start(p.optString("account")); reply(id) }
            "link.stop" -> { link.stop(); reply(id) }
            "link.connect" -> { link.connect(p.optString("id")); reply(id) }
            "link.cancel" -> { link.cancel(p.optString("id")); reply(id) }
            "link.answer" -> { link.answer(p.optString("id"), p.optBoolean("yes")); reply(id) }
            "link.forget" -> { link.forget(p.optString("id")); reply(id) }
            "link.send" -> { link.send(p.optString("id"), p.opt("data")); reply(id) }
            "check.link" -> { link.add(p); reply(id, link.me) }
            "nowPlaying" -> { PlaybackService.update(this, p, device); reply(id) }
            else -> fail(id, "Unknown request")
        }
    }

    private fun equaliser() = Intent(AudioEffect.ACTION_DISPLAY_AUDIO_EFFECT_CONTROL_PANEL).putExtra(AudioEffect.EXTRA_PACKAGE_NAME, packageName).putExtra(AudioEffect.EXTRA_CONTENT_TYPE, AudioEffect.CONTENT_TYPE_MUSIC).putExtra(AudioEffect.EXTRA_AUDIO_SESSION, 0)

    /** Only what clearing removes: the web views' own caches, never cookies or the library. */
    private fun caches(): List<File> = listOf(cacheDir) + (File(dataDir, "app_webview").listFiles().orEmpty().toList().flatMap { listOf(File(it, "HTTP Cache"), File(it, "Cache"), File(it, "Code Cache")) }).filter { it.isDirectory }

    /** Android's own downloader saves the file to Music/Raag, where every player on the phone can find it. */
    private fun download(address: String, wifiOnly: Boolean) {
        val url = Uri.parse(address)
        require(url.scheme == "https" || BuildConfig.DEBUG) { "The link has to start with https." }
        val name = URLUtil.guessFileName(address, null, null).replace(Regex("[\\\\/:*?\"<>|]"), " ").trim()
        require(name.substringAfterLast('.').lowercase() in setOf("mp3", "m4a", "aac", "flac", "wav", "ogg", "opus")) { "That link does not end in an audio file, such as .mp3 or .flac." }
        getSystemService(DownloadManager::class.java).enqueue(DownloadManager.Request(url).setTitle(name).setAllowedOverMetered(!wifiOnly)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED).setDestinationInExternalPublicDir(Environment.DIRECTORY_MUSIC, "Raag/$name"))
    }

    private val permission = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE
    private fun canRead() = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    override fun onRequestPermissionsResult(code: Int, names: Array<String>, results: IntArray) {
        if (code == 4) {
            val id = outputsAsk ?: return
            outputsAsk = null
            if (!outputs.allowed) return fail(id, "Raag needs the Nearby devices permission to list your Bluetooth devices. Allow it in Settings, Apps, Raag.")
            main.postDelayed({ if (!isDestroyed) reply(id, outputs.state()) }, 700)      // Android needs a moment before it names the rest.
            return
        }
        val id = scanFor ?: return
        scanFor = null
        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) work.execute { reply(id, device.scan()) }
        else fail(id, "Raag needs permission to read music. Allow it in Settings, Apps, Raag.")
    }

    @Deprecated("Plain activities still receive results here") override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        if (code == 1) { chooser?.onReceiveValue(data?.data?.let { arrayOf(it) }); chooser = null }
    }

    private fun asset(path: String) = assets.open(path).bufferedReader().use { it.readText() }
}

fun Context.pill(dark: Boolean) = android.graphics.drawable.GradientDrawable().apply { setColor(getColor(if (dark) R.color.dark_accent else R.color.light_accent)); cornerRadius = 100f * resources.displayMetrics.density }

/** evaluateJavascript hands strings back JSON-quoted. */
fun unquote(s: String?): String? = s?.let { JSONTokener(it).nextValue() as? String }
