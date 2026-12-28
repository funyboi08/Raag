package app.raag.player

import android.content.Context
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.Future

/** Covers and free songs that stay on this phone until they are cleared in Settings. Android may empty its cache folder, so they live outside it. */
class Kept private constructor(context: Context) {
    private val home = File(context.filesDir, "kept")
    private val covers = File(home, "covers")
    /** Songs that were not finished the last time are of no use. */
    private val songs = File(home, "songs").apply { mkdirs(); listFiles { f -> f.name.endsWith(".part") }?.forEach { it.delete() } }
    private val net = Executors.newFixedThreadPool(12)
    private val own = Executors.newFixedThreadPool(3)
    private val coming = ConcurrentHashMap<String, Future<ByteArray?>>()

    private fun hash(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).take(12).joinToString("") { "%02x".format(it) }

    /** Raag stops saving before the phone gets full. */
    private fun room() = home.usableSpace > 1_000_000_000L

    // Songs

    fun song(id: String): File? = File(songs, hash(id) + ".mp3").takeIf { it.isFile }

    /** Where a song is collected while it plays. Radio has no end, so it is never saved. */
    fun part(id: String): File? = if (id.startsWith("radio:") || !room()) null else File(songs, "${hash(id)}.${System.nanoTime()}.part")

    /** The song is complete. Only now does it get the name that Raag plays from. */
    fun finish(id: String, part: File): Boolean {
        val f = File(songs, hash(id) + ".mp3")
        if (f.isFile) { part.delete(); return true }
        return part.renameTo(f)
    }

    fun drop(id: String) { song(id)?.delete() }

    // Covers

    private val sized = Regex("=w\\d+-h\\d+-l90-rj$|/\\d+x\\d+bb\\.")
    /** One folder for each cover, with a file for each size of it. */
    private fun place(address: String) = File(File(covers, hash(address.replace(sized, ""))), hash(address))

    /** The saved cover, or else the one on the web, which is saved for the next time. */
    fun cover(address: String): ByteArray? {
        val file = place(address)
        if (file.isFile) runCatching { return file.readBytes() }
        return ask(address, file).get()
    }

    private fun ask(address: String, file: File): Future<ByteArray?> = coming.computeIfAbsent(address) {
        net.submit(Callable {
            try {
                val data = fetch(address)
                if (data != null) { if (room()) runCatching { save(file, data) }; data }
                // Without a connection, another size of the same cover is better than none.
                else file.parentFile?.listFiles { f -> !f.name.endsWith(".new") }?.maxByOrNull { it.length() }?.readBytes()
            } finally { coming.remove(address) }
        })
    }

    private fun save(file: File, data: ByteArray) {
        file.parentFile?.mkdirs()
        val fresh = File(file.path + ".new")
        fresh.writeBytes(data)
        if (!fresh.renameTo(file)) fresh.delete()
    }

    private fun fetch(address: String): ByteArray? = runCatching {
        if (!address.startsWith("https://")) return null
        val c = URL(address).openConnection() as HttpURLConnection
        c.connectTimeout = 8_000; c.readTimeout = 12_000
        val kind = c.contentType ?: ""
        if (c.responseCode != 200 || c.url.protocol != "https" || !kind.startsWith("image/") || kind.startsWith("image/svg")) { c.disconnect(); return null }
        c.inputStream.use { it.readBytes() }.takeIf { it.size < 8_000_000 }
    }.getOrNull()

    /** A picture that Raag made itself, from a file on this phone. */
    fun made(name: String, make: () -> ByteArray?): ByteArray? {
        val file = File(File(covers, "device"), hash(name))
        if (file.isFile) runCatching { return file.readBytes() }
        return make()?.also { if (room()) runCatching { save(file, it) } }
    }

    /** For a picture in the interface. One that still has to come must not hold up the ones after it, so the page gets a stream that waits. */
    private class Late(private val job: Future<ByteArray?>) : InputStream() {
        private val data by lazy { ByteArrayInputStream(runCatching { job.get() }.getOrNull() ?: throw IOException("No cover")) }
        override fun read() = data.read()
        override fun read(b: ByteArray, off: Int, len: Int) = data.read(b, off, len)
        override fun available() = data.available()
    }
    private fun answer(stream: InputStream) = WebResourceResponse("image/jpeg", null, stream).apply { responseHeaders = mapOf("Cache-Control" to "max-age=31536000, immutable") }
    fun picture(address: String): WebResourceResponse {
        val file = place(address)
        return answer(if (file.isFile) file.inputStream() else Late(ask(address, file)))
    }
    fun picture(make: () -> ByteArray?): WebResourceResponse = answer(Late(own.submit(Callable { make() })))

    // Settings, Storage

    private fun size(folder: File) = folder.walkBottomUp().filter { it.isFile }.sumOf { it.length() }
    fun songsSize() = size(songs)
    fun coversSize() = size(covers)
    fun clearSongs() { songs.listFiles { f -> f.name.endsWith(".mp3") }?.forEach { it.delete() } }
    fun clearCovers() { covers.deleteRecursively() }

    companion object {
        @Volatile private var one: Kept? = null
        fun of(c: Context) = one ?: synchronized(this) { one ?: Kept(c.applicationContext).also { one = it } }
    }
}
