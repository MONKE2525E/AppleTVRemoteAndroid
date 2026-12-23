package dev.atvremote.protocol.googletv

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import java.io.ByteArrayInputStream
import java.io.EOFException
import java.io.IOException
import java.net.InetAddress
import java.security.KeyStore
import java.security.interfaces.RSAPublicKey
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509TrustManager
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import kotlin.concurrent.thread
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

class GoogleTvTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val phone = GoogleTvIdentity.create()
    private val tv = GoogleTvIdentity.create()

    @AfterTest fun end() = scope.cancel()

    /** Answers each connection with [serve], and hands over the messages it was sent through [received]. */
    private inner class FakeTv(accept: (X509Certificate) -> Boolean = { true }, serve: FakeTv.(SSLSocket) -> Unit) : AutoCloseable {
        val received = LinkedBlockingQueue<ProtoMessage>()
        private val server: SSLServerSocket
        val port get() = server.localPort

        init {
            val (key, certificate) = tv.serialize().split(":").map { java.util.Base64.getDecoder().decode(it) }
            val store = KeyStore.getInstance("PKCS12").apply {
                load(null)
                setKeyEntry(
                    "tv", java.security.KeyFactory.getInstance("RSA").generatePrivate(java.security.spec.PKCS8EncodedKeySpec(key)), charArrayOf(),
                    arrayOf(java.security.cert.CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(certificate))),
                )
            }
            val trust = object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String?) { if (!accept(chain[0])) throw CertificateException("Not paired") }
                override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String?) = Unit
                override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
            }
            val keys = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(store, charArrayOf()) }
            val context = SSLContext.getInstance("TLS").apply { init(keys.keyManagers, arrayOf(trust), null) }
            server = context.serverSocketFactory.createServerSocket(0, 1, InetAddress.getLoopbackAddress()) as SSLServerSocket
            server.needClientAuth = true
            thread(isDaemon = true) { while (!server.isClosed) runCatching { (server.accept() as SSLSocket).use { serve(it) } } }
        }

        fun SSLSocket.reply(block: ProtoWriter.() -> Unit) { outputStream.write(framed(ProtoWriter().apply(block).toByteArray())); outputStream.flush() }
        fun SSLSocket.receive() = ProtoMessage(inputStream.readFramed()).also { received.add(it) }
        fun next() = received.poll(5, TimeUnit.SECONDS) ?: error("Nothing was sent")
        override fun close() = server.close()
    }

    private fun GoogleTvIdentity.publicKey() = certificate.publicKey as RSAPublicKey

    private fun codeFor(tail: String): String {
        fun RSAPublicKey.parts() = listOf(modulus, publicExponent).map { it.toByteArray().dropWhile { byte -> byte == 0.toByte() }.toByteArray() }
        val digest = java.security.MessageDigest.getInstance("SHA-256")
        (phone.publicKey().parts() + tv.publicKey().parts()).forEach(digest::update)
        digest.update(tail.chunked(2).map { it.toInt(16).toByte() }.toByteArray())
        return "%02X".format(digest.digest()[0]) + tail
    }

    @Test fun lengthsLongerThanOneByteSurviveTheTrip() {
        val long = "x".repeat(300)
        val stream = ByteArrayInputStream(framed(ProtoWriter().string(90, long).varint(3, 200).toByteArray()) + framed(byteArrayOf()))
        val message = ProtoMessage(stream.readFramed())
        assertEquals(long, message.string(90))
        assertEquals(200, message.int(3))
        assertContentEquals(byteArrayOf(), stream.readFramed())
        assertFailsWith<EOFException> { stream.readFramed() }
        assertFailsWith<IOException> { ProtoMessage(byteArrayOf(0x12, 0x7F, 1)) }
    }

    @Test fun theIdentityIsAValidCertificateAndCanBeSaved() {
        phone.certificate.verify(phone.certificate.publicKey)
        phone.certificate.checkValidity()
        val restored = GoogleTvIdentity.parse(phone.serialize())
        assertEquals(phone.certificate, restored.certificate)
        assertEquals(phone.serialize(), restored.serialize())
    }

    @Test fun pairingSendsTheSecretOnlyForTheRightCode() = runBlocking {
        FakeTv(serve = { socket ->
            listOf(11, 20, 31, 41).forEach { answer ->
                socket.receive()
                socket.reply { varint(1, 2).varint(2, 200).message(answer) }
            }
        }).use { fake ->
            val pairing = GoogleTvPairing(phone, "127.0.0.1", fake.port)
            pairing.start("Android Remote")
            fake.next().message(10)!!.let { assertEquals("atvremote", it.string(1)); assertEquals("Android Remote", it.string(2)) }
            assertEquals(6, fake.next().message(20)!!.message(1)!!.int(2))
            assertEquals(1, fake.next().message(30)!!.int(2))
            val code = codeFor("5C3A")
            val wrong = "%02X".format((code.take(2).toInt(16) + 1) and 0xFF) + "5C3A"
            assertFailsWith<GoogleTvCodeException> { pairing.finish(wrong) }
            assertFailsWith<GoogleTvCodeException> { pairing.finish("12") }
            assertNull(fake.received.poll())
            // A mistyped code never reached the TV, so the right one still works.
            pairing.finish(code.lowercase())
            assertContentEquals(pairingSecret(phone.publicKey(), tv.publicKey(), code), fake.next().message(40)!!.bytes(1))
        }
    }

    @Test fun aSessionAnswersTheTvAndSendsKeysAndLinks() = runBlocking {
        val hangUp = CompletableDeferred<Unit>()
        FakeTv(serve = { socket ->
            socket.reply { message(1) { varint(1, 0x26F).message(2) { string(1, "Set 55").string(2, "Maker") } } }
            socket.receive()
            socket.reply { message(2) }
            socket.receive()
            socket.reply { message(50) { varint(8, 1) } }
            socket.reply { message(40) { varint(1, 1) } }
            socket.reply { message(8) { varint(1, 77) } }
            repeat(5) { socket.receive() }
            runBlocking { hangUp.await() }
        }).use { fake ->
            val remote = GoogleTvRemote(phone, "127.0.0.1", fake.port, scope)
            val dropped = CompletableDeferred<Throwable>()
            remote.onDisconnect = { dropped.complete(it) }
            remote.connect()
            assertEquals("Maker Set 55", remote.model)
            assertEquals(true, remote.muted)
            assertEquals(1 or 2 or 32 or 64 or 512, fake.next().message(1)!!.int(1))
            fake.next().message(2)!!
            assertEquals(77, fake.next().message(9)!!.int(1))
            remote.press(26)
            fake.next().message(10)!!.let { assertEquals(26 to 3, it.int(1) to it.int(2)) }
            var held = false
            remote.hold(3) { held = true }
            assertEquals(true, held)
            assertEquals(listOf(3 to 1, 3 to 2), List(2) { fake.next().message(10)!!.let { it.int(1) to it.int(2) } })
            remote.open("market://launch?id=com.example")
            assertEquals("market://launch?id=com.example", fake.next().message(90)!!.string(1))
            hangUp.complete(Unit)
            withTimeout(5000) { dropped.await() }
        }
        Unit
    }

    @Test fun aLinkNothingOpensIsReportedAndIsNotADrop() = runBlocking {
        FakeTv(serve = { socket ->
            socket.reply { message(40) { varint(1, 1) } }
            socket.receive()
        }).use { fake ->
            val remote = GoogleTvRemote(phone, "127.0.0.1", fake.port, scope)
            var dropped = false
            remote.onDisconnect = { dropped = true }
            remote.connect()
            assertFailsWith<GoogleTvLinkException> { remote.open("example://nothing") }
            assertEquals(false, dropped)
        }
    }

    @Test fun aTvThatForgotThePhoneAsksForPairing() {
        FakeTv(accept = { false }, serve = { it.startHandshake() }).use { fake ->
            assertFailsWith<GoogleTvAuthenticationException> { runBlocking { GoogleTvRemote(phone, "127.0.0.1", fake.port, scope).connect() } }
        }
    }

    @Test fun aTvThatHangsUpIsNotTakenForAForgottenPairing() {
        FakeTv(serve = { it.startHandshake() }).use { fake ->
            val error = assertFailsWith<IOException> { runBlocking { GoogleTvRemote(phone, "127.0.0.1", fake.port, scope).connect() } }
            assertEquals(false, error is GoogleTvAuthenticationException)
        }
    }
}
