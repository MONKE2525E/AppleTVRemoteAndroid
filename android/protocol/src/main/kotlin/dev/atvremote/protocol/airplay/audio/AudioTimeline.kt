package dev.atvremote.protocol.airplay.audio

import dev.atvremote.protocol.audio.AudioClock

/**
 * Which frame plays when.
 *
 * Frame positions are counted from zero as longs here and only wrapped to RTP's
 * 32 bits when written to a packet, so nothing in between has to think about
 * the wrap, which happens about once a day at 44.1 kHz.
 */
class AudioTimeline(
    /** Shared-clock time at which frame zero leaves the speakers. */
    private val startNanos: Long,
    private val rtpBase: Int,
    val sampleRate: Int = SAMPLE_RATE,
) {
    /** The frame that should be leaving the speakers at [nanos]. Negative before the start. */
    fun frameAt(nanos: Long): Long {
        val elapsed = nanos - startNanos
        // Whole seconds are split off so that days of playback cannot overflow.
        return Math.floorDiv(elapsed, AudioClock.NANOS) * sampleRate +
            Math.floorMod(elapsed, AudioClock.NANOS) * sampleRate / AudioClock.NANOS
    }

    /** When [frame] leaves the speakers. */
    fun timeOf(frame: Long): Long = startNanos +
        Math.floorDiv(frame, sampleRate.toLong()) * AudioClock.NANOS +
        Math.floorMod(frame, sampleRate.toLong()) * AudioClock.NANOS / sampleRate

    fun rtpTime(frame: Long): Int = (rtpBase + frame).toInt()

    companion object {
        const val SAMPLE_RATE = 44_100
        const val FRAMES_PER_PACKET = 352
        const val BYTES_PER_FRAME = 4
        const val PACKET_BYTES = FRAMES_PER_PACKET * BYTES_PER_FRAME

        /** Receivers play this many frames later than the sync packet says. */
        const val RECEIVER_LATENCY = 11_025
    }
}
