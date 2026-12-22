package dev.atvremote.protocol.audio

/**
 * Which frame plays when.
 *
 * Frame positions are counted from zero as longs here and only wrapped to RTP's
 * 32 bits when written to a packet, so nothing in between has to think about
 * the wrap, which happens about once a day.
 */
class AudioTimeline(
    /** Shared-clock time of frame zero. */
    private val startNanos: Long,
    private val rtpBase: Int,
    private val sampleRate: Int,
) {
    /** The frame that is due at [nanos]. Negative before the start. */
    fun frameAt(nanos: Long): Long {
        val elapsed = nanos - startNanos
        // Whole seconds are split off so that days of playback cannot overflow.
        return Math.floorDiv(elapsed, AudioClock.NANOS) * sampleRate +
            Math.floorMod(elapsed, AudioClock.NANOS) * sampleRate / AudioClock.NANOS
    }

    /** When [frame] is due. */
    fun timeOf(frame: Long): Long = startNanos +
        Math.floorDiv(frame, sampleRate.toLong()) * AudioClock.NANOS +
        Math.floorMod(frame, sampleRate.toLong()) * AudioClock.NANOS / sampleRate

    fun rtpTime(frame: Long): Int = (rtpBase + frame).toInt()
}
