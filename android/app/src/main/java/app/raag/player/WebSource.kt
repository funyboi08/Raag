package app.raag.player

import android.media.MediaDataSource
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.util.BitSet
import java.util.concurrent.Executors

/**
 * Reads a song from Audius or a long recording from the Internet Archive, and keeps ahead of the music. The Archive is slow
 * for each connection on its own, so that takes a few small pieces at once. Audius needs a second to answer, and is quick
 * after that, so there one request brings a long stretch. The same pieces go into a file, so a song that someone listened to
 * can stay on this phone without being fetched twice. It does not say how long the file is, because Android would then fetch
 * the end of it before it plays the start.
 */
class WebSource(private val address: String, private val part: File?, private val onWhole: (File) -> Unit) : MediaDataSource() {
    /** Told when the music has to wait for a piece, and when it can go on. */
    @Volatile var onWait: (Boolean) -> Unit = {}
    private val archive = address.startsWith("https://archive.org/")
    private val stretch = if (archive) 1 else 32      // How many pieces one request brings.
    private val lines = if (archive) 4 else 3
    private val reach = if (archive) 40 else 24       // How far ahead of the music it asks for more.

    private val lock = Object()
    private val pieces = HashMap<Int, ByteArray>()
    private val coming = HashSet<Int>()
    private var busy = 0
    private val work = Executors.newFixedThreadPool(4)
    @Volatile private var closed = false      // The player is done with it.
    @Volatile private var over = false        // So is everything else.
    @Volatile private var place = address      // Where the site sent us, so it is asked only once.
    private var length = Long.MAX_VALUE
    private var now = 0
    private var broken: IOException? = null

    private val disk = part?.let { runCatching { RandomAccessFile(it, "rw") }.getOrNull() }
    private val got = BitSet()
    private var keeping = false
    private var extra = false
    private var saved = false
    /** Only for a download, which nobody listens to: how much of it is here, in percent, and that the rest will not come. */
    @Volatile private var onPart: ((Int) -> Unit)? = null
    @Volatile private var onLost: (() -> Unit)? = null
    private var told = 0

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

    private fun here(i: Int) = i in pieces || got[i]

    /** Waits for a piece. After a wait it also takes in the next one, so the music does not stop again at once. */
    private fun piece(i: Int): ByteArray? {
        now = i
        fetch()
        if (!here(i)) {
            onWait(true)
            try {
                while (!closed && broken == null && i * PIECE.toLong() < length && (!here(i) || (!here(i + 1) && (i + 1) * PIECE.toLong() < length))) lock.wait()
            } catch (e: InterruptedException) { throw IOException("Stopped") } finally { onWait(false) }
            if (closed) throw IOException("Closed")
        }
        return pieces[i] ?: (if (got[i]) saved(i).also { pieces[i] = it } else null) ?: broken?.let { throw it }
    }

    /** Fetches only the start, for a song that is up next. */
    fun begin() = synchronized(lock) { if (wants(0)) get(0, 8, false) }

    /** Saves this song once all of it is here. `more` also fetches what playing it does not. False when the phone is too full. */
    fun keep(more: Boolean): Boolean {
        if (disk == null) return false
        synchronized(lock) { if (!closed) { keeping = true; extra = more; work.execute { finish() }; fetch() } }
        return true
    }

    /** Fetches the whole song without playing it. */
    fun download(part: (Int) -> Unit, lost: () -> Unit) {
        if (disk == null) return lost()
        onPart = part; onLost = lost
        synchronized(lock) { keeping = true; extra = true; get(0, stretch, true) }
    }
    /** Ends a download that is no longer wanted. */
    fun drop() { onPart = null; onLost = null; synchronized(lock) { closed = true; pieces.clear(); lock.notifyAll() }; shut() }
    private fun lose() { val tell = synchronized(lock) { onLost.also { onLost = null; onPart = null; closed = true } }; if (tell != null) { shut(); tell() } }

    private fun wants(i: Int) = i !in pieces && !got[i] && i !in coming

    /** Asks for the pieces that come next. Call with the lock held. */
    private fun fetch() {
        if (over || broken != null) return
        if (!closed && onLost == null) {
            pieces.keys.removeAll { it != 0 && (it < now - 4 || it > now + reach + stretch) }
            var i = now
            while (busy < lines && i < now + reach && i * PIECE.toLong() < length) { if (wants(i)) get(i, stretch, false); i++ }
        }
        // The rest of a song that stays here. The music comes first, so this only uses lines that are free.
        if (!keeping || !extra || saved || length == Long.MAX_VALUE) return
        // A download has nobody waiting for the next second of it, so it asks for more at a time.
        val alone = onLost != null; var i = got.nextClearBit(0)
        while (busy < (if (alone) 3 else 2) && i * PIECE.toLong() < length) { if (i !in coming) get(i, if (alone) 32 else stretch, true); i = got.nextClearBit(i + 1) }
    }

    private fun get(first: Int, count: Int, rest: Boolean) {
        var last = first
        while (last + 1 < first + count && (last + 1) * PIECE.toLong() < length && wants(last + 1)) last++
        for (i in first..last) coming.add(i)
        busy++
        work.execute { bring(first, last, rest) }
    }

    private fun bring(first: Int, last: Int, rest: Boolean) {
        var i = first; var tries = 0; var problem: IOException? = null
        while (i <= last && i * PIECE.toLong() < synchronized(lock) { length } && !over) {
            try { read(i, last) { bytes -> took(i, bytes, rest); i++; tries = 0; !over } }
            catch (e: IOException) {
                problem = e
                // An address that Audius gave us runs out after a while. If its own address does not send pieces either, trying again is no use.
                // A download has the time to ask again, because now and then one of Audius's servers has a bad moment.
                val refused = e is Refused && place == address && !archive && onLost == null
                place = address
                if (++tries >= 4 || refused) break
                try { Thread.sleep(500L * tries) } catch (_: InterruptedException) { return }
            }
        }
        val done = i > last || i * PIECE.toLong() >= synchronized(lock) { length }
        val gone = synchronized(lock) {
            for (n in i..last) coming.remove(n)
            busy--
            // Saving the rest did not work out. The music itself goes on.
            if (!done) { if (rest || closed) extra = false else broken = problem }
            fetch(); lock.notifyAll()
            closed && !(keeping && extra && !saved)
        }
        // Nothing is on its way any more, and the song is not complete.
        if (onLost != null && synchronized(lock) { busy == 0 && !saved }) return lose()
        if (gone) shut()
    }

    private fun took(i: Int, bytes: ByteArray, rest: Boolean) {
        val file = disk
        val stored = file != null && runCatching { synchronized(file) { file.seek(i * PIECE.toLong()); file.write(bytes) } }.isSuccess
        synchronized(lock) {
            if (stored) got.set(i) else extra = false
            if ((!rest || !stored) && !closed) pieces[i] = bytes
            coming.remove(i); fetch(); lock.notifyAll()
            if (length != Long.MAX_VALUE) { val part = (got.cardinality() * 100L / ((length + PIECE - 1) / PIECE)).toInt(); if (part >= told + 2) { told = part; onPart?.invoke(part) } }
        }
        finish()
    }

    /** A piece from the file, after moving back in the song. Call with the lock held. */
    private fun saved(i: Int): ByteArray = synchronized(disk!!) {
        ByteArray(minOf(PIECE.toLong(), length - i * PIECE.toLong()).toInt()).also { disk.seek(i * PIECE.toLong()); disk.readFully(it) }
    }

    private fun finish() {
        synchronized(lock) { if (!keeping || saved || over || length == Long.MAX_VALUE || got.cardinality().toLong() != (length + PIECE - 1) / PIECE) return; saved = true }
        val whole = runCatching { synchronized(disk!!) { disk.fd.sync(); disk.length() == length } }.getOrDefault(false)
        if (whole) { if (onLost != null) { onLost = null; onPart = null; closed = true }; onWhole(part!!) } else { part?.delete(); lose() }
        if (closed) shut()
    }

    private class Refused(code: Int) : IOException("Answered $code")

    /** Hands over each piece as soon as it is complete, until `next` says to stop. */
    private fun read(first: Int, last: Int, next: (ByteArray) -> Boolean) {
        val start = first * PIECE.toLong()
        val c = URL(place).openConnection() as HttpURLConnection
        c.connectTimeout = 12_000; c.readTimeout = 15_000
        c.setRequestProperty("Range", "bytes=$start-${(last + 1) * PIECE.toLong() - 1}")
        c.setRequestProperty("Accept-Encoding", "identity")
        c.setRequestProperty("User-Agent", "Raag")
        val code = c.responseCode
        if (code == 416) { synchronized(lock) { length = minOf(length, start) }; return }
        val total = c.getHeaderField("Content-Range")?.substringAfter('/')?.toLongOrNull()
        if (code != 206 || total == null || c.url.protocol != "https") { c.disconnect(); throw Refused(code) }
        place = c.url.toString()
        synchronized(lock) { length = total }
        c.inputStream.use {
            for (i in first..last) {
                val size = minOf(PIECE.toLong(), total - i * PIECE.toLong()).toInt()
                if (size <= 0) return
                val out = ByteArray(size); var n = 0
                while (n < size) { if (over) throw IOException("Closed"); val more = it.read(out, n, size - n); if (more < 0) throw IOException("Cut short"); n += more }
                if (!next(out)) return
            }
        }
    }

    override fun close() {
        val rest = synchronized(lock) {
            if (closed) return
            closed = true
            pieces.clear(); lock.notifyAll()
            (keeping && extra && !saved && broken == null && length != Long.MAX_VALUE).also { if (it) fetch() }
        }
        if (!rest) shut()
    }

    private fun shut() {
        synchronized(lock) { if (over) return; over = true }
        work.shutdownNow()
        runCatching { disk?.close() }
        if (!saved) part?.delete()
    }

    companion object {
        private const val PIECE = 64 * 1024
        fun suits(url: String) = url.startsWith("https://archive.org/") || url.startsWith("https://api.audius.co/")
    }
}
