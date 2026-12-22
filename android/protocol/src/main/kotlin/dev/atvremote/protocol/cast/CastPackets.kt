package dev.atvremote.protocol.cast

import java.nio.ByteBuffer
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/** The packets Cast Streaming sends over UDP: RTP for the sound and RTCP for the timing. */
internal object CastPackets {
    /** Some Android TVs only take audio under this number, so every sender uses it for all devices. */
    const val PAYLOAD_TYPE = 127

    private const val CAST = 0x43415354 // "CAST"
    private const val ALL_PACKETS = 0xFFFF

    /** One frame of sound, which always fits one packet. */
    fun audio(frame: Long, sequence: Int, rtpTime: Int, ssrc: Int, payload: ByteArray): ByteArray =
        ByteBuffer.allocate(19 + payload.size)
            .put(0x80.toByte())
            .put((0x80 or PAYLOAD_TYPE).toByte()) // the last packet of its frame
            .putShort(sequence.toShort())
            .putInt(rtpTime)
            .putInt(ssrc)
            .put(0xC0.toByte()) // needs no other frame, and names itself as the one it refers to
            .put(frame.toByte())
            .putShort(0) // packet 0
            .putShort(0) // of 0
            .put(frame.toByte())
            .put(payload)
            .array()

    /** Says that [rtpTime] was the frame being recorded at [ntp]. */
    fun senderReport(ssrc: Int, ntp: Long, rtpTime: Int, packets: Int, bytes: Int): ByteArray =
        ByteBuffer.allocate(28)
            .put(0x80.toByte()).put(200.toByte()).putShort(6)
            .putInt(ssrc).putLong(ntp).putInt(rtpTime).putInt(packets).putInt(bytes)
            .array()

    /** What a speaker says about the stream. Anything it left out is null. */
    class Feedback(
        /** The last frame up to which everything has arrived, in 8 bits. */
        val received: Int?,
        /** How long after recording the speaker plays, in milliseconds. */
        val delayMillis: Int?,
        /** Frames that are missing, in 8 bits. */
        val missing: List<Int>,
        /** The middle of the last report's NTP time, and how long ago it came, both in 1/65536 seconds. */
        val lastReport: Int?,
        val sinceLastReport: Int?,
    )

    /** Null if this is not feedback about [ssrc]. */
    fun feedback(data: ByteArray, length: Int, ssrc: Int): Feedback? {
        var received: Int? = null
        var delay: Int? = null
        val missing = mutableListOf<Int>()
        var lastReport: Int? = null
        var since: Int? = null
        val packet = ByteBuffer.wrap(data, 0, length)
        while (packet.remaining() >= 4) {
            val first = packet.get().toInt() and 0xFF
            val type = packet.get().toInt() and 0xFF
            val size = (packet.short.toInt() and 0xFFFF) * 4
            if (first shr 6 != 2 || size > packet.remaining()) return null
            val body = packet.slice().limit(size) as ByteBuffer
            packet.position(packet.position() + size)
            when {
                type == 201 && size >= 28 && first and 0x1F > 0 && body.getInt(4) == ssrc -> {
                    lastReport = body.getInt(20).takeIf { it != 0 }
                    since = body.getInt(24)
                }
                type == 206 && first and 0x1F == 15 && size >= 16 && body.getInt(4) == ssrc && body.getInt(8) == CAST -> {
                    received = body.get(12).toInt() and 0xFF
                    delay = body.getShort(14).toInt() and 0xFFFF
                    val losses = body.get(13).toInt() and 0xFF
                    for (i in 0 until losses) {
                        val at = 16 + i * 4
                        if (at + 4 > size) break
                        val lostPacket = body.getShort(at + 1).toInt() and 0xFFFF
                        if (lostPacket == 0 || lostPacket == ALL_PACKETS) missing += body.get(at).toInt() and 0xFF
                    }
                }
            }
        }
        return if (received == null && lastReport == null) null else Feedback(received, delay, missing, lastReport, since)
    }

    /** The full number of the frame whose low 8 bits are [low], given one that is not before it. */
    fun expand(low: Int, atMost: Long): Long = atMost - ((atMost - low) and 0xFF)
}

/** AES-CTR with a counter that starts from the frame's number. */
internal class CastCipher(key: ByteArray, private val mask: ByteArray) {
    private val key = SecretKeySpec(key, "AES")
    private val cipher = Cipher.getInstance("AES/CTR/NoPadding")

    fun apply(frame: Long, data: ByteArray): ByteArray {
        val nonce = ByteBuffer.allocate(16).putInt(8, frame.toInt()).array()
        for (i in nonce.indices) nonce[i] = (nonce[i].toInt() xor mask[i].toInt()).toByte()
        cipher.init(Cipher.ENCRYPT_MODE, key, IvParameterSpec(nonce))
        return cipher.doFinal(data)
    }
}
