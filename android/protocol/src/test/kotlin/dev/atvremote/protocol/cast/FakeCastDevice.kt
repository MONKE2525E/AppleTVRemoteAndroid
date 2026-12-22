package dev.atvremote.protocol.cast

import dev.atvremote.protocol.Json
import dev.atvremote.protocol.googletv.GoogleTvIdentity
import dev.atvremote.protocol.googletv.ProtoMessage
import dev.atvremote.protocol.googletv.ProtoWriter
import java.io.ByteArrayInputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.net.InetAddress
import java.net.Socket
import java.security.KeyFactory
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CopyOnWriteArrayList
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext

/** A Cast speaker with a music app open. It answers the way real ones do, and changes state when told to. */
class FakeCastDevice(port: Int = 0, address: InetAddress = InetAddress.getLoopbackAddress(), private val fixedVolume: Boolean = false) : AutoCloseable {
    class Track(val title: String, val artist: String, val seconds: Double)

    private inner class Client(val socket: Socket) {
        val out = DataOutputStream(socket.getOutputStream())
        @Synchronized fun send(source: String, namespace: String, body: Map<String, Any?>) {
            val envelope = ProtoWriter().varint(1, 0).string(2, source).string(3, "sender-0").string(4, namespace)
                .varint(5, 0).string(6, Json.write(body)).toByteArray()
            out.writeInt(envelope.size)
            out.write(envelope)
            out.flush()
        }
    }

    private val server = context().serverSocketFactory.createServerSocket(port, 5, address)
    private val clients = CopyOnWriteArrayList<Client>()
    val port get() = server.localPort
    val received = ConcurrentLinkedQueue<Map<*, *>>()

    var level = 0.4
    var muted = false
    var playing = true
    var appOpen = true
    var tracks = listOf(Track("First Song", "Some Band", 200.0), Track("Second Song", "Some Band", 180.0))
    var index = 0
    var commands = 1L or 2 or 64 or 128
    private var since = System.nanoTime()
    private var position = 30.0

    init {
        daemon { while (true) server.accept().let { daemon { serve(Client(it)) } } }
    }

    private fun daemon(body: () -> Unit) = Thread { runCatching(body) }.apply { isDaemon = true }.start()

    private fun serve(client: Client) {
        clients += client
        try {
            val input = DataInputStream(client.socket.getInputStream())
            while (true) {
                val envelope = ProtoMessage(ByteArray(input.readInt()).also(input::readFully))
                val body = Json.parse(envelope.string(6)) as Map<*, *>
                if (body["type"] == "PING") { client.send("receiver-0", envelope.string(4), mapOf("type" to "PONG")); continue }
                received += body
                answer(client, envelope.string(3), body)
            }
        } finally { clients -= client }
    }

    private fun now() = if (playing) position + (System.nanoTime() - since) / 1e9 else position

    private fun moveTo(seconds: Double) { position = seconds; since = System.nanoTime() }

    private fun answer(client: Client, destination: String, body: Map<*, *>) {
        val id = body["requestId"] ?: return
        if (destination == "receiver-0") {
            (body["volume"] as? Map<*, *>)?.let {
                (it["level"] as? Number)?.let { new -> level = new.toDouble() }
                (it["muted"] as? Boolean)?.let { new -> muted = new }
            }
            tellReceiver(id, client)
            return
        }
        when (body["type"]) {
            "PLAY" -> { moveTo(now()); playing = true }
            "PAUSE" -> { moveTo(now()); playing = false }
            "QUEUE_UPDATE" -> { index = Math.floorMod(index + (body["jump"] as Long).toInt(), tracks.size); moveTo(0.0) }
            "GET_STATUS" -> Unit
            else -> { client.send(APP, CastChannel.MEDIA_NAMESPACE, mapOf("type" to "INVALID_REQUEST", "requestId" to id)); return }
        }
        tellMedia(id, client)
    }

    fun tellReceiver() = tellReceiver(0, null)

    private fun tellReceiver(id: Any, asker: Client?) = tell("receiver-0", CastChannel.RECEIVER_NAMESPACE, id, asker, mapOf(
        "type" to "RECEIVER_STATUS",
        "status" to mapOf(
            "applications" to if (!appOpen) emptyList() else listOf(mapOf(
                "appId" to "MUSIC", "displayName" to "Test Music", "isIdleScreen" to false, "sessionId" to APP, "transportId" to APP,
                "namespaces" to listOf(mapOf("name" to CastChannel.MEDIA_NAMESPACE)),
            )),
            "volume" to mapOf("controlType" to if (fixedVolume) "fixed" else "attenuation", "level" to level, "muted" to muted),
        ),
    ))

    private fun tellMedia(id: Any, asker: Client?) = tell(APP, CastChannel.MEDIA_NAMESPACE, id, asker, mapOf(
        "type" to "MEDIA_STATUS",
        "status" to listOf(mapOf(
            "mediaSessionId" to 1, "playerState" to if (playing) "PLAYING" else "PAUSED", "currentTime" to now(), "supportedMediaCommands" to commands,
            "media" to tracks[index].let { mapOf("duration" to it.seconds, "metadata" to mapOf("title" to it.title, "artist" to it.artist)) },
        )),
    ))

    /** Everyone connected hears about a change, but only whoever asked gets the number. */
    private fun tell(source: String, namespace: String, id: Any, asker: Client?, body: Map<String, Any?>) =
        clients.forEach { runCatching { it.send(source, namespace, body + ("requestId" to if (it === asker) id else 0)) } }

    fun hangUp() = clients.forEach { it.socket.close() }

    override fun close() { server.close(); hangUp() }

    companion object {
        const val APP = "app-1"

        internal fun context(): SSLContext {
            val (key, certificate) = GoogleTvIdentity.create().serialize().split(":").map { Base64.getDecoder().decode(it) }
            val store = KeyStore.getInstance("PKCS12").apply {
                load(null)
                setKeyEntry("cast", KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(key)), charArrayOf(),
                    arrayOf(CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(certificate))))
            }
            val keys = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(store, charArrayOf()) }
            return SSLContext.getInstance("TLS").apply { init(keys.keyManagers, null, null) }
        }
    }
}

/** Runs one for trying the app against: `port`, then `fixed` if its volume can't be changed. */
fun main(args: Array<String>) {
    FakeCastDevice(args[0].toInt(), InetAddress.getByName("0.0.0.0"), fixedVolume = "fixed" in args)
    Thread.sleep(Long.MAX_VALUE)
}
