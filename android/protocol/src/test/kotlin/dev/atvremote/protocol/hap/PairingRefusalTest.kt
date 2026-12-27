package dev.atvremote.protocol.hap

import dev.atvremote.protocol.airplay.AirPlayAuth
import dev.atvremote.protocol.airplay.AirPlayConnection
import kotlinx.coroutines.runBlocking
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertIs
import kotlin.test.assertNull

/** The app deletes a pairing only for [HapError.AUTHENTICATION], so nothing else may be reported as that. */
class PairingRefusalTest {
    private val tv = FakeAccessory()

    private fun pair(tv: FakeAccessory): Credentials {
        val phone = PairSetupSession()
        val session = tv.session()
        val m2 = session.setup(phone.startRequest())
        val m4 = session.setup(phone.proofRequest(m2, "1234"))
        return phone.finish(session.setup(phone.exchangeRequest(m4)))
    }

    private fun verify(credentials: Credentials, tv: FakeAccessory) {
        val phone = PairVerifySession(credentials)
        val session = tv.session()
        phone.finish(session.verify(phone.finishRequest(session.verify(phone.startRequest()))))
    }

    @Test fun `a paired phone is let in`() = verify(pair(tv), tv)

    @Test fun `a TV that removed the phone refuses its key`() {
        val credentials = pair(tv)
        tv.phones.clear()
        assertEquals(HapError.AUTHENTICATION, assertFailsWith<HapException> { verify(credentials, tv) }.error)
    }

    @Test fun `a busy TV does not refuse the key`() {
        val credentials = pair(tv)
        for (busy in listOf(HapError.BACK_OFF, HapError.BUSY, HapError.UNAVAILABLE, HapError.UNKNOWN)) {
            tv.refuseWith = busy
            assertEquals(busy, assertFailsWith<HapException> { verify(credentials, tv) }.error)
        }
        tv.refuseWith = null
        verify(credentials, tv)
    }

    @Test fun `another TV at the address is not a refusal`() {
        val credentials = pair(tv)
        assertNull(assertFailsWith<HapIdentityException> { verify(credentials, FakeAccessory("11:22:33:44:55:66")) }.error)
        assertNull(assertFailsWith<HapIdentityException> { verify(credentials, FakeAccessory(tv.id)) }.error)
    }

    @Test fun `AirPlay status codes only refuse the key when they say so`() = runBlocking {
        for (status in listOf(401, 403)) assertEquals(HapError.AUTHENTICATION, airPlayAnswering(status).error, "$status")
        for (status in listOf(404, 500, 503)) assertNull(airPlayAnswering(status).error, "$status")
        assertIs<HapCodeRequiredException>(airPlayAnswering(470))
        Unit
    }

    private suspend fun airPlayAnswering(status: Int): HapException = ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
        thread(isDaemon = true) {
            runCatching {
                server.accept().use { socket ->
                    val input = socket.getInputStream().bufferedReader(Charsets.ISO_8859_1)
                    val headers = generateSequence { input.readLine()?.ifEmpty { null } }.toList()
                    val length = headers.first { it.startsWith("Content-Length", ignoreCase = true) }.substringAfter(':').trim().toInt()
                    repeat(length) { input.read() }
                    socket.getOutputStream().write("HTTP/1.1 $status Status\r\nContent-Length: 0\r\n\r\n".toByteArray())
                    Thread.sleep(200)
                }
            }
        }
        val connection = AirPlayConnection("127.0.0.1", server.localPort)
        try {
            connection.connect()
            assertFailsWith<HapException> { AirPlayAuth.verify(connection, Credentials(ByteArray(32), ByteArray(32) { 1 }, ByteArray(6), ByteArray(6))) }
        } finally { connection.close() }
    }
}
