package dev.atvremote.protocol.airplay.audio

import dev.atvremote.protocol.Log
import dev.atvremote.protocol.audio.AudioClock
import dev.atvremote.protocol.audio.PcmFeed
import dev.atvremote.protocol.audio.SpeakerGroup
import dev.atvremote.protocol.crypto.ChaChaCipher
import dev.atvremote.protocol.crypto.Crypto
import kotlinx.coroutines.CoroutineScope
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import kotlin.random.Random

/** What AirPlay speakers are sent: ALAC, 44.1 kHz, 16-bit stereo. */
internal object AirPlayFormat {
    const val SAMPLE_RATE = 44_100
    const val FRAMES_PER_PACKET = 352
    const val BYTES_PER_FRAME = 4
    const val PACKET_BYTES = FRAMES_PER_PACKET * BYTES_PER_FRAME

    /** Receivers play this many frames later than the sync packet says. */
    const val RECEIVER_LATENCY = 11_025
}

/** AirPlay speakers playing in time with each other. Its timeline says when frames leave the speakers. */
class AirPlayGroup(
    private val scope: CoroutineScope,
    clock: AudioClock = AudioClock(),
    private val deviceName: String = "Android",
    onSenderThread: () -> Unit = {},
) : SpeakerGroup<AirPlaySpeaker, AirPlaySession>(
    scope, PcmFeed(AirPlayFormat.SAMPLE_RATE, AirPlayFormat.FRAMES_PER_PACKET), clock, LEAD_NANOS, onSenderThread,
) {
    private val key = Crypto.randomBytes(32)
    private val cipher = ChaChaCipher(key, key)
    private val ssrc = Random.nextInt()
    private val firstSequence = Random.nextInt(0x10000)
    private var lastSync = Long.MIN_VALUE / 2

    private val audio = DatagramSocket()
    private val control = DatagramSocket()
    private val timing = DatagramSocket()
    private val history = PacketHistory(HISTORY_PACKETS)

    override fun session(target: AirPlaySpeaker): AirPlaySession {
        val join = {
            val packet = nextPacket
            StreamStart(control.localPort, timing.localPort, key, sequence(packet), timeline.rtpTime(firstFrameOf(packet)))
        }
        return if (target.airPlay2) AirPlay2Session(target, join, scope, deviceName) else ClassicSession(target, join)
    }

    override fun onStart() {
        thread("speaker-clock", ::answerTiming)
        thread("speaker-resend", ::answerResends)
    }

    override fun onStop() {
        audio.close()
        control.close()
        timing.close()
    }

    private fun sequence(packet: Long): Int = ((firstSequence + packet) and 0xFFFF).toInt()

    override fun send(packet: Long, pcm: ByteArray) {
        val frame = firstFrameOf(packet)
        val sound = AlacFrame.encode(pcm)
        val header = RtpPackets.audioHeader(sequence(packet), timeline.rtpTime(frame), ssrc, first = false)
        val clear = header + sound
        val encrypted = RtpPackets.encrypt(header, sound, cipher, packet)
        history.put(sequence(packet), clear, encrypted)

        val syncDue = clock.now() - lastSync >= AudioClock.NANOS
        if (syncDue) lastSync = clock.now()
        for (session in sessions) {
            val first = session.needsStart
            if (first || syncDue) {
                val now = clock.now()
                val playing = timeline.rtpTime(timeline.frameAt(now) + AirPlayFormat.RECEIVER_LATENCY)
                send(control, RtpPackets.sync(playing, now, timeline.rtpTime(frame), first), session, session.controlPort)
            }
            val bytes = if (session.encrypted) encrypted else clear
            send(audio, if (first) bytes.clone().also { it[1] = (it[1].toInt() or 0x80).toByte() } else bytes, session, session.audioPort)
            session.needsStart = false
        }
    }

    /** One speaker being unreachable is found out by its keep-alive, and must not hold up the rest. */
    private fun send(socket: DatagramSocket, bytes: ByteArray, session: AirPlaySession, port: Int) {
        runCatching { socket.send(DatagramPacket(bytes, bytes.size, session.address, port)) }
    }

    private fun answerTiming() = receive(timing) { packet, received ->
        RtpPackets.timingResponse(packet.data, packet.length, received, clock.now())
            ?.let { timing.send(DatagramPacket(it, it.size, packet.socketAddress)) }
    }

    private fun answerResends() = receive(control) { packet, _ ->
        val (first, count) = RtpPackets.resendRequest(packet.data, packet.length) ?: return@receive
        val session = sessionAt(packet.address, packet.port) ?: return@receive
        repeat(count.coerceAtMost(HISTORY_PACKETS)) { i ->
            val lost = history.get((first + i) and 0xFFFF, session.encrypted) ?: return@repeat
            val response = RtpPackets.resendResponse(lost)
            control.send(DatagramPacket(response, response.size, packet.address, session.controlPort))
        }
    }

    private fun sessionAt(address: InetAddress, port: Int): AirPlaySession? {
        val here = sessions.filter { it.address == address }
        return here.firstOrNull { it.controlPort == port } ?: here.firstOrNull()
    }

    private fun receive(socket: DatagramSocket, handle: (DatagramPacket, Long) -> Unit) {
        val buffer = ByteArray(256)
        while (running) {
            val packet = DatagramPacket(buffer, buffer.size)
            try {
                socket.receive(packet)
                handle(packet, clock.now())
            } catch (e: Exception) {
                if (socket.isClosed) return
                Log.d { "speaker packet ignored: $e" }
            }
        }
    }

    private companion object {
        /** How early packets are sent. Receivers are only promised to hold two seconds. */
        const val LEAD_NANOS = 1_900_000_000L
        const val HISTORY_PACKETS = 512
    }
}

/** Recent packets, kept in case a speaker missed one. */
internal class PacketHistory(private val capacity: Int) {
    private class Entry(val sequence: Int, val clear: ByteArray, val encrypted: ByteArray)

    private val entries = arrayOfNulls<Entry>(capacity)

    init {
        require(0x10000 % capacity == 0) { "sequence numbers must wrap onto the same slots" }
    }

    @Synchronized
    fun put(sequence: Int, clear: ByteArray, encrypted: ByteArray) {
        entries[sequence % capacity] = Entry(sequence, clear, encrypted)
    }

    @Synchronized
    fun get(sequence: Int, encrypted: Boolean): ByteArray? =
        entries[sequence % capacity]?.takeIf { it.sequence == sequence }?.let { if (encrypted) it.encrypted else it.clear }
}
