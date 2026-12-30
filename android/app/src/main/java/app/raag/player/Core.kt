package app.raag.player

/** What Raag does behind the screen, written in Rust: free music from the web, and what stays on this phone. The other side of it is rust/src/android.rs. */
object Core {
    init { System.loadLibrary("raag") }

    /** Has to come first. `home` is the folder for everything that stays. */
    @JvmStatic external fun start(home: String): Boolean

    // Songs that stay on this phone
    @JvmStatic external fun song(id: String): String?
    @JvmStatic external fun dropSong(id: String)
    @JvmStatic external fun forget(id: String)
    @JvmStatic external fun songsSize(): Long
    @JvmStatic external fun clearSongs()

    // A song from the web, by the number that `open` gives it
    @JvmStatic external fun suits(address: String): Boolean
    @JvmStatic external fun open(id: String, address: String): Long
    @JvmStatic external fun read(key: Long, position: Long, buffer: ByteArray, offset: Int, size: Int): Int
    @JvmStatic external fun begin(key: Long)
    @JvmStatic external fun keep(key: Long, more: Boolean): Boolean
    @JvmStatic external fun download(key: Long): Boolean
    @JvmStatic external fun cut(key: Long): Boolean
    @JvmStatic external fun close(key: Long)
    @JvmStatic external fun stop(key: Long)

    // Covers
    @JvmStatic external fun coverFile(address: String): String?
    @JvmStatic external fun cover(address: String): ByteArray?
    @JvmStatic external fun made(name: String): ByteArray?
    @JvmStatic external fun keepMade(name: String, data: ByteArray)
    @JvmStatic external fun coversSize(): Long
    @JvmStatic external fun clearCovers()

    /** Rust calls this from its own threads, when something happens to the song with this number. */
    @JvmStatic fun on(key: Long, what: Int, value: Int) = WebSource.told(key, what, value)
}
