package app.raag.player

import android.content.Context
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.Future

/** Covers and free songs that stay on this phone until they are cleared in Settings. Android may empty its cache folder, so they live outside it. Rust looks after them, in rust/src/kept.rs. */
class Kept private constructor(context: Context) {
    init { Core.start(File(context.filesDir, "kept").path) }
    private val net = Executors.newFixedThreadPool(12)
    private val own = Executors.newFixedThreadPool(3)

    fun song(id: String): File? = Core.song(id)?.let(::File)
    fun drop(id: String) = Core.dropSong(id)
    /** Something is wrong with what is here of a song that is not complete. */
    fun forget(id: String) = Core.forget(id)

    /** The saved cover, or else the one on the web, which is saved for the next time. */
    fun cover(address: String): ByteArray? = Core.cover(address)
    /** A picture that Raag made itself, from a file on this phone. */
    fun made(name: String, make: () -> ByteArray?): ByteArray? = Core.made(name) ?: make()?.also { Core.keepMade(name, it) }

    /** For a picture in the interface. One that still has to come must not hold up the ones after it, so the page gets a stream that waits. */
    private class Late(private val job: Future<ByteArray?>) : InputStream() {
        private val data by lazy { ByteArrayInputStream(runCatching { job.get() }.getOrNull() ?: throw IOException("No cover")) }
        override fun read() = data.read()
        override fun read(b: ByteArray, off: Int, len: Int) = data.read(b, off, len)
        override fun available() = data.available()
    }
    private fun answer(stream: InputStream) = WebResourceResponse("image/jpeg", null, stream).apply { responseHeaders = mapOf("Cache-Control" to "max-age=31536000, immutable") }
    fun picture(address: String): WebResourceResponse = answer(Core.coverFile(address)?.let { runCatching { File(it).inputStream() }.getOrNull() } ?: Late(net.submit(Callable { Core.cover(address) })))
    fun picture(make: () -> ByteArray?): WebResourceResponse = answer(Late(own.submit(Callable { make() })))

    // Settings, Storage
    fun songsSize() = Core.songsSize()
    fun coversSize() = Core.coversSize()
    fun clearSongs() = Core.clearSongs()
    fun clearCovers() = Core.clearCovers()

    companion object {
        @Volatile private var one: Kept? = null
        fun of(c: Context) = one ?: synchronized(this) { one ?: Kept(c.applicationContext).also { one = it } }
    }
}
