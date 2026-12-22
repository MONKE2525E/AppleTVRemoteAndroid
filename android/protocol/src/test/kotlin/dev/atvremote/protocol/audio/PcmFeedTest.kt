package dev.atvremote.protocol.audio

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class PcmFeedTest {
    private fun feed() = PcmFeed(sampleRate = 1000, packetFrames = 10, targetFrames = 100, capacityFrames = 1000)

    /** Frames whose left sample counts up, so a missing or repeated one shows. */
    private fun frames(from: Int, count: Int) = ByteArray(count * 4).also {
        for (i in 0 until count) {
            it[i * 4] = (from + i).toByte()
            it[i * 4 + 1] = ((from + i) shr 8).toByte()
        }
    }

    private fun numbers(pcm: ByteArray) =
        (0 until pcm.size / 4).map { (pcm[it * 4].toInt() and 0xFF) or (pcm[it * 4 + 1].toInt() shl 8) }

    @Test fun silentUntilEnoughHasArrived() {
        val feed = feed()
        feed.write(frames(1, 99))
        assertContentEquals(ByteArray(40), feed.read())
        assertEquals(99, feed.bufferedFrames)
        feed.write(frames(100, 1))
        assertEquals((1..10).toList(), numbers(feed.read()))
    }

    @Test fun soundIsUntouchedWhenTheClocksAgree() {
        val feed = feed()
        feed.write(frames(0, 100))
        val heard = (0 until 500).flatMap { packet ->
            numbers(feed.read()).also { feed.write(frames(100 + packet * 10, 10)) }
        }
        assertEquals((0 until 5000).toList(), heard)
    }

    @Test fun fastRecorderNeverOverflows() = drift(11)
    @Test fun slowRecorderNeverRunsDry() = drift(9)

    /** Ten packets are read for every nine or eleven frames of difference: 1%, far worse than any phone. */
    private fun drift(framesInTenth: Int) {
        val feed = feed()
        feed.write(frames(0, 100))
        var next = 100
        val heard = (0 until 3000).flatMap { packet ->
            numbers(feed.read()).also {
                val count = if (packet % 10 == 0) framesInTenth else 10
                feed.write(frames(next, count))
                next += count
            }
        }
        assertTrue(feed.bufferedFrames in 30..170, "buffer drifted to ${feed.bufferedFrames}")
        // Only single frames are dropped or repeated, and never two in a row.
        heard.zipWithNext { a, b -> assertTrue(b - a in 0..2, "jumped from $a to $b") }
    }

    @Test fun runsDryIntoSilenceAndRecovers() {
        val feed = feed()
        feed.write(frames(1, 105))
        repeat(10) { feed.read() }
        assertEquals((101..105).toList() + List(5) { 0 }, numbers(feed.read()))
        assertContentEquals(ByteArray(40), feed.read())
        feed.write(frames(1, 100))
        assertEquals((1..10).toList(), numbers(feed.read()))
    }

    @Test fun keepsTheNewestSoundWhenNobodyReads() {
        val feed = feed()
        feed.write(frames(0, 900))
        feed.write(frames(900, 300))
        assertEquals(1000, feed.bufferedFrames)
        assertEquals(200, numbers(feed.read()).first())
    }
}
