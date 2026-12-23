package com.privateremote.appletv.appletv

import dev.atvremote.protocol.companion.AppInfo
import dev.atvremote.protocol.discovery.AppleTvDevice
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class FireTvRemoteTest {
    @Test
    fun `pairing stores token and pinned certificate for authenticated navigation`() = runBlocking {
        val cert = HeldCertificate.Builder().commonName("Fire TV").build()
        val server = MockWebServer()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        server.start()
        try {
            repeat(6) { server.enqueue(MockResponse().setBody(if (it == 1) "{\"description\":\"test-token\"}" else "{}")) }
            val device = AppleTvDevice("Fire TV", "127.0.0.1", server.port, "Fire TV", "firetv:test")
            val pairing = FireTvRemote(device)
            pairing.startPairing()
            val (token, fingerprint) = pairing.completePairing("1234")
            val connected = FireTvRemote(device, fingerprint, token)
            connected.supportsVolume()
            connected.press("UP")
            assertEquals("/v1/FireTV/pin/display", server.takeRequest().path)
            assertEquals("/v1/FireTV/pin/verify", server.takeRequest().path)
            assertEquals("/v1/FireTV", server.takeRequest().path)
            val down = server.takeRequest()
            val up = server.takeRequest()
            assertEquals("/v1/FireTV?action=dpad_up", down.path)
            assertEquals("test-token", down.getHeader("X-Client-Token"))
            assertEquals("{\"keyActionType\":\"keyDown\"}", down.body.readUtf8())
            assertEquals("{\"keyActionType\":\"keyUp\"}", up.body.readUtf8())
            // No new handshake between the two, which would stretch a tap into a hold.
            assertEquals(down.sequenceNumber + 1, up.sequenceNumber)
        } finally { server.shutdown() }
    }

    @Test
    fun `a hold keeps the key down for its whole length, and only for keys that can be held`() = runBlocking {
        val cert = HeldCertificate.Builder().commonName("Fire TV").build()
        val server = MockWebServer()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        server.start()
        try {
            repeat(4) { server.enqueue(MockResponse().setBody("{}")) }
            val remote = FireTvRemote(AppleTvDevice("Fire TV", "127.0.0.1", server.port, "Fire TV", "firetv:test"), token = "test-token")
            for ((name, action) in listOf("SELECT" to "select", "HOME" to "home")) {
                var untilReleased = -1
                remote.hold(name) { kotlinx.coroutines.delay(1500); untilReleased = server.requestCount }
                val (down, up) = List(2) { server.takeRequest() }
                assertEquals(listOf("/v1/FireTV?action=$action", "/v1/FireTV?action=$action"), listOf(down.path, up.path))
                assertEquals("{\"keyActionType\":\"keyDown\"}", down.body.readUtf8())
                assertEquals("{\"keyActionType\":\"keyUp\"}", up.body.readUtf8())
                assertEquals(up.sequenceNumber, untilReleased)
            }
            // Never quietly a tap.
            assertThrows(UnsupportedOperationException::class.java) { runBlocking { remote.hold("MUTE") {} } }
            assertEquals(4, server.requestCount)
        } finally { server.shutdown() }
    }

    @Test
    fun `a tap on a slow TV comes up without waiting for the answer`() = runBlocking {
        val cert = HeldCertificate.Builder().commonName("Fire TV").build()
        val server = MockWebServer()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        server.start()
        try {
            server.enqueue(MockResponse().setBody("{}"))
            server.enqueue(MockResponse().setBody("{}").setHeadersDelay(2, java.util.concurrent.TimeUnit.SECONDS))
            repeat(2) { server.enqueue(MockResponse().setBody("{}")) }
            val remote = FireTvRemote(AppleTvDevice("Fire TV", "127.0.0.1", server.port, "Fire TV", "firetv:test"), token = "test-token")
            remote.supportsVolume()
            server.takeRequest()
            val press = launch(kotlinx.coroutines.Dispatchers.IO) { remote.press("SELECT") }
            assertEquals("{\"keyActionType\":\"keyDown\"}", server.takeRequest().body.readUtf8())
            val down = System.nanoTime()
            assertEquals("{\"keyActionType\":\"keyUp\"}", server.takeRequest().body.readUtf8())
            assertTrue(System.nanoTime() - down < 1_500_000_000)
            press.join()
        } finally { server.shutdown() }
    }

    @Test
    fun `play pause sends the media toggle`() = runBlocking {
        val cert = HeldCertificate.Builder().commonName("Fire TV").build()
        val server = MockWebServer()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        server.start()
        try {
            repeat(2) { server.enqueue(MockResponse().setBody("{}")) }
            val device = AppleTvDevice("Fire TV", "127.0.0.1", server.port, "Fire TV", "firetv:test")
            val remote = FireTvRemote(device, token = "test-token")
            remote.press("PLAY_PAUSE")
            remote.press("PLAY_PAUSE")
            repeat(2) { assertEquals("/v1/media?action=play", server.takeRequest().path) }
        } finally { server.shutdown() }
    }

    @Test
    fun `volume and mute are single presses, and support comes from the TV`() = runBlocking {
        val cert = HeldCertificate.Builder().commonName("Fire TV").build()
        val server = MockWebServer()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        server.start()
        try {
            server.enqueue(MockResponse().setBody("{\"isVolumeControlsSupported\":true}"))
            repeat(4) { server.enqueue(MockResponse().setBody("{}")) }
            val remote = FireTvRemote(AppleTvDevice("Fire TV", "127.0.0.1", server.port, "Fire TV", "firetv:test"), token = "test-token")
            assertEquals(true, remote.supportsVolume())
            assertEquals(false, remote.supportsVolume())
            listOf("VOLUME_UP", "VOLUME_DOWN", "MUTE").forEach { remote.press(it) }
            repeat(2) { assertEquals("GET /v1/FireTV HTTP/1.1", server.takeRequest().requestLine) }
            listOf("volume_up", "volume_down", "mute").forEach {
                assertEquals("POST /v1/FireTV?action=$it HTTP/1.1", server.takeRequest().requestLine)
            }
        } finally { server.shutdown() }
    }

    @Test
    fun `apps keep the TV's order and pictures, and shortcuts open by launch name`() = runBlocking {
        val cert = HeldCertificate.Builder().commonName("Fire TV").build()
        val server = MockWebServer()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        server.start()
        try {
            server.enqueue(MockResponse().setBody("""[
                {"appId":"com.example.films","name":"Films","tvIconArt":"https://example.com/films.png","isInstalled":true,"isShortcutApp":false,"appShortcutLaunchIntent":""},
                {"appId":"com.example.live","name":"Live","tvIconArt":"","isInstalled":true,"isShortcutApp":true,"appShortcutLaunchIntent":"com.example.OPEN LIVE"},
                {"appId":"com.example.gone","name":"Gone","isInstalled":false},
                {"appId":"com.example.films","name":"Films again","isInstalled":true},
                {"appId":"com.example.nameless","name":null,"isInstalled":true}
            ]"""))
            server.enqueue(MockResponse().setBody("{}"))
            val remote = FireTvRemote(AppleTvDevice("Fire TV", "127.0.0.1", server.port, "Fire TV", "firetv:test"), token = "test-token")
            val apps = remote.apps()
            assertEquals(listOf(
                AppInfo("Films", "com.example.films", "https://example.com/films.png"),
                AppInfo("Live", "com.example.OPEN LIVE"),
            ), apps)
            remote.launch(apps[1].bundleId)
            assertEquals("GET /v1/FireTV/appsV2 HTTP/1.1", server.takeRequest().requestLine)
            assertEquals("POST /v1/FireTV/app/com.example.OPEN%20LIVE HTTP/1.1", server.takeRequest().requestLine)
        } finally { server.shutdown() }
    }

    @Test
    fun `a different certificate cannot receive the stored token`() {
        val cert = HeldCertificate.Builder().commonName("Other receiver").build()
        val server = MockWebServer()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        server.start()
        try {
            val device = AppleTvDevice("Fire TV", "127.0.0.1", server.port, "Fire TV", "firetv:test")
            assertThrows(Exception::class.java) { runBlocking { FireTvRemote(device, "wrong", "secret").verify() } }
            assertEquals(0, server.requestCount)
        } finally { server.shutdown() }
    }
    @Test
    fun `power wakes a TV that stopped listening, and toggles one that is listening`() = runBlocking {
        val cert = HeldCertificate.Builder().commonName("Fire TV").build()
        val port = java.net.ServerSocket(0).use { it.localPort }
        val remote = MockWebServer()
        remote.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        repeat(3) { remote.enqueue(MockResponse().setBody("{}")) }
        val dial = MockWebServer()
        dial.dispatcher = object : okhttp3.mockwebserver.Dispatcher() {
            override fun dispatch(request: okhttp3.mockwebserver.RecordedRequest): MockResponse {
                remote.start(port)
                return MockResponse().setResponseCode(201)
            }
        }
        dial.start()
        try {
            FireTvRemote(AppleTvDevice("Fire TV", "127.0.0.1", port, "Fire TV", "firetv:test"), token = "test-token", dialPort = dial.port).run {
                // Connecting activates it too, before anyone presses power.
                verify()
                repeat(2) { press("POWER") }
            }
            assertEquals(
                listOf("GET /v1/FireTV/status HTTP/1.1", "POST /v1/FireTV?action=wakeup HTTP/1.1", "POST /v1/FireTV?action=power HTTP/1.1"),
                List(3) { remote.takeRequest().requestLine },
            )
        } finally { remote.shutdown(); dial.shutdown() }
    }

    @Test
    fun `a refused connection activates the remote service before retrying`() {
        val dial = MockWebServer()
        dial.start()
        dial.enqueue(MockResponse().setResponseCode(201))
        val unusedPort = java.net.ServerSocket(0).use { it.localPort }
        try {
            val device = AppleTvDevice("Fire TV", "127.0.0.1", unusedPort, "Fire TV", "firetv:test")
            assertThrows(java.io.IOException::class.java) {
                runBlocking { FireTvRemote(device, dialPort = dial.port).startPairing() }
            }
            val request = dial.takeRequest(2, java.util.concurrent.TimeUnit.SECONDS)!!
            assertEquals("POST", request.method)
            assertEquals("/apps/FireTVRemote", request.path)
        } finally { dial.shutdown() }
    }

    @Test
    fun `authentication rejection stops before sending another key up`() {
        val cert = HeldCertificate.Builder().commonName("Fire TV").build()
        val server = MockWebServer()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        server.start()
        repeat(4) { server.enqueue(MockResponse().setResponseCode(401)) }
        try {
            val device = AppleTvDevice("Fire TV", "127.0.0.1", server.port, "Fire TV", "firetv:test")
            assertThrows(FireTvAuthenticationException::class.java) { runBlocking { FireTvRemote(device, token = "expired").press("UP") } }
            // The connection can take longer than a tap, and then its release is already on the way.
            assertTrue(server.requestCount <= 2)
        } finally { server.shutdown() }
    }

}
