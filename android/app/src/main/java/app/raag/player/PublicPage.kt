package app.raag.player

import java.net.HttpURLConnection
import java.net.URL

/** Fetches the public playlist pages that link import reads. Nothing else can be requested. */
object PublicPage {
    private val hosts = setOf("open.spotify.com", "music.apple.com")

    fun read(address: String): String {
        val url = URL(address)
        require(url.protocol == "https" && url.host in hosts) { "That link cannot be read." }
        val c = url.openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 15_000; c.readTimeout = 20_000
            c.setRequestProperty("Accept", "text/html")
            check(c.responseCode == 200) { "That playlist is private or no longer exists." }
            return c.inputStream.bufferedReader().use { it.readText() }
        } catch (e: java.io.IOException) {
            throw IllegalStateException("Could not reach ${url.host}. Check your connection.")
        } finally { c.disconnect() }
    }
}
