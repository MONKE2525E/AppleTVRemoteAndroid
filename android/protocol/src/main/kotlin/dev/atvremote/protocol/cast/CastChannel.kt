package dev.atvremote.protocol.cast

import dev.atvremote.protocol.Json
import dev.atvremote.protocol.Log
import dev.atvremote.protocol.googletv.ProtoMessage
import dev.atvremote.protocol.googletv.ProtoWriter
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.DataInputStream
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.SocketTimeoutException
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509TrustManager

/** One message to or from something running on a Cast device. */
internal class CastMessage(val source: String, val namespace: String, val body: Map<String, Any?>) {
    val type get() = body["type"] as? String
}

/**
 * The connection to a Cast device: JSON messages in small protobuf envelopes over TLS.
 *
 * Every Cast device signs its own certificate, so there is nothing to check it
 * against. Like other Cast senders outside Google's own, this trusts whoever
 * answers, and never sends anything secret over it.
 */
internal class CastChannel(private val address: String, private val port: Int, private val scope: CoroutineScope) {
    /** Called once if an open channel ends without [close]. */
    @Volatile var onClosed: ((Throwable) -> Unit)? = null
    @Volatile var onMessage: (CastMessage) -> Unit = {}

    private val writeLock = Any()
    private val requestIds = AtomicInteger()
    private val waiting = ConcurrentHashMap<Long, CompletableDeferred<CastMessage>>()
    private val connected = ConcurrentHashMap.newKeySet<String>()
    private var heartbeat: Job? = null
    @Volatile private var socket: SSLSocket? = null
    @Volatile private var closed = false

    /** This phone's own address on the way to the device. */
    val localAddress: InetAddress? get() = socket?.localAddress

    suspend fun open() {
        val opened = withContext(Dispatchers.IO) {
            val opened = CONTEXT.socketFactory.createSocket() as SSLSocket
            socket = opened
            if (closed) throw IOException("Closed")
            try {
                opened.connect(InetSocketAddress(address, port), CONNECT_TIMEOUT_MS)
                opened.tcpNoDelay = true
                opened.soTimeout = SILENCE_MS
                opened.startHandshake()
            } catch (e: Exception) {
                runCatching { opened.close() }
                throw e
            }
            opened
        }
        scope.launch(Dispatchers.IO) { readFrom(opened) }
        connectTo(RECEIVER)
        heartbeat = scope.launch(Dispatchers.IO) {
            while (true) {
                delay(PING_MS)
                runCatching { send(RECEIVER, HEARTBEAT, mapOf("type" to "PING")) }
            }
        }
    }

    private fun readFrom(source: SSLSocket) {
        try {
            val input = DataInputStream(source.inputStream)
            while (true) {
                val length = input.readInt()
                if (length !in 0..MAX_MESSAGE) throw IOException("Malformed message length")
                val envelope = ProtoMessage(ByteArray(length).also(input::readFully))
                // Binary messages carry only device authentication, which is never asked for.
                val body = try { Json.parse(envelope.string(6)) as? Map<*, *> } catch (e: IOException) { null } ?: continue
                @Suppress("UNCHECKED_CAST")
                handle(CastMessage(envelope.string(2), envelope.string(4), body as Map<String, Any?>))
            }
        } catch (e: Exception) {
            heartbeat?.cancel()
            runCatching { source.close() }
            val error = if (e is IOException) e else IOException("The device sent something unexpected", e)
            waiting.values.forEach { it.completeExceptionally(error) }
            if (!closed) onClosed?.invoke(error)
        }
    }

    private fun handle(message: CastMessage) {
        if (message.namespace == HEARTBEAT) {
            if (message.type == "PING") send(message.source, HEARTBEAT, mapOf("type" to "PONG"))
            return
        }
        if (message.namespace == CONNECTION && message.type == "CLOSE") connected -= message.source
        val id = message.body["requestId"] as? Long ?: message.body["seqNum"] as? Long
        // First, so whoever asked finds the new state in place.
        try { onMessage(message) } catch (e: Exception) { Log.d { "cast message ignored: ${e.javaClass.simpleName}" } }
        id?.let(waiting::remove)?.complete(message)
    }

    /** Apps on the device ignore anyone who has not said hello first. */
    suspend fun connectTo(destination: String) {
        if (connected.add(destination)) withContext(Dispatchers.IO) {
            send(destination, CONNECTION, mapOf("type" to "CONNECT", "userAgent" to "Android"))
        }
    }

    /** Sends a request and waits for its answer. [idKey] is `seqNum` for Cast Streaming. */
    suspend fun ask(destination: String, namespace: String, body: Map<String, Any?>, idKey: String = "requestId"): CastMessage {
        val id = requestIds.incrementAndGet().toLong()
        val answer = CompletableDeferred<CastMessage>()
        waiting[id] = answer
        try {
            withContext(Dispatchers.IO) { send(destination, namespace, body + (idKey to id)) }
            return withTimeoutOrNull(ANSWER_MS) { answer.await() } ?: throw SocketTimeoutException("The device did not answer")
        } finally { waiting.remove(id) }
    }

    /** Sends without waiting for an answer. */
    fun send(destination: String, namespace: String, body: Map<String, Any?>) {
        val envelope = ProtoWriter().varint(1, 0).string(2, SENDER).string(3, destination).string(4, namespace)
            .varint(5, 0).string(6, Json.write(body)).toByteArray()
        val data = ByteArray(4 + envelope.size)
        for (i in 0..3) data[i] = (envelope.size shr (24 - 8 * i)).toByte()
        envelope.copyInto(data, 4)
        synchronized(writeLock) {
            val out = (socket ?: throw IOException("Not connected")).outputStream
            out.write(data)
            out.flush()
        }
    }

    /** Leaves whatever is playing alone. */
    fun close() {
        closed = true
        heartbeat?.cancel()
        runCatching { socket?.close() }
        socket = null
    }

    companion object {
        const val RECEIVER = "receiver-0"
        const val RECEIVER_NAMESPACE = "urn:x-cast:com.google.cast.receiver"
        const val MEDIA_NAMESPACE = "urn:x-cast:com.google.cast.media"
        private const val CONNECTION = "urn:x-cast:com.google.cast.tp.connection"
        private const val HEARTBEAT = "urn:x-cast:com.google.cast.tp.heartbeat"
        private const val SENDER = "sender-0"
        private const val CONNECT_TIMEOUT_MS = 6_000
        private const val ANSWER_MS = 6_000L
        private const val PING_MS = 5_000L

        /** The device answers every ping, so this much quiet means it has gone. */
        private const val SILENCE_MS = 16_000
        private const val MAX_MESSAGE = 1 shl 20

        private val CONTEXT: SSLContext by lazy {
            val anyone = object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) = Unit
                override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) = Unit
                override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
            }
            SSLContext.getInstance("TLS").apply { init(null, arrayOf(anyone), SecureRandom()) }
        }
    }
}
