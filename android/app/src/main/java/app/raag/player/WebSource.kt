package app.raag.player

import android.media.MediaDataSource
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

/**
 * A song from Audius or a long recording from the Internet Archive, for Android's player. Rust fetches it, keeps ahead of the
 * music and saves it, in rust/src/source.rs. It does not say how long the file is, because Android would then fetch the end
 * of it before it plays the start.
 */
class WebSource(id: String, address: String, private val onPart: (Int) -> Unit = {}, private val onWhole: (Boolean) -> Unit) : MediaDataSource() {
    private val key = Core.open(id, address).also { all[it] = this }
    /** Told when the music has to wait for a piece, and when it can go on. */
    @Volatile var onWait: (Boolean) -> Unit = {}
    /** The rest could not be fetched. */
    val cut get() = Core.cut(key)

    override fun getSize() = -1L
    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int = Core.read(key, position, buffer, offset, size).also { if (it < -1) throw IOException("This song stopped coming.") }

    /** Fetches only the start, for a song that is up next. */
    fun begin() = Core.begin(key)
    /** Saves this song once all of it is here. `more` also fetches what playing it does not. False when the phone is too full. */
    fun keep(more: Boolean) = Core.keep(key, more)
    /** Fetches the whole song without playing it. False when the phone is too full. */
    fun download() = Core.download(key)
    /** Ends a download that is no longer wanted. */
    fun drop() = Core.stop(key)
    override fun close() = Core.close(key)

    companion object {
        private val all = ConcurrentHashMap<Long, WebSource>()
        fun suits(url: String) = Core.suits(url)
        fun told(key: Long, what: Int, value: Int) {
            val s = all[key] ?: return
            when (what) { 0 -> s.onWait(value == 1); 1 -> s.onPart(value); 2 -> s.onWhole(value == 1); 3 -> all.remove(key) }
        }
    }
}
