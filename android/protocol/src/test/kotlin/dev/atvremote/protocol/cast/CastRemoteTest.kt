package dev.atvremote.protocol.cast

import dev.atvremote.protocol.mrp.PlaybackState
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import java.io.IOException
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class CastRemoteTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val open = mutableListOf<AutoCloseable>()

    @AfterTest fun end() {
        open.forEach(AutoCloseable::close)
        scope.cancel()
    }

    private fun device(fixedVolume: Boolean = false) = FakeCastDevice(fixedVolume = fixedVolume).also { open += it }

    private suspend fun remote(device: FakeCastDevice) = CastRemote("127.0.0.1", device.port, scope).also {
        open += AutoCloseable(it::close)
        it.connect()
    }

    private suspend fun until(condition: () -> Boolean) = withTimeout(5_000) { while (!condition()) delay(5) }

    @Test fun showsWhatIsAlreadyPlaying() = runBlocking {
        val remote = remote(device())
        assertEquals(CastVolume(0.4, muted = false, adjustable = true), remote.volume)
        until { remote.playback != null }
        val now = remote.playback!!.nowPlaying
        assertEquals(listOf("First Song", "Some Band", "Test Music"), listOf(now.title, now.artist, now.appName))
        assertEquals(PlaybackState.PLAYING, now.playbackState)
        assertEquals(200.0, now.duration)
        until { remote.capabilities.nextTrack && remote.capabilities.pause && remote.capabilities.volume }
    }

    @Test fun controlsIt() = runBlocking {
        val device = device()
        val remote = remote(device)
        until { remote.playback != null }
        remote.setVolume(0.7)
        assertEquals(0.7, remote.volume?.level)
        remote.setMuted(true)
        assertEquals(CastVolume(0.7, muted = true, adjustable = true), remote.volume)
        remote.pause()
        assertEquals(PlaybackState.PAUSED, remote.playback?.nowPlaying?.playbackState)
        remote.play()
        assertEquals(PlaybackState.PLAYING, remote.playback?.nowPlaying?.playbackState)
        remote.next()
        assertEquals("Second Song", remote.playback?.nowPlaying?.title)
        remote.previous()
        assertEquals("First Song", remote.playback?.nowPlaying?.title)
    }

    @Test fun followsChangesMadeElsewhere() = runBlocking {
        val device = device()
        val remote = remote(device)
        until { remote.playback != null }
        device.level = 0.1
        device.tellReceiver()
        until { remote.volume?.level == 0.1 }
        device.appOpen = false
        device.tellReceiver()
        until { remote.playback == null }
        assertFalse(remote.capabilities.play)
        assertFailsWith<CastUnsupportedException> { remote.play() }
        device.appOpen = true
        device.tellReceiver()
        until { remote.playback?.nowPlaying?.title == "First Song" }
    }

    @Test fun doesNotOfferWhatTheAppCannotDo() = runBlocking {
        val device = device(fixedVolume = true).also { it.commands = 1 }
        val remote = remote(device)
        until { remote.capabilities.pause }
        assertFalse(remote.capabilities.nextTrack)
        assertFalse(remote.capabilities.volume)
        assertFailsWith<CastUnsupportedException> { remote.next() }
        assertFailsWith<CastUnsupportedException> { remote.setVolume(0.5) }
        assertTrue(device.received.none { it["type"] in setOf("QUEUE_UPDATE", "SET_VOLUME") })
    }

    @Test fun saysWhenTheDeviceGoes() = runBlocking {
        val device = device()
        val remote = CastRemote("127.0.0.1", device.port, scope).also { open += AutoCloseable(it::close) }
        val gone = CompletableDeferred<Throwable>()
        remote.onDisconnect = { gone.complete(it) }
        remote.connect()
        device.hangUp()
        withTimeout(5_000) { gone.await() }
        assertFailsWith<IOException> { remote.setVolume(0.5) }
        // Closing it on purpose is not a loss.
        val second = CastRemote("127.0.0.1", device.port, scope)
        var called = false
        second.onDisconnect = { called = true }
        second.connect()
        second.close()
        delay(100)
        assertFalse(called)
        assertNull(second.playback)
    }
}
