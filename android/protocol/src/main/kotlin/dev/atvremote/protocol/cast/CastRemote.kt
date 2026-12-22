package dev.atvremote.protocol.cast

import dev.atvremote.protocol.cast.CastChannel.Companion.MEDIA_NAMESPACE
import dev.atvremote.protocol.cast.CastChannel.Companion.RECEIVER
import dev.atvremote.protocol.cast.CastChannel.Companion.RECEIVER_NAMESPACE
import dev.atvremote.protocol.companion.MediaCapabilities
import dev.atvremote.protocol.mrp.NowPlaying
import dev.atvremote.protocol.mrp.PlaybackState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.io.IOException

/** Nothing is playing that takes this command. */
class CastUnsupportedException : IOException("What's playing doesn't support that")

/** What a Cast device plays, with the address of its cover if it has one. */
data class CastPlayback(val nowPlaying: NowPlaying, val artworkUrl: String?)

data class CastVolume(val level: Double, val muted: Boolean, val adjustable: Boolean)

/**
 * Controls a Cast speaker, a speaker group or a Cast TV, whatever app is playing on it.
 *
 * The device keeps its own state and sends it to everyone connected, so changes
 * made by voice or from another phone show up here too.
 */
class CastRemote(address: String, port: Int = 8009, private val scope: CoroutineScope) {
    private val channel = CastChannel(address, port, scope)

    /** Called once if a connected session ends without [close]. */
    @Volatile var onDisconnect: ((Throwable) -> Unit)? = null
    /** Null when nothing is playing. */
    @Volatile var onPlayback: (CastPlayback?) -> Unit = {}
    @Volatile var onVolume: (CastVolume) -> Unit = {}
    @Volatile var onCapabilities: (MediaCapabilities) -> Unit = {}

    @Volatile var volume: CastVolume? = null
        private set
    @Volatile var playback: CastPlayback? = null
        private set
    @Volatile var capabilities = MediaCapabilities()
        private set

    /** The app that plays media, if one is running. */
    private class App(val transport: String, val name: String?)
    private class Media(val session: Long, val commands: Long)

    @Volatile private var app: App? = null
    @Volatile private var media: Media? = null

    /** Apps repeat the details only when they change. */
    private var details: Map<*, *>? = null

    suspend fun connect() {
        channel.onMessage = ::handle
        channel.onClosed = { error -> onDisconnect?.invoke(error) }
        channel.open()
        channel.ask(RECEIVER, RECEIVER_NAMESPACE, mapOf("type" to "GET_STATUS"))
    }

    fun close() = channel.close()

    // ------------------------------------------------------------ commands

    suspend fun setVolume(level: Double) = setVolume("level" to level.coerceIn(0.0, 1.0))
    suspend fun setMuted(muted: Boolean) = setVolume("muted" to muted)

    private suspend fun setVolume(change: Pair<String, Any>) {
        if (volume?.adjustable == false) throw CastUnsupportedException()
        channel.ask(RECEIVER, RECEIVER_NAMESPACE, mapOf("type" to "SET_VOLUME", "volume" to mapOf(change)))
    }

    suspend fun play() = command("PLAY")
    suspend fun pause() = command("PAUSE", needs = PAUSE)
    suspend fun next() = command("QUEUE_UPDATE", mapOf("jump" to 1), QUEUE_NEXT)
    suspend fun previous() = command("QUEUE_UPDATE", mapOf("jump" to -1), QUEUE_PREVIOUS)

    private suspend fun command(type: String, extra: Map<String, Any> = emptyMap(), needs: Long = 0) {
        val target = app ?: throw CastUnsupportedException()
        val playing = media ?: throw CastUnsupportedException()
        if (playing.commands and needs != needs) throw CastUnsupportedException()
        val answer = channel.ask(target.transport, MEDIA_NAMESPACE, mapOf("type" to type, "mediaSessionId" to playing.session) + extra)
        if (answer.type in REFUSALS) throw CastUnsupportedException()
    }

    // -------------------------------------------------------------- status

    private fun handle(message: CastMessage) {
        when (message.type) {
            "RECEIVER_STATUS" -> receiverStatus(message.body["status"] as? Map<*, *> ?: return)
            "MEDIA_STATUS" -> if (message.source == app?.transport) mediaStatus(message.body["status"] as? List<*> ?: return)
            "CLOSE" -> if (message.source == app?.transport) show(null)
        }
    }

    private fun receiverStatus(status: Map<*, *>) {
        (status["volume"] as? Map<*, *>)?.let { reported ->
            val before = volume
            val now = CastVolume(
                level = reported["level"].number() ?: before?.level ?: return@let,
                muted = reported["muted"] as? Boolean ?: before?.muted ?: false,
                adjustable = (reported["controlType"] as? String)?.let { it != "fixed" } ?: before?.adjustable ?: true,
            )
            if (now != before) {
                volume = now
                onVolume(now)
                offer(media?.commands ?: 0)
            }
        }
        val running = (status["applications"] as? List<*>).orEmpty().filterIsInstance<Map<*, *>>().firstOrNull { app ->
            app["isIdleScreen"] != true && (app["namespaces"] as? List<*>).orEmpty().any { (it as? Map<*, *>)?.get("name") == MEDIA_NAMESPACE }
        }
        val transport = running?.get("transportId") as? String
        if (transport == app?.transport) return
        show(null)
        if (transport == null) return
        app = App(transport, running["displayName"] as? String)
        scope.launch(Dispatchers.IO) {
            runCatching {
                channel.connectTo(transport)
                channel.ask(transport, MEDIA_NAMESPACE, mapOf("type" to "GET_STATUS"))
            }
        }
    }

    private fun mediaStatus(statuses: List<*>) {
        val status = statuses.firstOrNull() as? Map<*, *>
        val session = status?.get("mediaSessionId") as? Long
        val state = when (status?.get("playerState")) {
            "PLAYING" -> PlaybackState.PLAYING
            "PAUSED" -> PlaybackState.PAUSED
            // Loading counts as playing, or the play button would flicker between songs.
            "BUFFERING", "LOADING" -> PlaybackState.PLAYING
            else -> null
        }
        if (session == null || state == null) {
            media = null
            details = null
            publish(null)
            offer(0)
            return
        }
        if (media?.session != session) details = null
        (status["media"] as? Map<*, *>)?.let { details = it }
        val known = Media(session, status["supportedMediaCommands"] as? Long ?: media?.commands ?: 0)
        media = known
        val metadata = details?.get("metadata") as? Map<*, *>
        fun text(vararg keys: String) = keys.firstNotNullOfOrNull { (metadata?.get(it) as? String)?.takeIf(String::isNotBlank) }
        publish(CastPlayback(
            NowPlaying(
                title = text("title"),
                artist = text("artist", "albumArtist", "subtitle", "seriesTitle", "studio"),
                album = text("albumName"),
                appName = app?.name,
                playbackState = state,
                duration = details?.get("duration").number()?.takeIf { it > 0 },
                elapsedTime = status["currentTime"].number(),
            ),
            artworkUrl = (metadata?.get("images") as? List<*>).orEmpty().filterIsInstance<Map<*, *>>()
                .maxByOrNull { it["width"].number() ?: 0.0 }?.get("url") as? String,
        ))
        offer(known.commands)
    }

    private fun show(next: App?) {
        app = next
        media = null
        details = null
        publish(null)
        offer(0)
    }

    private fun publish(next: CastPlayback?) {
        if (next == playback) return
        playback = next
        onPlayback(next)
    }

    private fun offer(commands: Long) {
        val next = MediaCapabilities(
            play = media != null,
            pause = commands and PAUSE != 0L,
            nextTrack = commands and QUEUE_NEXT != 0L,
            previousTrack = commands and QUEUE_PREVIOUS != 0L,
            volume = volume?.adjustable ?: true,
        )
        if (next == capabilities) return
        capabilities = next
        onCapabilities(next)
    }

    private fun Any?.number(): Double? = (this as? Number)?.toDouble()

    private companion object {
        const val PAUSE = 1L
        const val QUEUE_NEXT = 64L
        const val QUEUE_PREVIOUS = 128L
        val REFUSALS = setOf("INVALID_REQUEST", "INVALID_PLAYER_STATE", "LOAD_FAILED", "LOAD_CANCELLED")
    }
}
