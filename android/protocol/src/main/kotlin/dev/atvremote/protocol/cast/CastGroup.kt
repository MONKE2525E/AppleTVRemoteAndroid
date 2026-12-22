package dev.atvremote.protocol.cast

import dev.atvremote.protocol.audio.AudioClock
import dev.atvremote.protocol.audio.PcmFeed
import dev.atvremote.protocol.audio.SpeakerGroup
import kotlinx.coroutines.CoroutineScope

/** Turns [CastGroup.FRAMES_PER_PACKET] frames of 48 kHz 16-bit stereo into one Opus packet. */
interface OpusEncoder : AutoCloseable {
    /** Called on one thread, in order. Empty means silence. */
    fun encode(pcm: ByteArray): ByteArray
}

/**
 * Cast speakers playing in time with each other. Its timeline says when frames
 * were recorded, and each speaker plays them [DELAY_MILLIS] later.
 */
class CastGroup(
    private val scope: CoroutineScope,
    private val encoder: OpusEncoder,
    clock: AudioClock = AudioClock(),
    onSenderThread: () -> Unit = {},
) : SpeakerGroup<CastSpeaker, CastSession>(scope, PcmFeed(SAMPLE_RATE, FRAMES_PER_PACKET), clock, leadNanos = 0, onSenderThread) {
    override fun session(target: CastSpeaker) = CastSession(target, clock, timeline, scope)

    override fun send(packet: Long, pcm: ByteArray) {
        val opus = encoder.encode(pcm)
        val first = firstFrameOf(packet)
        sessions.forEach { it.send(packet, first, opus) }
    }

    override fun onStop() = encoder.close()

    companion object {
        const val SAMPLE_RATE = 48_000
        const val FRAMES_PER_PACKET = 960 // 20 ms
        const val BIT_RATE = 192_000

        /** Speakers hold up to 120 packets, which is 2.4 seconds. */
        const val DELAY_MILLIS = 1_000
    }
}
