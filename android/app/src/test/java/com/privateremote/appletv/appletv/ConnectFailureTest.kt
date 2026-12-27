package com.privateremote.appletv.appletv

import dev.atvremote.protocol.googletv.GoogleTvAuthenticationException
import dev.atvremote.protocol.hap.HapCodeRequiredException
import dev.atvremote.protocol.hap.HapError
import dev.atvremote.protocol.hap.HapException
import dev.atvremote.protocol.hap.HapIdentityException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.awaitCancellation
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.net.ConnectException
import java.net.Inet4Address
import java.net.InetAddress
import java.net.SocketTimeoutException

@OptIn(ExperimentalCoroutinesApi::class)
class ConnectFailureTest {
    @Test fun `an absent TV fails within twelve seconds`() = runTest {
        var attempts = 0
        val result = runCatching {
            // Worst case: Companion's connect timeout, the discovery cap, then the TCP probe.
            retryConnection(beforeRetry = { delay(4_000) }, worthRetrying = { delay(1_500); false }) {
                attempts++
                delay(5_000)
                throw SocketTimeoutException("connect timed out")
            }
        }
        assertTrue(result.exceptionOrNull() is SocketTimeoutException)
        assertEquals(1, attempts)
        assertTrue(testScheduler.currentTime <= 12_000, "took ${testScheduler.currentTime}")
    }

    @Test fun `a TV that answers discovery keeps every attempt`() = runTest {
        var attempts = 0
        retryConnection(worthRetrying = { true }) { if (++attempts < 3) throw ConnectException("refused") }
        assertEquals(3, attempts)
    }

    @Test fun `an inner timeout never leaves as a cancellation`() = runTest {
        val result = runCatching { retryConnection { withTimeout(10) { awaitCancellation() } } }
        assertTrue(result.exceptionOrNull() is SocketTimeoutException)
    }

    @Test fun `failures carry shared codes and no addresses`() {
        val timeout = SocketTimeoutException("failed to connect to /192.168.1.20 (port 49153) after 5000ms")
        val unreachable = connectFailure(timeout, stalePairing = false)
        assertEquals("UNREACHABLE", failureCode(unreachable))
        assertFalse(unreachable.message!!.contains("192."))
        assertEquals("STALE_PAIRING", failureCode(connectFailure(IllegalStateException(), stalePairing = true)))
        assertEquals("OTHER", failureCode(connectFailure(IllegalStateException(), stalePairing = false)))
        assertEquals("VPN", failureCode(connectFailure(VpnConnectionFailure(timeout), stalePairing = false)))
        assertEquals("UNREACHABLE", failureCode(timeout))
        for (message in listOf(timeout.message, "no route to fe80::1c2a:3bff:fe4d:5e6f%wlan0", "http://10.0.0.5:8060/query")) {
            val clean = withoutAddresses(message)
            assertFalse(Regex("10\\.0|192\\.168|fe80").containsMatchIn(clean), clean)
        }
    }

    @Test fun `only a refusal by the device itself drops a pairing`() {
        for (refusal in listOf(
            FireTvAuthenticationException(),
            HapCodeRequiredException("/pair-verify returned 470"),
            HapException("credentials no longer recognised by the device", HapError.AUTHENTICATION),
        )) assertTrue(isPairingRejected(refusal), refusal.toString())
        for (trouble in listOf(
            HapException("busy", HapError.BUSY),
            HapException("wait and retry", HapError.BACK_OFF),
            HapException("/pair-verify returned 503"),
            HapIdentityException("another device"),
            WrongDeviceException(),
            GoogleTvAuthenticationException(),
            SocketTimeoutException("timed out"),
            ConnectException("refused"),
        )) assertFalse(isPairingRejected(trouble), trouble.toString())
    }

    private fun subnet(address: String, prefix: Int) = Subnet(InetAddress.getByName(address) as Inet4Address, prefix)

    @Test fun `wrong network is decided from the phone's subnets`() {
        val home = NetworkState(hasLan = true, vpnActive = false, subnets = listOf(subnet("192.168.1.5", 24)))
        assertFalse(isWrongNetwork(home, "192.168.1.200", savedAddress = true, routed = false))
        assertTrue(isWrongNetwork(home, "192.168.2.20", savedAddress = true, routed = false))
        assertFalse(isWrongNetwork(home, "192.168.2.20", savedAddress = true, routed = true), "VLAN home")
        assertFalse(isWrongNetwork(home, "192.168.2.20", savedAddress = false, routed = false))
        assertFalse(isWrongNetwork(home.copy(vpnActive = true), "192.168.2.20", savedAddress = true, routed = false))
        assertFalse(isWrongNetwork(home, "fe80::1", savedAddress = true, routed = false))
        assertFalse(isWrongNetwork(home, "127.0.0.1", savedAddress = true, routed = false))
        assertFalse(isWrongNetwork(home.copy(subnets = emptyList()), "192.168.2.20", savedAddress = true, routed = false))
        val cellular = home.copy(hasLan = false)
        assertTrue(isWrongNetwork(cellular, "192.168.1.200", savedAddress = false, routed = true))
        assertFalse(isWrongNetwork(cellular.copy(vpnActive = true), "192.168.1.200", savedAddress = true, routed = false))
    }

    @Test fun `Roku control modes map to their codes`() {
        assertEquals(ConnectCode.ROKU_CONTROL_DISABLED, rokuControlFailure("disabled"))
        assertEquals(ConnectCode.ROKU_CONTROL_LIMITED, rokuControlFailure(" Limited "))
        assertNull(rokuControlFailure("enabled"))
        assertNull(rokuControlFailure("permissive"))
        assertNull(rokuControlFailure(null))
    }

    @Test fun `Roku serial is read from the SSDP USN header`() {
        val reply = "HTTP/1.1 200 OK\r\nST: roku:ecp\r\nUSN: uuid:roku:ecp:X00000ABC123\r\nLOCATION: http://10.0.0.2:8060/\r\n\r\n"
        assertEquals("X00000ABC123", rokuSerialFromSsdp(reply))
        assertNull(rokuSerialFromSsdp("HTTP/1.1 200 OK\r\nST: roku:ecp\r\n\r\n"))
    }
}
