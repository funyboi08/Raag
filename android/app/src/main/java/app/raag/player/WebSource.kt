package app.raag.player

import android.media.MediaDataSource
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Reads a long recording from the Internet Archive, whose server is slow for each connection on its own.
 * It fetches a few pieces at once and keeps ahead of the music. It also does not say how long the file is, because
 * Android would then fetch the end of it before it plays the start.
 */
class WebSource(private val address: String, private val onWait: (Boolean) -> Unit) : MediaDataSource() {
    private val lock = Object()
    private val pieces = HashMap<Int, ByteArray>()
    private val coming = HashSet<Int>()
    private val work = Executors.newFixedThreadPool(LINES)
    @Volatile private var closed = false
    @Volatile private var place = address      // Where the Archive sent us, so it is asked only once.
    private var length = Long.MAX_VALUE
    private var now = 0
    private var broken: IOException? = null

    override fun getSize() = -1L

    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (size == 0) return 0
        var done = 0
        synchronized(lock) {
            while (done < size) {
                val at = position + done
                if (at >= length) break
                val piece = piece((at / PIECE).toInt()) ?: break
                val from = (at % PIECE).toInt(); val n = minOf(size - done, piece.size - from)
                if (n <= 0) break
                piece.copyInto(buffer, offset + done, from, from + n)
                done += n
            }
        }
        return if (done == 0) -1 else done
    }

    /** Waits for a piece. After a wait it also takes in the next one, so the music does not stop again at once. */
    private fun piece(i: Int): ByteArray? {
        now = i
        fetch()
        pieces[i]?.let { return it }
        onWait(true)
        try {
            while (!closed && broken == null && i * PIECE.toLong() < length && (pieces[i] == null || (pieces[i + 1] == null && (i + 1) * PIECE.toLong() < length))) lock.wait()
        } catch (e: InterruptedException) { throw IOException("Stopped") } finally { onWait(false) }
        if (closed) throw IOException("Closed")
        return pieces[i] ?: broken?.let { throw it }
    }

    /** Keeps every line busy with the pieces that come next. Call with the lock held. */
    private fun fetch() {
        if (closed || broken != null) return
        pieces.keys.removeAll { it != 0 && (it < now - 4 || it > now + AHEAD) }
        var i = now
        while (coming.size < LINES && i < now + AHEAD && i * PIECE.toLong() < length) {
            if (i !in pieces && coming.add(i)) { val wanted = i; work.execute { get(wanted) } }
            i++
        }
    }

    private fun get(i: Int) {
        var problem: IOException? = null
        for (go in 0 until 4) {
            if (closed) return
            try {
                val (bytes, total) = read(i)
                return synchronized(lock) { length = total; pieces[i] = bytes; coming.remove(i); fetch(); lock.notifyAll() }
            } catch (e: IOException) { problem = e; place = address; try { Thread.sleep(500L * (go + 1)) } catch (_: InterruptedException) { return } }
        }
        synchronized(lock) { broken = problem; lock.notifyAll() }
    }

    private fun read(i: Int): Pair<ByteArray, Long> {
        val start = i * PIECE.toLong()
        val c = URL(place).openConnection() as HttpURLConnection
        c.connectTimeout = 12_000; c.readTimeout = 15_000
        c.setRequestProperty("Range", "bytes=$start-${start + PIECE - 1}")
        c.setRequestProperty("Accept-Encoding", "identity")
        c.setRequestProperty("User-Agent", "Raag")
        val code = c.responseCode
        if (code == 416) return ByteArray(0) to minOf(length, start)
        val total = c.getHeaderField("Content-Range")?.substringAfter('/')?.toLongOrNull()
        if (code != 206 || total == null || c.url.protocol != "https") { c.disconnect(); throw IOException("Answered $code") }
        place = c.url.toString()
        val out = ByteArray(minOf(PIECE.toLong(), total - start).toInt()); var n = 0
        c.inputStream.use { while (n < out.size) { if (closed) throw IOException("Closed"); val got = it.read(out, n, out.size - n); if (got < 0) throw IOException("Cut short"); n += got } }
        return out to total
    }

    override fun close() { closed = true; work.shutdownNow(); synchronized(lock) { pieces.clear(); lock.notifyAll() } }

    companion object {
        private const val PIECE = 64 * 1024
        private const val LINES = 4
        private const val AHEAD = 40      // About two and a half minutes of music.
        fun suits(url: String) = url.startsWith("https://archive.org/")
    }
}
