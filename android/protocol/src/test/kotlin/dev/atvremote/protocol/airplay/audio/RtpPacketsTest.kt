package dev.atvremote.protocol.airplay.audio

import dev.atvremote.protocol.audio.AudioClock
import dev.atvremote.protocol.audio.AudioTimeline
import dev.atvremote.protocol.crypto.ChaChaCipher
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class RtpPacketsTest {
    @Test fun ntpKeepsTimeToTheNanosecond() {
        for (nanos in listOf(0L, 1L, 999_999_999L, 1_500_000_000L, 0x7FFFFFFFL * AudioClock.NANOS + 123_456_789)) {
            assertTrue(abs(AudioClock.fromNtp(AudioClock.toNtp(nanos)) - nanos) <= 1, "$nanos")
        }
    }

    @Test fun framesAndTimesAgreeForDays() {
        val timeline = AudioTimeline(startNanos = 5_000, rtpBase = 0, sampleRate = 44_100)
        for (frame in listOf(0L, 1L, 44_100L, 123_456_789L, 44_100L * 86_400 * 30)) {
            assertTrue(abs(timeline.frameAt(timeline.timeOf(frame)) - frame) <= 1, "$frame")
        }
        assertEquals(-44_100, timeline.frameAt(5_000 - AudioClock.NANOS))
    }

    @Test fun rtpTimeWraps() {
        val timeline = AudioTimeline(startNanos = 0, rtpBase = -2, sampleRate = 44_100)
        assertEquals(listOf(-2, -1, 0, 1), (0L..3L).map(timeline::rtpTime))
        assertEquals(timeline.rtpTime(5), timeline.rtpTime(5 + (1L shl 32)))
    }

    @Test fun syncSaysWhichFrameIsDue() {
        val packet = ByteBuffer.wrap(RtpPackets.sync(playing = 100, nanos = 3 * AudioClock.NANOS / 2, next = 900, first = true))
        assertEquals(0x90D40007.toInt(), packet.int)
        assertEquals(100, packet.int)
        assertEquals(0x1_80000000L, packet.long)
        assertEquals(900, packet.int)
    }

    @Test fun answersATimingRequest() {
        val request = ByteArray(32).also { it[0] = 0x80.toByte(); it[1] = 0xD2.toByte(); it[3] = 7; it[31] = 42 }
        val answer = ByteBuffer.wrap(RtpPackets.timingResponse(request, 32, AudioClock.NANOS, 2 * AudioClock.NANOS)!!)
        assertEquals(0x80D30007.toInt(), answer.int)
        answer.int
        assertEquals(42, answer.long) // the speaker's own send time comes back to it
        assertEquals(1L shl 32, answer.long)
        assertEquals(2L shl 32, answer.long)
        assertNull(RtpPackets.timingResponse(request, 31, 0, 0))
        assertNull(RtpPackets.timingResponse(request.also { it[1] = 0xD4.toByte() }, 32, 0, 0))
    }

    @Test fun readsAResendRequest() {
        val request = byteArrayOf(0x80.toByte(), 0xD5.toByte(), 0, 1, 0xFF.toByte(), 0xFE.toByte(), 0, 3)
        assertEquals(0xFFFE to 3, RtpPackets.resendRequest(request, 8))
        assertNull(RtpPackets.resendRequest(request, 7))
        assertContentEquals(byteArrayOf(0x80.toByte(), 0xD6.toByte(), 3, 4, 1, 2, 3, 4), RtpPackets.resendResponse(byteArrayOf(1, 2, 3, 4)))
    }

    @Test fun encryptedAudioOpensWithItsOwnNonceAndHeader() {
        val key = ByteArray(32) { it.toByte() }
        val header = RtpPackets.audioHeader(1, 2, 3, first = false)
        val sound = ByteArray(100) { it.toByte() }
        val packet = RtpPackets.encrypt(header, sound, ChaChaCipher(key, key), counter = 0x0102)
        assertContentEquals(header, packet.copyOf(12))
        val nonce = packet.copyOfRange(packet.size - 8, packet.size)
        assertEquals(0x0102, ByteBuffer.wrap(nonce).order(ByteOrder.LITTLE_ENDIAN).long)
        val opened = ChaChaCipher(key, key).decrypt(packet.copyOfRange(12, packet.size - 8), nonce = nonce, aad = packet.copyOfRange(4, 12))
        assertContentEquals(sound, opened)
    }

    @Test fun alacFrameHoldsEverySampleUnchanged() {
        val pcm = Random(1).nextBytes(AirPlayFormat.PACKET_BYTES)
        val frame = AlacFrame.encode(pcm)
        var at = 0
        fun bits(count: Int): Int {
            var value = 0
            repeat(count) { value = (value shl 1) or ((frame[at / 8].toInt() shr (7 - at % 8)) and 1); at++ }
            return value
        }
        assertEquals(listOf(1, 0, 0, 1, 0, 1), listOf(bits(3), bits(4), bits(12), bits(1), bits(2), bits(1)))
        assertEquals(352, bits(32))
        for (i in pcm.indices step 2) {
            assertEquals((pcm[i].toInt() and 0xFF) or ((pcm[i + 1].toInt() and 0xFF) shl 8), bits(16), "sample ${i / 2}")
        }
        assertEquals(7, bits(3))
        assertEquals(frame.size, (at + 7) / 8)
    }

    @Test fun historyForgetsOldPackets() {
        val history = PacketHistory(4)
        for (sequence in 0xFFFE..0x10003) history.put(sequence and 0xFFFF, byteArrayOf(sequence.toByte()), byteArrayOf(9))
        assertNull(history.get(0xFFFE, encrypted = false))
        assertContentEquals(byteArrayOf(0), history.get(0, encrypted = false))
        assertContentEquals(byteArrayOf(9), history.get(3, encrypted = true))
    }
}
