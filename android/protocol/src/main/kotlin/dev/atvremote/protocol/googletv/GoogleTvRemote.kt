package dev.atvremote.protocol.googletv

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.net.InetSocketAddress
import java.net.SocketTimeoutException
import javax.net.ssl.SSLSocket

/** The TV does not know this phone's certificate: it was never paired, or forgot. */
class GoogleTvAuthenticationException(cause: Throwable? = null) : IOException("This TV no longer accepts the pairing. Pair it again.", cause)

/** Nothing on the TV opens this link. The TV ended the session, so connect again. */
class GoogleTvLinkException : IOException("This TV can't open that")

/** A session with an Android TV or Google TV over its remote service, the one Google's own TV remote uses. */
class GoogleTvRemote(
    private val identity: GoogleTvIdentity,
    private val address: String,
    private val port: Int = 6466,
    private val scope: CoroutineScope,
) {
    /** Called once if a connected session ends without [close]. */
    @Volatile var onDisconnect: ((Throwable) -> Unit)? = null

    /** Maker and model, as the TV names itself. */
    @Volatile var model: String? = null
        private set

    /** Null until the TV reports its volume. */
    @Volatile var muted: Boolean? = null
        private set

    private val writeLock = Any()
    @Volatile private var socket: SSLSocket? = null
    @Volatile private var closed = false
    @Volatile private var opening = false
    private val ended = CompletableDeferred<Unit>()

    suspend fun connect() {
        val ready = CompletableDeferred<Unit>()
        val opened = withContext(Dispatchers.IO) { open() }
        scope.launch(Dispatchers.IO) {
            try {
                while (true) handle(ProtoMessage(opened.inputStream.readFramed()), ready)
            } catch (e: Exception) {
                val wasReady = !ready.completeExceptionally(IOException("The TV closed the connection", e))
                runCatching { opened.close() }
                val expected = closed || opening
                ended.complete(Unit)
                if (wasReady && !expected) onDisconnect?.invoke(e)
            }
        }
        withTimeoutOrNull(CONNECT_TIMEOUT_MS.toLong()) { ready.await() } ?: run {
            close()
            throw SocketTimeoutException("The TV did not answer")
        }
    }

    private suspend fun open(): SSLSocket {
        repeat(2) { attempt ->
            val opened = identity.socket()
            socket = opened
            if (closed) throw IOException("Closed")
            try {
                opened.connect(InetSocketAddress(address, port), CONNECT_TIMEOUT_MS)
                opened.tcpNoDelay = true
                // The TV pings every five seconds.
                opened.soTimeout = SILENCE_MS
            } catch (e: Exception) {
                runCatching { opened.close() }
                throw e
            }
            try {
                opened.startHandshake()
                return opened
            } catch (e: IOException) {
                runCatching { opened.close() }
                if (closed || e is SocketTimeoutException) throw e
                // A phone it doesn't know is cut off here, which looks the same as a TV that is just starting up.
                if (attempt == 1) throw GoogleTvAuthenticationException(e)
                delay(REFUSED_PAUSE_MS)
            }
        }
        error("Unreachable")
    }

    private fun handle(message: ProtoMessage, ready: CompletableDeferred<Unit>) {
        message.message(CONFIGURE)?.let { configure ->
            configure.message(2)?.let { info -> model = "${info.string(2)} ${info.string(1)}".trim().ifEmpty { null } }
            write {
                message(CONFIGURE) {
                    varint(1, configure.int(1) and FEATURES)
                    message(2) { varint(3, 1).string(4, "1").string(5, "atvremote").string(6, "1.0.0") }
                }
            }
        }
        if (message.has(SET_ACTIVE)) write { message(SET_ACTIVE) { varint(1, FEATURES) } }
        message.message(PING_REQUEST)?.let { ping -> write { message(PING_RESPONSE) { varint(1, ping.int(1)) } } }
        message.message(VOLUME)?.let { muted = it.int(8) != 0 }
        // Sent once the TV takes commands, whether its screen is on or off.
        if (message.has(START)) ready.complete(Unit)
    }

    suspend fun press(key: Int) = send { message(KEY) { varint(1, key).varint(2, SHORT) } }

    /** Keeps a key down until [until] returns, and lets go of it even if that is cancelled. */
    suspend fun hold(key: Int, until: suspend () -> Unit) {
        send { message(KEY) { varint(1, key).varint(2, START_LONG) } }
        try { until() } finally { withContext(NonCancellable) { release(key) } }
    }

    suspend fun release(key: Int) = send { message(KEY) { varint(1, key).varint(2, END_LONG) } }

    /** Opens a link on the TV. It never confirms, but its service hangs up at once if no app takes the link. */
    suspend fun open(link: String) {
        opening = true
        try {
            send { message(APP_LINK) { string(1, link) } }
            if (withTimeoutOrNull(LINK_REFUSED_MS) { ended.await() } != null) throw GoogleTvLinkException()
        } finally { opening = false }
    }

    private suspend fun send(block: ProtoWriter.() -> Unit) = withContext(Dispatchers.IO) { write(block) }

    private fun write(block: ProtoWriter.() -> Unit) {
        val data = framed(ProtoWriter().apply(block).toByteArray())
        synchronized(writeLock) {
            val out = (socket ?: throw IOException("Not connected")).outputStream
            out.write(data)
            out.flush()
        }
    }

    fun close() {
        closed = true
        runCatching { socket?.close() }
        socket = null
    }

    private companion object {
        const val CONNECT_TIMEOUT_MS = 6_000
        const val SILENCE_MS = 16_000
        const val REFUSED_PAUSE_MS = 500L
        const val LINK_REFUSED_MS = 1_500L

        const val CONFIGURE = 1
        const val SET_ACTIVE = 2
        const val PING_REQUEST = 8
        const val PING_RESPONSE = 9
        const val KEY = 10
        const val START = 40
        const val VOLUME = 50
        const val APP_LINK = 90

        const val START_LONG = 1
        const val END_LONG = 2
        const val SHORT = 3

        /** Pings, keys, power, volume and app links. Leaving out text entry keeps the TV's own keyboard on screen. */
        const val FEATURES = 1 or 2 or 32 or 64 or 512
    }
}
