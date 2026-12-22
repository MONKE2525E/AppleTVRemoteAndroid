package dev.atvremote.protocol.audio

/**
 * The one clock every speaker in a group plays against.
 *
 * Each speaker works out how this clock compares with its own, and is told which
 * frame is due at a given moment. All of them get the same answer, so they play
 * together without knowing about each other.
 *
 * It runs on the monotonic clock with a random starting point. Wall time can
 * jump, and the start of a boot is nobody else's business.
 */
class AudioClock(
    private val nanoTime: () -> Long = System::nanoTime,
    epochSeconds: Long = 0x40000000L + (Math.random() * 0x3FFFFFFF).toLong(),
) {
    private val base = nanoTime()
    private val epochNanos = epochSeconds * NANOS

    /** Nanoseconds on the shared clock. */
    fun now(): Long = epochNanos + (nanoTime() - base)

    companion object {
        const val NANOS = 1_000_000_000L

        /** NTP's 64-bit form: whole seconds, then a binary fraction of a second. */
        fun toNtp(nanos: Long): Long = ((nanos / NANOS) shl 32) or (((nanos % NANOS) shl 32) / NANOS)

        fun fromNtp(ntp: Long): Long =
            (ntp ushr 32) * NANOS + (((ntp and 0xFFFFFFFFL) * NANOS) ushr 32)
    }
}
