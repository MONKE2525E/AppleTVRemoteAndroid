package dev.atvremote.protocol.airplay.audio

import dev.atvremote.protocol.crypto.Crypto
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.ServerSocket
import java.net.Socket
import java.nio.ByteBuffer
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

/**
 * Sound as a live HTTP stream (HLS), for a player that fetches it itself.
 *
 * AAC packets are collected into short segments, and a playlist names the
 * latest ones. The path holds a random key, so only a player that was told the
 * address can listen in.
 */
internal class LiveStream(private val sampleRate: Int, private val framesPerPacket: Int) : AutoCloseable {
    private class Segment(val number: Long, val bytes: ByteArray)

    private val server = ServerSocket(0)
    private val clients: MutableSet<Socket> = ConcurrentHashMap.newKeySet()
    private val key = Crypto.randomBytes(16).joinToString("") { "%02x".format(it) }
    private val packetsPerSegment = sampleRate / framesPerPacket
    private val segments = ArrayDeque<Segment>()
    private val filling = ByteArrayOutputStream()
    private var packets = 0L

    val port: Int get() = server.localPort
    val path = "/$key/live.m3u8"

    /** True once there is enough for a player to start on. */
    @get:Synchronized val isReady: Boolean get() = segments.size >= SEGMENTS_TO_START

    fun start() = daemon {
        while (true) {
            val client = server.accept()
            clients += client
            daemon {
                try { client.use(::serve) } finally { clients -= client }
            }
        }
    }

    /** One AAC-LC packet of stereo sound, without a header. */
    @Synchronized
    fun write(aac: ByteArray) {
        if (packets % packetsPerSegment == 0L) filling.write(timestamp(packets * framesPerPacket, sampleRate))
        filling.write(adtsHeader(aac.size, sampleRate))
        filling.write(aac)
        packets++
        if (packets % packetsPerSegment != 0L) return
        segments += Segment(packets / packetsPerSegment - 1, filling.toByteArray())
        filling.reset()
        // Older ones are kept a while for a player that is still fetching them.
        if (segments.size > SEGMENTS_LISTED * 2) segments.removeFirst()
    }

    @Synchronized
    private fun playlist(): ByteArray {
        val listed = segments.takeLast(SEGMENTS_LISTED)
        val seconds = packetsPerSegment.toDouble() * framesPerPacket / sampleRate
        return buildString {
            append("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:1\n")
            append("#EXT-X-MEDIA-SEQUENCE:${listed.firstOrNull()?.number ?: 0}\n")
            listed.forEach { append("#EXTINF:${"%.5f".format(Locale.ROOT, seconds)},\n${it.number}.aac\n") }
        }.toByteArray()
    }

    @Synchronized
    private fun segment(number: Long): ByteArray? = segments.firstOrNull { it.number == number }?.bytes

    private fun serve(client: Socket) {
        client.soTimeout = IDLE_MILLIS
        client.tcpNoDelay = true
        val input = client.getInputStream().buffered()
        while (true) {
            val request = ArrayList<String>()
            while (true) {
                val line = readLine(input) ?: return
                if (line.isEmpty()) break
                request += line
                if (request.size > 100) return
            }
            val (method, target) = request.firstOrNull()?.split(' ')?.takeIf { it.size == 3 } ?: return
            val name = target.substringBefore('?').removePrefix("/$key/")
            val (type, body) = when {
                method != "GET" && method != "HEAD" -> null
                name == "live.m3u8" -> "application/vnd.apple.mpegurl" to playlist()
                else -> name.removeSuffix(".aac").toLongOrNull()?.let(::segment)?.let { "audio/aac" to it }
            } ?: (null to ByteArray(0))
            respond(client.getOutputStream(), type, body, range(request, body.size), headOnly = method == "HEAD")
        }
    }

    private fun respond(output: OutputStream, type: String?, whole: ByteArray, range: IntRange?, headOnly: Boolean) {
        val body = if (range == null) whole else whole.copyOfRange(range.first, range.last + 1)
        val head = buildString {
            append(
                when {
                    type == null -> "HTTP/1.1 404 Not Found\r\n"
                    range == null -> "HTTP/1.1 200 OK\r\n"
                    else -> "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes ${range.first}-${range.last}/${whole.size}\r\n"
                },
            )
            if (type != null) append("Content-Type: $type\r\nAccept-Ranges: bytes\r\n")
            append("Cache-Control: no-store\r\nContent-Length: ${body.size}\r\n\r\n")
        }.toByteArray()
        output.write(if (headOnly) head else head + body)
        output.flush()
    }

    /** Apple's player asks for a file's first bytes before the rest. Null means all of it. */
    private fun range(request: List<String>, size: Int): IntRange? {
        val (first, last) = request.firstNotNullOfOrNull { RANGE.matchEntire(it) }?.destructured ?: return null
        val start = first.toIntOrNull() ?: return null
        return (start..minOf(last.toIntOrNull() ?: (size - 1), size - 1)).takeUnless { it.isEmpty() }
    }

    private fun readLine(input: InputStream): String? {
        val line = StringBuilder()
        while (true) {
            val next = input.read()
            if (next < 0 || line.length > 4_096) return null
            if (next == '\n'.code) return line.toString().trimEnd('\r')
            line.append(next.toChar())
        }
    }

    private fun daemon(body: () -> Unit) = Thread({ runCatching(body) }, "speaker-stream").apply { isDaemon = true; start() }

    override fun close() {
        server.close()
        clients.forEach { runCatching { it.close() } }
    }

    companion object {
        const val SEGMENTS_TO_START = 3
        private const val SEGMENTS_LISTED = 6
        private val RANGE = Regex("range: *bytes=(\\d+)-(\\d*)", RegexOption.IGNORE_CASE)
        private const val IDLE_MILLIS = 30_000
        private val SAMPLE_RATES = listOf(96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050, 16_000)

        fun adtsHeader(size: Int, sampleRate: Int): ByteArray {
            val rate = SAMPLE_RATES.indexOf(sampleRate)
            val length = size + 7
            return byteArrayOf(
                0xFF.toByte(),
                0xF1.toByte(), // MPEG-4, no checksum
                (1 shl 6 or (rate shl 2)).toByte(), // AAC-LC
                (2 shl 6 or (length shr 11)).toByte(), // stereo
                (length shr 3).toByte(),
                (length and 7 shl 5 or 0x1F).toByte(),
                0xFC.toByte(),
            )
        }

        /** An ID3 tag with the segment's place in the stream. HLS needs one because AAC itself carries no time. */
        fun timestamp(frame: Long, sampleRate: Int): ByteArray {
            val owner = "com.apple.streaming.transportStreamTimestamp\u0000".toByteArray()
            val content = owner.size + 8
            val ticks = frame * 90_000 / sampleRate and 0x1_FFFF_FFFFL
            return ByteBuffer.allocate(20 + content)
                .put("ID3".toByteArray()).put(byteArrayOf(4, 0, 0)).putInt(content + 10)
                .put("PRIV".toByteArray()).putInt(content).putShort(0)
                .put(owner).putLong(ticks).array()
        }
    }
}
