package dev.atvremote.protocol.cast

import dev.atvremote.protocol.audio.AudioClock
import dev.atvremote.protocol.hap.fromHex
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList

/** The receiving end of Cast Streaming: it collects frames, says what is missing and answers timing reports. */
class FakeCastStream(val app: String, val session: String) : AutoCloseable {
    class Report(val clockNanos: Long, val rtpTime: Int)

    private val socket = DatagramSocket(0, InetAddress.getLoopbackAddress())
    lateinit var offer: Map<*, *>
        private set

    /** Decrypted, by RTP time. */
    val frames = ConcurrentHashMap<Int, ByteArray>()
    val reports = CopyOnWriteArrayList<Report>()
    val reportsBeforeSound = CopyOnWriteArrayList<Long>()

    /** Frame numbers to lose the first time they arrive. */
    val lose = ConcurrentHashMap.newKeySet<Int>()
    val lost = CopyOnWriteArrayList<Int>()
    @Volatile var silent = false

    private val got = sortedSetOf<Int>()

    fun accept(offer: Map<*, *>): Int {
        this.offer = offer
        Thread { runCatching { listen() } }.apply { isDaemon = true }.start()
        return socket.localPort
    }

    private fun listen() {
        val cipher = CastCipher((offer["aesKey"] as String).fromHex(), (offer["aesIvMask"] as String).fromHex())
        val buffer = ByteArray(2048)
        while (true) {
            val packet = DatagramPacket(buffer, buffer.size)
            socket.receive(packet)
            if (silent) continue
            val data = ByteBuffer.wrap(packet.data, 0, packet.length)
            if (data.get(1).toInt() and 0xFF == 200) {
                reports += Report(AudioClock.fromNtp(data.getLong(8)), data.getInt(16))
                reply(packet, (data.getLong(8) ushr 16).toInt())
                continue
            }
            val frame = data.get(13).toInt() and 0xFF
            if (lose.remove(frame)) { lost += frame; continue }
            check(data.get(1).toInt() and 0x7F == 127 && data.getInt(8).toLong() == offer["ssrc"])
            if (frames.size < 200) frames[data.getInt(4)] = cipher.apply(frame.toLong(), packet.data.copyOfRange(19, packet.length))
            got += frame
            if (frame == 0) reportsBeforeSound += reports.size.toLong()
            if (lost.isNotEmpty()) reply(packet, 0)
        }
    }

    private fun reply(to: DatagramPacket, report: Int) {
        val missing = got.lastOrNull()?.let { (0..it) - got } ?: emptyList()
        val received = (missing.firstOrNull() ?: ((got.lastOrNull() ?: -1) + 1)) - 1
        val out = ByteBuffer.allocate(32 + 20 + missing.size * 4)
        out.put(0x81.toByte()).put(201.toByte()).putShort(7).putInt(99).putInt((offer["ssrc"] as Long).toInt())
            .putInt(0).putInt(0).putInt(0).putInt(report).putInt(0)
        out.put(0x8F.toByte()).put(206.toByte()).putShort((4 + missing.size).toShort()).putInt(99).putInt((offer["ssrc"] as Long).toInt())
            .putInt(0x43415354).put(received.toByte()).put(missing.size.toByte()).putShort((offer["targetDelay"] as Long).toShort())
        missing.forEach { out.put(it.toByte()).putShort(0xFFFF.toShort()).put(0) }
        socket.send(DatagramPacket(out.array(), out.capacity(), to.socketAddress))
    }

    override fun close() = socket.close()
}
