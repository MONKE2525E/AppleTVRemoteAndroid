package dev.atvremote.protocol.airplay.audio

import dev.atvremote.protocol.Log
import dev.atvremote.protocol.airplay.AirPlayAuth
import dev.atvremote.protocol.airplay.AirPlayConnection
import dev.atvremote.protocol.airplay.EventChannel
import dev.atvremote.protocol.airplay.HttpResponse
import dev.atvremote.protocol.audio.Speaker
import dev.atvremote.protocol.audio.SpeakerLockedException
import dev.atvremote.protocol.audio.SpeakerSession
import dev.atvremote.protocol.audio.SpeakerSlowException
import dev.atvremote.protocol.hap.Credentials
import dev.atvremote.protocol.hap.HapCodeRequiredException
import dev.atvremote.protocol.hap.HapException
import dev.atvremote.protocol.hap.SessionKeyDeriver
import dev.atvremote.protocol.plist.BinaryPlist
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.IOException
import java.net.ConnectException
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.util.UUID

/** Where to reach a speaker, and how. */
data class AirPlaySpeaker(
    override val id: String,
    val host: String,
    val port: Int = 7000,
    val credentials: Credentials? = null,
    /** False for a receiver that only speaks the original AirPlay. */
    val airPlay2: Boolean = true,
) : Speaker

/** What the group shares with a speaker when it joins. */
internal class StreamStart(val controlPort: Int, val timingPort: Int, val key: ByteArray, val sequence: Int, val rtpTime: Int)

/**
 * The control side of playing to one speaker: it asks for the stream, sets the
 * volume and keeps the session alive. The sound itself is sent by [AirPlayGroup].
 */
abstract class AirPlaySession internal constructor(protected val target: AirPlaySpeaker, private val join: suspend () -> StreamStart) : SpeakerSession {
    internal val connection = AirPlayConnection(target.host, target.port)
    private val requests = Mutex()

    internal abstract val encrypted: Boolean
    lateinit var address: InetAddress
        private set
    var audioPort = 0
        protected set
    var controlPort = 0
        protected set

    /** True until the stream's first packet has been sent. */
    @Volatile internal var needsStart = true

    override suspend fun open(volume: Double) {
        connection.connect()
        address = InetAddress.getByName(target.host)
        // Getting ready includes comparing clocks a few times, which a slow network stretches.
        connection.setReplyTimeout(SETUP_TIMEOUT_MILLIS)
        start(join())
        setVolume(volume)
        connection.setReplyTimeout(REPLY_TIMEOUT_MILLIS)
    }

    /** Runs the steps after the speaker's first answers, so running out of time means slow and not absent. */
    protected suspend fun <T> afterFirstAnswer(steps: suspend () -> T): T = try {
        steps()
    } catch (e: SocketTimeoutException) {
        throw SpeakerSlowException(e)
    }

    internal abstract suspend fun start(at: StreamStart)

    internal suspend fun request(
        method: String,
        headers: Map<String, Any> = emptyMap(),
        body: ByteArray? = null,
        contentType: String? = null,
        uri: String? = null,
        protocol: String = "RTSP/1.0",
    ): HttpResponse = requests.withLock { connection.exchange(method, uri, protocol, headers = headers, body = body, contentType = contentType) }

    internal fun HttpResponse.orFail(step: String): HttpResponse =
        if (isSuccess) this else throw IOException("$step refused: $code $message")

    /** AirPlay counts down from 0 dB, and -144 means mute. */
    override suspend fun setVolume(level: Double) {
        val decibels = if (level <= 0) -144.0 else -30.0 + 30.0 * level.coerceAtMost(1.0)
        request("SET_PARAMETER", body = "volume: $decibels\r\n".toByteArray(), contentType = "text/parameters")
    }

    /** Receivers end a session that stops sending this. */
    override suspend fun keepAlive() {
        requests.withLock { connection.post("/feedback") }
    }

    override suspend fun stop() {
        runCatching { teardown() }
        close()
    }

    protected abstract suspend fun teardown()

    override fun interrupt() = close()

    override fun close() = connection.close()

    private companion object {
        const val SETUP_TIMEOUT_MILLIS = 15_000
        const val REPLY_TIMEOUT_MILLIS = 5_000
    }
}

/** Signing in and the session around a stream, which is the same whatever is played in it. */
internal abstract class AirPlay2Base(
    target: AirPlaySpeaker,
    join: suspend () -> StreamStart,
    private val scope: CoroutineScope,
    private val deviceName: String,
) : AirPlaySession(target, join) {
    override val encrypted = true
    private var events: EventChannel? = null
    protected val sessionUuid = UUID.randomUUID().toString().uppercase()

    override suspend fun start(at: StreamStart) {
        val keys = signIn()
        afterFirstAnswer {
            startSession(at.timingPort, keys)
            startStream(at)
        }
    }

    protected abstract suspend fun startStream(at: StreamStart)

    /** Something the receiver said by itself, as a property list. */
    protected open fun onEvent(message: ByteArray) = Unit

    private suspend fun signIn(): SessionKeyDeriver {
        val credentials = target.credentials
        return try {
            if (credentials == null) AirPlayAuth.transient(connection) else AirPlayAuth.verify(connection, credentials)
        } catch (e: HapException) {
            // A pairing it no longer accepts was removed on its side, so it needs a new code too.
            throw if (credentials != null || e is HapCodeRequiredException) SpeakerLockedException(e) else e
        }
    }

    private suspend fun startSession(timingPort: Int, keys: SessionKeyDeriver) {
        val session = setup(
            linkedMapOf<Any?, Any?>(
                "deviceID" to DEVICE_ID,
                "macAddress" to DEVICE_ID,
                "sessionUUID" to sessionUuid,
                "timingPort" to timingPort,
                "timingProtocol" to "NTP",
                "isMultiSelectAirPlay" to true,
                "groupContainsGroupLeader" to false,
                "senderSupportsRelay" to false,
                "statsCollectionEnabled" to false,
                "model" to "iPhone14,3",
                "name" to deviceName,
                "osName" to "iPhone OS",
                "osVersion" to "16.5",
                "osBuildVersion" to "20F66",
                "sourceVersion" to "690.7.1",
            ),
            "Session",
        )
        val eventPort = (session["eventPort"] as? Long)?.toInt()
            ?: throw IOException("The speaker does not accept audio timed by NTP")
        val (output, input) = keys.encryptionKeys(
            AirPlayAuth.EVENTS_SALT, AirPlayAuth.EVENTS_READ_INFO, AirPlayAuth.EVENTS_WRITE_INFO,
        )
        events = connectEvents(EventChannel(target.host, eventPort, output, input, scope, ::onEvent))
        request("RECORD").orFail("RECORD")
    }

    /** Some receivers answer SETUP a moment before the event port is open. */
    private suspend fun connectEvents(channel: EventChannel): EventChannel {
        repeat(4) {
            try {
                channel.connect()
                return channel
            } catch (e: ConnectException) {
                Log.d { "event port not open yet: $e" }
                delay(500)
            }
        }
        channel.connect()
        return channel
    }

    protected suspend fun setup(body: Map<Any?, Any?>, step: String): Map<*, *> {
        val response = request(
            "SETUP", body = BinaryPlist.write(body), contentType = AirPlayConnection.BPLIST_CONTENT_TYPE,
        ).orFail("$step SETUP")
        return BinaryPlist.read(response.body) as? Map<*, *> ?: throw IOException("$step SETUP gave no answer")
    }

    override suspend fun teardown() {
        request(
            "TEARDOWN", body = BinaryPlist.write(emptyMap<Any?, Any?>()),
            contentType = AirPlayConnection.BPLIST_CONTENT_TYPE,
        )
    }

    override fun close() {
        events?.close()
        super.close()
    }

    protected companion object {
        const val DEVICE_ID = "AA:BB:CC:DD:EE:FF"
    }
}

/**
 * AirPlay 2 realtime audio, timed by NTP.
 *
 * AirPlay 2 can also be timed by PTP, but that needs UDP ports 319 and 320,
 * which Android keeps from apps. HomePods and Apple TVs take NTP. Some other
 * makes only take PTP and refuse this session at the first SETUP.
 */
internal class AirPlay2Session(
    target: AirPlaySpeaker,
    join: suspend () -> StreamStart,
    scope: CoroutineScope,
    deviceName: String,
) : AirPlay2Base(target, join, scope, deviceName) {
    override suspend fun startStream(at: StreamStart) {
        val stream = (setup(
            linkedMapOf(
                "streams" to listOf(
                    linkedMapOf<Any?, Any?>(
                        "type" to 0x60, // realtime
                        "audioFormat" to 0x40000, // ALAC, 44.1 kHz, 16 bit, stereo
                        "ct" to 2, // ALAC
                        "sr" to AirPlayFormat.SAMPLE_RATE,
                        "spf" to AirPlayFormat.FRAMES_PER_PACKET,
                        "audioMode" to "default",
                        "isMedia" to true,
                        "controlPort" to at.controlPort,
                        "latencyMin" to AirPlayFormat.RECEIVER_LATENCY,
                        "latencyMax" to 88_200,
                        "shk" to at.key,
                        "supportsDynamicStreamID" to false,
                        "streamConnectionID" to connection.sessionId,
                    ),
                ),
            ),
            "Stream",
        )["streams"] as? List<*>)?.firstOrNull() as? Map<*, *> ?: throw IOException("The speaker opened no stream")
        audioPort = (stream["dataPort"] as? Long)?.toInt() ?: throw IOException("The speaker gave no audio port")
        controlPort = (stream["controlPort"] as? Long)?.toInt() ?: throw IOException("The speaker gave no control port")
    }
}

/** The original AirPlay, for receivers that predate AirPlay 2. */
internal class ClassicSession(target: AirPlaySpeaker, join: suspend () -> StreamStart) : AirPlaySession(target, join) {
    override val encrypted = false
    private var session = "1"

    override suspend fun start(at: StreamStart) {
        val ip = if (':' in connection.localIp) "IP6" else "IP4"
        val sdp = listOf(
            "v=0",
            "o=iTunes ${connection.sessionId} 0 IN $ip ${connection.localIp}",
            "s=iTunes",
            "c=IN $ip ${target.host}",
            "t=0 0",
            "m=audio 0 RTP/AVP 96",
            "a=rtpmap:96 AppleLossless",
            "a=fmtp:96 ${AirPlayFormat.FRAMES_PER_PACKET} 0 16 40 10 14 2 255 0 0 ${AirPlayFormat.SAMPLE_RATE}",
        ).joinToString("\r\n", postfix = "\r\n")
        request("ANNOUNCE", body = sdp.toByteArray(), contentType = "application/sdp").orFail("ANNOUNCE")
        afterFirstAnswer { startStream(at) }
    }

    private suspend fun startStream(at: StreamStart) {
        val setup = request(
            "SETUP",
            mapOf(
                "Transport" to "RTP/AVP/UDP;unicast;interleaved=0-1;mode=record;" +
                    "control_port=${at.controlPort};timing_port=${at.timingPort}",
            ),
        ).orFail("SETUP")
        fun header(name: String) = setup.headers.entries.firstOrNull { it.key.equals(name, true) }?.value
        val transport = header("Transport").orEmpty().split(';').mapNotNull {
            it.split('=', limit = 2).takeIf { pair -> pair.size == 2 }?.let { (name, value) -> name.trim() to value.trim() }
        }.toMap()
        session = header("Session") ?: session
        audioPort = transport["server_port"]?.toIntOrNull() ?: throw IOException("The speaker gave no audio port")
        controlPort = transport["control_port"]?.toIntOrNull() ?: throw IOException("The speaker gave no control port")
        request(
            "RECORD",
            mapOf(
                "Range" to "npt=0-", "Session" to session,
                "RTP-Info" to "seq=${at.sequence};rtptime=${at.rtpTime.toLong() and 0xFFFFFFFFL}",
            ),
        ).orFail("RECORD")
    }

    override suspend fun teardown() {
        request("TEARDOWN", mapOf("Session" to session))
    }
}
