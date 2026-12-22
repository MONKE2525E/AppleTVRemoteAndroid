package dev.atvremote.protocol.airplay.audio

import dev.atvremote.protocol.Log
import dev.atvremote.protocol.airplay.AirPlayConnection
import dev.atvremote.protocol.airplay.Ap2Session
import dev.atvremote.protocol.audio.AudioClock
import dev.atvremote.protocol.audio.PcmFeed
import dev.atvremote.protocol.audio.SpeakerGroup
import dev.atvremote.protocol.audio.SpeakerSlowException
import dev.atvremote.protocol.audio.SpeakerTakenException
import dev.atvremote.protocol.plist.BinaryPlist
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import java.io.EOFException
import java.io.IOException
import java.util.UUID

/** Turns [AirPlayTvPlayer.FRAMES_PER_PACKET] frames of 44.1 kHz 16-bit stereo into one AAC-LC packet. */
interface AacEncoder : AutoCloseable {
    /** Called on one thread, in order. Empty while the encoder is still filling up. */
    fun encode(pcm: ByteArray): ByteArray
}

/**
 * Plays on an Apple TV by having its own player fetch the sound from this device.
 *
 * An Apple TV that uses HomePods as its speakers accepts the realtime sound of
 * [AirPlayGroup] and then stays silent. Its own player does reach them. The
 * price is a few seconds of delay that nothing can be kept in time with, so
 * this is for a TV that plays alone.
 */
class AirPlayTvPlayer(
    private val scope: CoroutineScope,
    private val encoder: AacEncoder,
    clock: AudioClock = AudioClock(),
    private val deviceName: String = "Android",
    onSenderThread: () -> Unit = {},
) : SpeakerGroup<AirPlaySpeaker, AirPlaySession>(
    scope, PcmFeed(AirPlayFormat.SAMPLE_RATE, FRAMES_PER_PACKET), clock, leadNanos = 0, onSenderThread,
) {
    private val stream = LiveStream(AirPlayFormat.SAMPLE_RATE, FRAMES_PER_PACKET)
    private val timing = TimingServer(clock)

    override fun session(target: AirPlaySpeaker): AirPlaySession = TvPlayerSession(target, {
        while (!stream.isReady) delay(50)
        StreamStart(0, timing.port, ByteArray(0), 0, 0)
    }, stream, scope, deviceName)

    override fun onStart() {
        thread("speaker-clock", timing::answer)
        stream.start()
    }

    override fun send(packet: Long, pcm: ByteArray) {
        val aac = encoder.encode(pcm)
        if (aac.isNotEmpty()) stream.write(aac)
    }

    override fun onStop() {
        stream.close()
        timing.close()
        encoder.close()
    }

    companion object {
        const val FRAMES_PER_PACKET = 1_024
        const val BIT_RATE = 256_000
    }
}

/**
 * An AirPlay 2 session in which the TV plays an address instead of being sent sound.
 *
 * tvOS 26 says yes to the older `/play` request and then does nothing. This
 * puts the address in the TV's play queue, which is how current iPhones do it.
 */
internal class TvPlayerSession(
    target: AirPlaySpeaker,
    join: suspend () -> StreamStart,
    private val stream: LiveStream,
    scope: CoroutineScope,
    deviceName: String,
) : AirPlay2Base(target, join, scope, deviceName) {
    private val state = MutableStateFlow<String?>(null)
    private var streamId = 0L

    /** Its player ignores the volume of this session, so that goes the way a remote sets it. */
    private val remote = Ap2Session(target.host, target.credentials, scope, deviceName, target.port)
    private var remoteReady = false
    private var firstVolume = 0.0

    override suspend fun open(volume: Double) {
        firstVolume = volume
        super.open(volume)
    }

    override suspend fun startStream(at: StreamStart) {
        remoteReady = runCatching {
            remote.connect()
            withTimeoutOrNull(VOLUME_TIMEOUT_MILLIS) { while (remote.outputDeviceUid == null) delay(50) }
        }.onFailure { if (it is CancellationException) throw it else Log.d { "tv volume unavailable: $it" } }.isSuccess
        // Otherwise it starts as loud as whatever played last.
        setVolume(firstVolume)
        val control = (setup(
            mapOf(
                "streams" to listOf(
                    linkedMapOf<Any?, Any?>(
                        "type" to 130,
                        "controlType" to 1,
                        "channelID" to UUID.randomUUID().toString().uppercase(),
                        "clientUUID" to UUID.randomUUID().toString().uppercase(),
                        "clientTypeUUID" to PLAY_QUEUE,
                    ),
                ),
            ),
            "Play queue",
        )["streams"] as? List<*>)?.firstOrNull() as? Map<*, *>
        streamId = control?.get("streamID") as? Long ?: throw IOException("The TV opened no play queue")

        val host = connection.localIp.substringBefore('%').let { if (':' in it) "[$it]" else it }
        val item = linkedMapOf<Any?, Any?>(
            "uuid" to UUID.randomUUID().toString().uppercase(),
            "mediaType" to "file",
            "Content-Location" to "http://$host:${stream.port}${stream.path}",
        )
        command("type" to "insertPlayQueueItem", "item" to item)
        command("type" to "setProperty", "property" to "actionAtItemEnd", "value" to 1)
        command("type" to "setRate", "rate" to 1.0)
        awaitPlaying()
    }

    /** The TV accepts anything, so only its own word counts as playing. */
    private suspend fun awaitPlaying() {
        repeat(START_TIMEOUT_MILLIS / STILL_HERE_MILLIS) {
            if (withTimeoutOrNull(STILL_HERE_MILLIS.toLong()) { state.first { it == PLAYING } } != null) return
            super.keepAlive()
        }
        throw SpeakerSlowException(IOException("The TV didn't start playing. It says ${state.value}"))
    }

    override fun onEvent(message: ByteArray) {
        val params = (BinaryPlist.read(message) as? Map<*, *>)?.get("params") as? Map<*, *>
        val event = (params?.get("data") as? ByteArray)?.let(BinaryPlist::read) as? Map<*, *> ?: return
        if (event["type"] != "playbackState") return
        Log.d { "tv player: ${event["name"]}" }
        state.value = (event["name"] as? String)?.lowercase()
    }

    private suspend fun command(vararg fields: Pair<Any?, Any?>) {
        request(
            "POST",
            mapOf(
                "User-Agent" to "AirPlay/870.14.1",
                "X-Apple-ProtocolVersion" to "1",
                "X-Apple-Session-ID" to sessionUuid,
                "X-Apple-StreamID" to streamId,
            ),
            BinaryPlist.write(mapOf("params" to mapOf("data" to BinaryPlist.write(linkedMapOf(*fields))))),
            AirPlayConnection.BPLIST_CONTENT_TYPE,
            "/command",
            "HTTP/1.1",
        ).orFail("Playing on the TV")
    }

    override suspend fun setVolume(level: Double) {
        if (remoteReady) remote.setOutputVolume(level)
    }

    /** The TV hangs up when someone closes its player. A lost network fails in other ways. */
    override suspend fun keepAlive() {
        if (state.value == "stopped") throw SpeakerTakenException()
        try { super.keepAlive() } catch (e: EOFException) { throw SpeakerTakenException() }
    }

    override fun close() {
        remote.close()
        super.close()
    }

    private companion object {
        const val PLAY_QUEUE = "A6B27562-B43A-4F2D-B75F-82391E250194"
        const val PLAYING = "playing"
        const val START_TIMEOUT_MILLIS = 20_000
        const val STILL_HERE_MILLIS = 2_000
        const val VOLUME_TIMEOUT_MILLIS = 2_000L
    }
}
