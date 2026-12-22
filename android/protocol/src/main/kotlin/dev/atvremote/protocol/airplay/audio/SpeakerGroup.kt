package dev.atvremote.protocol.airplay.audio

import dev.atvremote.protocol.Log
import dev.atvremote.protocol.audio.AudioClock
import dev.atvremote.protocol.audio.PcmFeed
import dev.atvremote.protocol.audio.SpeakerState
import dev.atvremote.protocol.crypto.ChaChaCipher
import dev.atvremote.protocol.crypto.Crypto
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.locks.LockSupport
import kotlin.random.Random

/**
 * Plays one stream of sound on several AirPlay speakers in time with each other.
 *
 * Every packet says which frame it holds, every speaker is told when that frame
 * is due on a clock they all share, and packets go out nearly two seconds early.
 * The network can then be uneven without anyone hearing it. Speakers can join,
 * leave or fail at any point without touching the others.
 */
class SpeakerGroup(
    private val scope: CoroutineScope,
    private val feed: PcmFeed = feed(),
    private val clock: AudioClock = AudioClock(),
    private val deviceName: String = "Android",
    private val onSenderThread: () -> Unit = {},
) {
    private val key = Crypto.randomBytes(32)
    private val cipher = ChaChaCipher(key, key)
    private val ssrc = Random.nextInt()
    private val firstSequence = Random.nextInt(0x10000)
    private val timeline = AudioTimeline(clock.now() + LEAD_NANOS, Random.nextInt())

    private val audio = DatagramSocket()
    private val control = DatagramSocket()
    private val timing = DatagramSocket()

    private val members = ConcurrentHashMap<String, Member>()
    private val history = PacketHistory(HISTORY_PACKETS)
    @Volatile private var running = false
    @Volatile private var nextPacket = 0L

    private val _states = MutableStateFlow<Map<String, SpeakerState>>(emptyMap())
    val states: StateFlow<Map<String, SpeakerState>> = _states.asStateFlow()

    private class Member(val target: SpeakerTarget, @Volatile var volume: Double) {
        lateinit var job: Job
        @Volatile var session: SpeakerSession? = null
        @Volatile var needsStart = true
    }

    fun start() {
        check(!running) { "already started" }
        running = true
        thread("speaker-clock", ::answerTiming)
        thread("speaker-resend", ::answerResends)
        thread("speaker-audio") {
            onSenderThread()
            sendAudio()
        }
    }

    /** Starts playing to a speaker, now or partway through. */
    fun add(target: SpeakerTarget, volume: Double) {
        val member = Member(target, volume)
        if (members.putIfAbsent(target.id, member) != null) return
        setState(target.id, SpeakerState.Connecting)
        member.job = scope.launch(Dispatchers.IO) { keepPlaying(member) }
    }

    suspend fun remove(id: String) {
        val member = members.remove(id) ?: return
        member.job.cancelAndJoin()
        _states.update { it - id }
    }

    suspend fun setVolume(id: String, level: Double) {
        val member = members[id] ?: return
        member.volume = level
        withContext(Dispatchers.IO) { runCatching { member.session?.setVolume(level) } }
    }

    suspend fun stop() {
        members.keys.toList().forEach { remove(it) }
        running = false
        audio.close()
        control.close()
        timing.close()
    }

    private suspend fun keepPlaying(member: Member) {
        var retry = RETRY_MILLIS
        while (true) {
            val target = member.target
            val session = if (target.airPlay2) AirPlay2Session(target, scope, deviceName) else ClassicSession(target)
            try {
                val packet = nextPacket
                session.open(
                    StreamPorts(control.localPort, timing.localPort, key),
                    sequence(packet), timeline.rtpTime(packet * FRAMES), member.volume,
                )
                member.needsStart = true
                member.session = session
                setState(target.id, SpeakerState.Playing)
                retry = RETRY_MILLIS
                while (true) {
                    delay(KEEP_ALIVE_MILLIS)
                    session.keepAlive()
                }
            } catch (e: CancellationException) {
                member.session = null
                withContext(NonCancellable) { session.stop() }
                throw e
            } catch (e: Exception) {
                member.session = null
                session.close()
                Log.d { "speaker lost: $e" }
                setState(target.id, SpeakerState.Lost(e.message ?: e.javaClass.simpleName))
            }
            delay(retry)
            retry = (retry * 2).coerceAtMost(MAX_RETRY_MILLIS)
            setState(target.id, SpeakerState.Connecting)
        }
    }

    private fun setState(id: String, state: SpeakerState) =
        _states.update { if (members.containsKey(id)) it + (id to state) else it }

    // ------------------------------------------------------------ sending

    private fun sequence(packet: Long): Int = ((firstSequence + packet) and 0xFFFF).toInt()

    private fun sendAudio() {
        var lastSync = Long.MIN_VALUE / 2
        while (running) {
            val packet = nextPacket
            val frame = packet * FRAMES
            val wait = timeline.timeOf(frame) - LEAD_NANOS - clock.now()
            if (wait > 0) {
                LockSupport.parkNanos(wait)
                continue
            }
            val sound = AlacFrame.encode(feed.read())
            val header = RtpPackets.audioHeader(sequence(packet), timeline.rtpTime(frame), ssrc, first = false)
            val clear = header + sound
            val encrypted = RtpPackets.encrypt(header, sound, cipher, packet)
            history.put(sequence(packet), clear, encrypted)

            val syncDue = clock.now() - lastSync >= AudioClock.NANOS
            if (syncDue) lastSync = clock.now()
            for (member in members.values) {
                val session = member.session ?: continue
                val first = member.needsStart
                if (first || syncDue) {
                    val now = clock.now()
                    val playing = timeline.rtpTime(timeline.frameAt(now) + AudioTimeline.RECEIVER_LATENCY)
                    send(control, RtpPackets.sync(playing, now, timeline.rtpTime(frame), first), session, session.controlPort)
                }
                val bytes = if (session.encrypted) encrypted else clear
                send(audio, if (first) bytes.clone().also { it[1] = (it[1].toInt() or 0x80).toByte() } else bytes, session, session.audioPort)
                member.needsStart = false
            }
            nextPacket = packet + 1
        }
    }

    /** One speaker being unreachable is found out by its keep-alive, and must not hold up the rest. */
    private fun send(socket: DatagramSocket, bytes: ByteArray, session: SpeakerSession, port: Int) {
        runCatching { socket.send(DatagramPacket(bytes, bytes.size, session.address, port)) }
    }

    // ---------------------------------------------------------- answering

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

    private fun sessionAt(address: InetAddress, port: Int): SpeakerSession? {
        val here = members.values.mapNotNull { it.session }.filter { it.address == address }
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

    private fun thread(name: String, body: () -> Unit) =
        Thread(body, name).apply { isDaemon = true; priority = Thread.MAX_PRIORITY }.start()

    companion object {
        /** A buffer in the form these speakers take: 44.1 kHz, 16-bit stereo. */
        fun feed() = PcmFeed(AudioTimeline.SAMPLE_RATE, AudioTimeline.FRAMES_PER_PACKET)

        private const val FRAMES = AudioTimeline.FRAMES_PER_PACKET.toLong()

        /** How early packets are sent. Receivers are only promised to hold two seconds. */
        private const val LEAD_NANOS = 1_900_000_000L
        private const val HISTORY_PACKETS = 512
        private const val KEEP_ALIVE_MILLIS = 2_000L
        private const val RETRY_MILLIS = 2_000L
        private const val MAX_RETRY_MILLIS = 30_000L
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
