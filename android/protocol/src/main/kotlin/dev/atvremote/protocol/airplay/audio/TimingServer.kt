package dev.atvremote.protocol.airplay.audio

import dev.atvremote.protocol.Log
import dev.atvremote.protocol.audio.AudioClock
import java.net.DatagramPacket
import java.net.DatagramSocket

/** Tells receivers what time it is on [clock] when they ask. */
internal class TimingServer(private val clock: AudioClock) : AutoCloseable {
    private val socket = DatagramSocket()
    val port: Int get() = socket.localPort

    /** Runs until [close]. */
    fun answer() = socket.receiveAll { packet ->
        RtpPackets.timingResponse(packet.data, packet.length, clock.now(), clock.now())
            ?.let { socket.send(DatagramPacket(it, it.size, packet.socketAddress)) }
    }

    override fun close() = socket.close()
}

/** Hands every packet to [handle] until the socket is closed. A bad packet is skipped. */
internal fun DatagramSocket.receiveAll(handle: (DatagramPacket) -> Unit) {
    val buffer = ByteArray(256)
    while (true) {
        val packet = DatagramPacket(buffer, buffer.size)
        try {
            receive(packet)
            handle(packet)
        } catch (e: Exception) {
            if (isClosed) return
            Log.d { "speaker packet ignored: $e" }
        }
    }
}
