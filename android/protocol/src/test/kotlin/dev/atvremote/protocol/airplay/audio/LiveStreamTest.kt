package dev.atvremote.protocol.airplay.audio

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.nio.file.Files
import java.util.concurrent.TimeUnit
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class LiveStreamTest {
    private val stream = LiveStream(44_100, 1_024).also { it.start() }

    @AfterTest fun end() = stream.close()

    private fun get(path: String): Pair<Int, ByteArray> {
        val http = URI("http://127.0.0.1:${stream.port}$path").toURL().openConnection() as HttpURLConnection
        return http.responseCode.let { it to if (it == 200) http.inputStream.readBytes() else ByteArray(0) }
    }

    @Test fun aPlayerFindsTheLatestSegments() {
        val folder = stream.path.substringBeforeLast('/')
        repeat(43 * 2) { stream.write(byteArrayOf(1)) }
        assertFalse(stream.isReady)
        repeat(43 * 8) { stream.write(byteArrayOf(2, 3)) }
        assertTrue(stream.isReady)
        val list = String(get(stream.path).second)
        assertTrue("#EXT-X-MEDIA-SEQUENCE:4\n" in list, list)
        assertEquals((4..9).map { "$it.aac" }, list.lines().filter { it.endsWith(".aac") })
        val (code, segment) = get("$folder/4.aac")
        assertEquals(200, code)
        val tag = LiveStream.timestamp(4L * 43 * 1_024, 44_100)
        assertContentEquals(tag, segment.copyOf(tag.size))
        assertEquals(tag.size + 43 * 9, segment.size)
        assertEquals(404, get("$folder/99.aac").first)
        assertEquals(404, get("/live.m3u8").first)
    }

    @Test fun aPlayerCanAskForPartOfASegment() {
        repeat(43) { stream.write(byteArrayOf(1)) }
        val address = URI("http://127.0.0.1:${stream.port}${stream.path.substringBeforeLast('/')}/0.aac").toURL()
        fun part(range: String) = (address.openConnection() as HttpURLConnection).apply { setRequestProperty("Range", range) }
        val whole = address.readBytes()
        part("bytes=0-1").let {
            assertEquals(206, it.responseCode)
            assertEquals("bytes 0-1/${whole.size}", it.getHeaderField("Content-Range"))
            assertContentEquals(whole.copyOf(2), it.inputStream.readBytes())
        }
        assertContentEquals(whole.copyOfRange(5, whole.size), part("bytes=5-").inputStream.readBytes())
    }

    /** Real AAC, read back by another player. Skipped where ffmpeg isn't installed. */
    @Test fun ffmpegPlaysIt() {
        val dir = Files.createTempDirectory("live").toFile()
        try {
            val source = dir.resolve("in.aac")
            if (runCatching { run("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=440:r=44100:d=8", "-ac", "2", "-b:a", "128k", source.path) }.isFailure) return
            val adts = source.readBytes()
            var at = 0
            while (at < adts.size) {
                val size = (adts[at + 3].toInt() and 3 shl 11) or (adts[at + 4].toInt() and 0xFF shl 3) or (adts[at + 5].toInt() and 0xE0 shr 5)
                val packet = adts.copyOfRange(at + 7, at + size)
                assertContentEquals(adts.copyOfRange(at + 3, at + 5), LiveStream.adtsHeader(packet.size, 44_100).copyOfRange(3, 5))
                stream.write(packet)
                at += size
            }
            val out = run("ffmpeg", "-hide_banner", "-t", "2", "-i", "http://127.0.0.1:${stream.port}${stream.path}", "-af", "volumedetect", "-f", "null", "-")
            assertTrue("Audio: aac (LC), 44100 Hz, stereo" in out, out)
            assertTrue(Regex("mean_volume: -[12]\\d\\.").containsMatchIn(out), out)
            assertFalse("error" in out.lowercase(), out)
        } finally {
            dir.deleteRecursively()
        }
    }

    private fun run(vararg command: String): String {
        val process = ProcessBuilder(*command).redirectErrorStream(true).start()
        process.outputStream.close()
        val out = ByteArrayOutputStream()
        val reader = Thread { process.inputStream.copyTo(out) }.apply { start() }
        if (!process.waitFor(20, TimeUnit.SECONDS)) process.destroyForcibly()
        reader.join()
        return out.toString()
    }
}
