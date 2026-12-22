package dev.atvremote.protocol.cast

import dev.atvremote.protocol.Log
import dev.atvremote.protocol.audio.AudioClock
import dev.atvremote.protocol.audio.AudioTimeline
import dev.atvremote.protocol.audio.Speaker
import dev.atvremote.protocol.audio.SpeakerSession
import dev.atvremote.protocol.audio.SpeakerTakenException
import dev.atvremote.protocol.cast.CastChannel.Companion.RECEIVER
import dev.atvremote.protocol.cast.CastChannel.Companion.RECEIVER_NAMESPACE
import dev.atvremote.protocol.crypto.Crypto
import dev.atvremote.protocol.hap.toHex
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.SocketTimeoutException
import kotlin.math.exp
import kotlin.random.Random

/** A Cast speaker, Cast TV or a speaker group made in the Google Home app. */
data class CastSpeaker(
    override val id: String,
    val host: String,
    val port: Int = 8009,
    val hasScreen: Boolean = false,
) : Speaker

/**
 * Playing to one Cast device with Cast Streaming, which is what mirroring uses.
 *
 * The device plays each frame a fixed time after it was recorded. It learns when
 * that was from sender reports, which pair a frame with a time on our clock.
 */
class CastSession internal constructor(
    private val target: CastSpeaker,
    private val clock: AudioClock,
    private val timeline: AudioTimeline,
    scope: CoroutineScope,
) : SpeakerSession {
    private class App(val session: String, val transport: String)
    private class Sent(val frame: Long, val bytes: ByteArray, var at: Long)

    private val channel = CastChannel(target.host, target.port, scope)
    private val ssrc = Random.nextInt(1, 50_000) // audio streams use the lower half
    private val key = Crypto.randomBytes(16)
    private val mask = Crypto.randomBytes(16)
    private val cipher = CastCipher(key, mask)
    private val firstSequence = Random.nextInt(0x10000)
    private var socket: DatagramSocket? = null
    private val launched = CompletableDeferred<App>()
    private val settled = CompletableDeferred<Unit>()
    private var earlierApp: String? = null
    @Volatile private var app: App? = null
    @Volatile private var failure: IOException? = null
    @Volatile private var heardAt = 0L

    // Used by the thread that sends the sound.
    private var firstPacket = -1L
    private var reportDue = 0L
    private var bytesSent = 0

    // Shared with the thread that listens.
    private val history = arrayOfNulls<Sent>(MAX_UNRECEIVED)
    @Volatile private var lastFrame = -1L
    @Volatile private var receivedFrame = -1L
    private val travel = Travel()
    @Volatile private var firstCorrected: Int? = null
    @Volatile private var speakerDelay = CastGroup.DELAY_MILLIS

    // ------------------------------------------------------------ joining

    override suspend fun open(volume: Double) {
        channel.onMessage = ::handle
        channel.onClosed = { failure = failure ?: IOException("The speaker hung up", it) }
        channel.open()
        // Left over from a dropped connection, or another phone's. It would keep its old stream.
        val status = channel.ask(RECEIVER, RECEIVER_NAMESPACE, mapOf("type" to "GET_STATUS"))
        applications(status).firstOrNull { it["appId"] == appId }?.let { old ->
            earlierApp = old["sessionId"] as? String
            channel.ask(RECEIVER, RECEIVER_NAMESPACE, mapOf("type" to "STOP", "sessionId" to earlierApp))
        }
        withContext(Dispatchers.IO) {
            channel.send(RECEIVER, RECEIVER_NAMESPACE, mapOf("type" to "LAUNCH", "appId" to appId, "requestId" to LAUNCH_ID))
        }
        // The answer can be a while: the speaker may have to load the app first.
        val opened = withTimeoutOrNull(LAUNCH_MS) { launched.await() } ?: throw SocketTimeoutException("The speaker did not start listening")
        app = opened
        setVolume(volume)
        channel.connectTo(opened.transport)
        val port = negotiate(opened)
        val udp = withContext(Dispatchers.IO) {
            DatagramSocket().also {
                socket = it
                it.connect(InetAddress.getByName(target.host), port)
            }
        }
        heardAt = System.nanoTime()
        Thread(::listen, "cast-feedback").apply { isDaemon = true }.start()
        // Players fix their timing on the first frame, so measure first, and send no sound until the
        // speaker has a corrected report.
        delay(SETTLE_MS)
        repeat(GREETINGS) {
            withContext(Dispatchers.IO) { report(udp, clock.now(), 0) }
            withTimeoutOrNull(GREETING_MS) { settled.await() }?.let { return }
        }
        throw SocketTimeoutException("The speaker did not answer the timing check")
    }

    private val appId get() = if (target.hasScreen) MIRRORING_APP else AUDIO_APP

    private suspend fun negotiate(app: App): Int {
        val answer = channel.ask(app.transport, STREAMING_NAMESPACE, mapOf(
            "type" to "OFFER",
            "offer" to mapOf(
                "castMode" to "mirroring",
                "supportedStreams" to listOf(mapOf(
                    "index" to 0,
                    "type" to "audio_source",
                    "codecName" to "opus",
                    "channels" to 2,
                    "bitRate" to CastGroup.BIT_RATE,
                    "timeBase" to "1/${CastGroup.SAMPLE_RATE}",
                    "rtpProfile" to "cast",
                    "rtpPayloadType" to CastPackets.PAYLOAD_TYPE,
                    "ssrc" to ssrc,
                    "targetDelay" to CastGroup.DELAY_MILLIS,
                    "aesKey" to key.toHex(),
                    "aesIvMask" to mask.toHex(),
                    "receiverRtcpEventLog" to false,
                )),
            ),
        ), idKey = "seqNum")
        val accepted = answer.body["answer"] as? Map<*, *>
        if (answer.body["result"] != "ok" || accepted == null) throw IOException("The speaker refused the sound")
        return (accepted["udpPort"] as? Long)?.toInt()?.takeIf { it in 1..0xFFFF } ?: throw IOException("The speaker gave no audio port")
    }

    private fun applications(message: CastMessage): List<Map<*, *>> =
        ((message.body["status"] as? Map<*, *>)?.get("applications") as? List<*>).orEmpty().filterIsInstance<Map<*, *>>()

    private fun handle(message: CastMessage) {
        when (message.type) {
            "RECEIVER_STATUS" -> {
                val running = applications(message)
                val ours = app
                if (ours != null) {
                    if (running.none { it["sessionId"] == ours.session }) failure = SpeakerTakenException()
                    return
                }
                val started = running.firstOrNull { it["appId"] == appId && it["sessionId"] != earlierApp } ?: return
                launched.complete(App(started["sessionId"] as? String ?: return, started["transportId"] as? String ?: return))
            }
            "LAUNCH_ERROR" -> launched.completeExceptionally(IOException("The speaker could not start listening"))
        }
    }

    // ------------------------------------------------------------ sending

    /** Sends one packet of sound. The first one sent becomes the stream's frame zero. */
    internal fun send(packet: Long, firstSample: Long, opus: ByteArray) {
        val udp = socket ?: return
        if (firstPacket < 0) firstPacket = packet
        val frame = packet - firstPacket
        // The speaker stops taking frames at this point, and nothing in the stream can restart it.
        if (frame - receivedFrame > MAX_UNRECEIVED) {
            failure = failure ?: IOException("The speaker stopped receiving")
            return
        }
        val now = clock.now()
        if (now >= reportDue) {
            reportDue = now + REPORT_NANOS
            report(udp, now, frame)
        }
        val bytes = CastPackets.audio(
            frame, (firstSequence + frame).toInt(), timeline.rtpTime(firstSample), ssrc, cipher.apply(frame, opus),
        )
        synchronized(history) { history[(frame % MAX_UNRECEIVED).toInt()] = Sent(frame, bytes, now) }
        lastFrame = frame
        bytesSent += opus.size
        udp.trySend(bytes)
    }

    /**
     * A speaker assumes that a report arrives the moment it is sent, so one on
     * slow Wi-Fi would play late by however long that took. The report names the
     * frame that will be current when it arrives. One that plays with a delay
     * of its own is moved by the difference.
     */
    private fun report(udp: DatagramSocket, now: Long, frames: Long) {
        val early = (CastGroup.DELAY_MILLIS - speakerDelay) * 1_000_000L
        val current = timeline.frameAt(now + travel.nanos - early)
        val ntp = AudioClock.toNtp(now)
        if (travel.known && firstCorrected == null) firstCorrected = middle(ntp)
        udp.trySend(CastPackets.senderReport(ssrc, ntp, timeline.rtpTime(current), frames.toInt(), bytesSent))
    }

    /** One speaker being unreachable is found out by [keepAlive], and must not hold up the rest. */
    private fun DatagramSocket.trySend(bytes: ByteArray) {
        runCatching { send(DatagramPacket(bytes, bytes.size)) }
    }

    // ---------------------------------------------------------- listening

    /** The part of an NTP time that speakers send back, in 1/65536 seconds. */
    private fun middle(ntp: Long) = (ntp ushr 16).toInt()

    private fun listen() {
        val udp = socket ?: return
        val buffer = ByteArray(2048)
        while (!udp.isClosed) {
            try {
                val packet = DatagramPacket(buffer, buffer.size)
                udp.receive(packet)
                val now = clock.now()
                val feedback = CastPackets.feedback(packet.data, packet.length, ssrc) ?: continue
                heardAt = System.nanoTime()
                feedback.delayMillis?.let { speakerDelay = it }
                if (feedback.lastReport != null && feedback.sinceLastReport != null) {
                    travel.add((middle(AudioClock.toNtp(now)) - feedback.lastReport - feedback.sinceLastReport) * 1_000_000_000L / 65_536, now)
                    firstCorrected?.let { if (feedback.lastReport - it >= 0) settled.complete(Unit) }
                }
                val received = CastPackets.expand(feedback.received ?: continue, lastFrame)
                if (received > receivedFrame) receivedFrame = received
                feedback.missing.forEach { resend(udp, CastPackets.expand(it, received + 256), now) }
            } catch (e: Exception) {
                // An unreachable port is reported here too. Silence is what counts, not this.
                if (udp.isClosed) return
                Log.d { "speaker packet ignored: $e" }
            }
        }
    }

    /** Speakers ask again until a frame arrives, so one that is probably on its way is not repeated. */
    private fun resend(udp: DatagramSocket, frame: Long, now: Long) {
        val sent = synchronized(history) {
            history[(frame % MAX_UNRECEIVED).toInt()]?.takeIf { it.frame == frame && now - it.at > travel.nanos * 2 + RESEND_NANOS }
                ?.also { it.at = now }
        } ?: return
        udp.trySend(sent.bytes)
    }

    // ------------------------------------------------------------ control

    override suspend fun setVolume(level: Double) {
        channel.ask(RECEIVER, RECEIVER_NAMESPACE, mapOf("type" to "SET_VOLUME", "volume" to mapOf("level" to level.coerceIn(0.0, 1.0))))
    }

    override suspend fun keepAlive() {
        failure?.let { throw it }
        if (System.nanoTime() - heardAt > SILENCE_NANOS) throw IOException("The speaker stopped answering")
    }

    override suspend fun stop() {
        app?.let { ours ->
            if (failure == null) runCatching {
                channel.ask(RECEIVER, RECEIVER_NAMESPACE, mapOf("type" to "STOP", "sessionId" to ours.session))
            }
        }
        close()
    }

    override fun close() {
        socket?.close()
        channel.close()
    }

    private companion object {
        const val AUDIO_APP = "85CDB22F"
        const val MIRRORING_APP = "0F5096E8"
        const val STREAMING_NAMESPACE = "urn:x-cast:com.google.cast.webrtc"

        /** Any number that [CastChannel.ask] is not using. */
        const val LAUNCH_ID = 1_000_000_000
        const val LAUNCH_MS = 20_000L
        const val SETTLE_MS = 300L
        const val GREETINGS = 50
        const val GREETING_MS = 60L

        /** How many frames a speaker keeps, counting from the first one it is missing. */
        const val MAX_UNRECEIVED = 120
        const val REPORT_NANOS = 500_000_000L
        const val RESEND_NANOS = 10_000_000L
        const val SILENCE_NANOS = 6_000_000_000L
    }
}

/**
 * How late the speaker takes our reports to be, worked out from round trips.
 *
 * The speaker averages its side slowly, starting from the first report, so one
 * slow start stays with it for half a minute. This averages in the same way,
 * because what matters is to cancel the speaker's error, not to know the network.
 */
internal class Travel {
    private class Sample(val roundTrip: Long, val at: Long)

    private val early = ArrayList<Sample>()
    private var shortest = Long.MAX_VALUE
    private var last = 0L
    @Volatile var nanos = 0L
        private set
    @Volatile var known = false
        private set

    fun add(roundTrip: Long, now: Long) {
        if (roundTrip !in 0..MAX_ROUND_TRIP) return
        val sample = Sample(roundTrip, now)
        shortest = minOf(shortest, roundTrip)
        if (early.size < EARLY) {
            early += sample
            // The first ones are weighed again whenever there is a better idea of a normal round trip.
            early.forEachIndexed { i, it -> average(it, first = i == 0) }
        } else average(sample, first = false)
        if (early.size >= ENOUGH) known = true
    }

    private fun average(sample: Sample, first: Boolean) {
        val weight = if (first) 1.0 else 1 - exp((last - sample.at) / AVERAGED_OVER)
        last = sample.at
        nanos += ((oneWay(sample.roundTrip) - nanos) * weight).toLong()
    }

    /** Ordinary unevenness happens in both directions. A long wait is the speaker being slow to pick up. */
    private fun oneWay(roundTrip: Long): Long =
        roundTrip / 2 + ((roundTrip - shortest - ORDINARY) / 2).coerceAtLeast(0)

    private companion object {
        const val EARLY = 30
        const val ENOUGH = 5
        const val ORDINARY = 10_000_000L
        const val MAX_ROUND_TRIP = 1_000_000_000L
        const val AVERAGED_OVER = 30e9
    }
}
