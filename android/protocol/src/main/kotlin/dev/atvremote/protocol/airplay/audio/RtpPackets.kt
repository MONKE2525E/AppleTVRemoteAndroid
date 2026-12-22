package dev.atvremote.protocol.airplay.audio

import dev.atvremote.protocol.audio.AudioClock
import dev.atvremote.protocol.crypto.ChaChaCipher
import java.nio.ByteBuffer

/** Packet layouts for AirPlay realtime audio. All fields are big-endian. */
internal object RtpPackets {
    const val TYPE_TIMING_REQUEST = 0xD2
    const val TYPE_TIMING_RESPONSE = 0xD3
    const val TYPE_SYNC = 0xD4
    const val TYPE_RESEND_REQUEST = 0xD5
    const val TYPE_RESEND_RESPONSE = 0xD6
    const val HEADER_SIZE = 12
    private const val TYPE_AUDIO = 0x60
    private const val MARKER = 0x80

    fun audioHeader(sequence: Int, rtpTime: Int, ssrc: Int, first: Boolean): ByteArray =
        ByteBuffer.allocate(HEADER_SIZE)
            .put(0x80.toByte())
            .put((if (first) TYPE_AUDIO or MARKER else TYPE_AUDIO).toByte())
            .putShort(sequence.toShort())
            .putInt(rtpTime)
            .putInt(ssrc)
            .array()

    /** Says that the frame at [playing] is the one for [nanos], and that [next] is the next to be sent. */
    fun sync(playing: Int, nanos: Long, next: Int, first: Boolean): ByteArray =
        ByteBuffer.allocate(20)
            .put((if (first) 0x90 else 0x80).toByte())
            .put(TYPE_SYNC.toByte())
            .putShort(7)
            .putInt(playing)
            .putLong(AudioClock.toNtp(nanos))
            .putInt(next)
            .array()

    /** Answers a speaker asking for the time, or null if [request] is something else. */
    fun timingResponse(request: ByteArray, length: Int, received: Long, sent: Long): ByteArray? {
        if (length != 32 || request[1].toInt() and 0xFF != TYPE_TIMING_REQUEST) return null
        return ByteBuffer.allocate(32)
            .put(0x80.toByte())
            .put(TYPE_TIMING_RESPONSE.toByte())
            .put(request, 2, 2)
            .putInt(0)
            .put(request, 24, 8)
            .putLong(AudioClock.toNtp(received))
            .putLong(AudioClock.toNtp(sent))
            .array()
    }

    /** The first sequence number and count a speaker says it is missing, or null. */
    fun resendRequest(packet: ByteArray, length: Int): Pair<Int, Int>? {
        if (length < 8 || packet[1].toInt() and 0xFF != TYPE_RESEND_REQUEST) return null
        val buffer = ByteBuffer.wrap(packet)
        return (buffer.getShort(4).toInt() and 0xFFFF) to (buffer.getShort(6).toInt() and 0xFFFF)
    }

    fun resendResponse(packet: ByteArray): ByteArray =
        ByteBuffer.allocate(4 + packet.size)
            .put(0x80.toByte())
            .put(TYPE_RESEND_RESPONSE.toByte())
            .put(packet, 2, 2)
            .put(packet)
            .array()

    /** AirPlay 2 audio: the header stays readable, the sound is encrypted, and the nonce goes on the end. */
    fun encrypt(header: ByteArray, payload: ByteArray, cipher: ChaChaCipher, counter: Long): ByteArray {
        val nonce = ByteBuffer.allocate(8).order(java.nio.ByteOrder.LITTLE_ENDIAN).putLong(counter).array()
        return header + cipher.encrypt(payload, nonce = nonce, aad = header.copyOfRange(4, 12)) + nonce
    }
}

/**
 * Wraps 16-bit stereo PCM in ALAC's uncompressed frame.
 *
 * Every AirPlay receiver decodes ALAC, but not all take plain PCM. The
 * uncompressed form costs no CPU and about 1.4 Mbit/s for each speaker.
 */
internal object AlacFrame {
    fun encode(pcm: ByteArray, offset: Int = 0, frames: Int = AirPlayFormat.FRAMES_PER_PACKET): ByteArray {
        val out = BitWriter(frames * 4 + 8)
        out.bits(1, 3) // stereo pair
        out.bits(0, 4) // element instance
        out.bits(0, 12) // unused
        out.bits(1, 1) // frame count follows
        out.bits(0, 2) // no wasted bits
        out.bits(1, 1) // not compressed
        out.bits(frames, 32)
        var i = offset
        repeat(frames * 2) {
            out.bits((pcm[i].toInt() and 0xFF) or ((pcm[i + 1].toInt() and 0xFF) shl 8), 16)
            i += 2
        }
        out.bits(7, 3) // end of frame
        return out.bytes()
    }

    private class BitWriter(capacity: Int) {
        private val data = ByteArray(capacity)
        private var size = 0
        private var pending = 0L
        private var count = 0

        fun bits(value: Int, width: Int) {
            pending = (pending shl width) or (value.toLong() and 0xFFFFFFFFL)
            count += width
            while (count >= 8) {
                count -= 8
                data[size++] = (pending shr count).toByte()
            }
            pending = pending and ((1L shl count) - 1)
        }

        fun bytes(): ByteArray {
            if (count > 0) bits(0, 8 - count)
            return data.copyOf(size)
        }
    }
}
