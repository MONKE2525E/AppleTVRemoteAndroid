package dev.atvremote.protocol.cast

import dev.atvremote.protocol.audio.AudioClock
import dev.atvremote.protocol.audio.SpeakerState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class CastGroupTest {
    /** Stands in for Opus: a counter, so that every packet is different. */
    private class Counter : OpusEncoder {
        var closed = false
        private var count = 0
        override fun encode(pcm: ByteArray) = "packet ${count++}".toByteArray()
        override fun close() { closed = true }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val devices = mutableListOf<FakeCastDevice>()
    private val encoder = Counter()
    private val group = CastGroup(scope, encoder)

    private fun device() = FakeCastDevice().also { devices += it }
    private fun FakeCastDevice.speaker(id: String, hasScreen: Boolean = false) = CastSpeaker(id, "127.0.0.1", port, hasScreen)

    private suspend fun waitFor(id: String, state: (SpeakerState?) -> Boolean) =
        withTimeout(12_000) { group.states.first { state(it[id]) } }

    @AfterTest fun end() {
        runBlocking { group.stop() }
        scope.cancel()
        devices.forEach(FakeCastDevice::close)
    }

    /** The time on the shared clock at which the speaker thinks RTP time [rtp] was recorded. */
    private fun FakeCastStream.Report.timeOf(rtp: Int) = clockNanos + (rtp - rtpTime) * AudioClock.NANOS / CastGroup.SAMPLE_RATE

    @Test fun everySpeakerGetsTheSamePlanEvenIfItJoinsLate() = runBlocking {
        val (a, b) = List(2) { device() }
        group.start()
        group.add(a.speaker("a"), 0.5)
        waitFor("a") { it is SpeakerState.Playing }
        group.add(b.speaker("b", hasScreen = true), 1.0)
        waitFor("b") { it is SpeakerState.Playing }
        delay(1200)

        val streams = listOf(a, b).map { it.stream!! }
        assertEquals(listOf("85CDB22F", "0F5096E8"), streams.map { it.app })
        assertEquals(listOf(0.5, 1.0), listOf(a, b).map { it.level })
        val shared = streams[0].frames.keys.intersect(streams[1].frames.keys)
        assertTrue(shared.size > 40, "${shared.size} shared")
        shared.forEach { assertContentEquals(streams[0].frames[it], streams[1].frames[it]) }
        assertNotEquals(streams[0].offer["aesKey"], streams[1].offer["aesKey"])
        val times = streams.map { it.reports.last().timeOf(shared.first()) }
        assertTrue(kotlin.math.abs(times[0] - times[1]) < 3_000_000, "plans differ by ${times[0] - times[1]} ns")
        // No sound comes before the speaker's timing has been measured and corrected.
        streams.forEach { assertTrue(it.reportsBeforeSound.single() >= 6, "${it.reportsBeforeSound}") }
    }

    @Test fun aLostFrameIsSentAgain() = runBlocking {
        val a = device()
        group.start()
        group.add(a.speaker("a"), 1.0)
        withTimeout(8_000) { while (a.stream == null) delay(5) }
        val stream = a.stream!!
        stream.lose += 10
        waitFor("a") { it is SpeakerState.Playing }
        delay(800)
        assertEquals(listOf(10), stream.lost)
        val times = stream.frames.keys.sorted()
        assertTrue(times.zipWithNext().all { (x, y) -> y - x == CastGroup.FRAMES_PER_PACKET }, "a frame is still missing")
    }

    @Test fun oneSpeakerFailingLeavesTheOthersAloneAndComesBack() = runBlocking {
        val (a, b) = List(2) { device() }
        group.start()
        group.add(a.speaker("a"), 1.0)
        group.add(b.speaker("b"), 1.0)
        waitFor("a") { it is SpeakerState.Playing }
        waitFor("b") { it is SpeakerState.Playing }
        val old = b.stream!!
        b.hangUp()
        waitFor("b") { it is SpeakerState.Lost }
        assertIs<SpeakerState.Playing>(group.states.value["a"])
        waitFor("b") { it is SpeakerState.Playing }
        assertNotEquals(old.session, b.stream!!.session)
        assertIs<SpeakerState.Playing>(group.states.value["a"])
    }

    @Test fun aSpeakerThatStopsReceivingIsNoticed() = runBlocking {
        val a = device()
        group.start()
        group.add(a.speaker("a"), 1.0)
        waitFor("a") { it is SpeakerState.Playing }
        a.stream!!.silent = true
        waitFor("a") { it is SpeakerState.Lost }
        Unit
    }

    @Test fun aSpeakerSomeoneElseTakesIsLeftAlone() = runBlocking {
        val a = device()
        group.start()
        group.add(a.speaker("a"), 1.0)
        waitFor("a") { it is SpeakerState.Playing }
        a.endStream()
        a.tellReceiver()
        waitFor("a") { it == SpeakerState.Taken }
        delay(2_500)
        assertNull(a.stream)
        assertEquals(SpeakerState.Taken, group.states.value["a"])
    }

    @Test fun leavingEndsOnlyThatSpeaker() = runBlocking {
        val (a, b) = List(2) { device() }
        group.start()
        group.add(a.speaker("a"), 1.0)
        group.add(b.speaker("b"), 1.0)
        waitFor("a") { it is SpeakerState.Playing }
        waitFor("b") { it is SpeakerState.Playing }
        group.remove("b")
        assertNull(b.stream)
        assertTrue(a.stream != null)
        assertEquals(setOf("a"), group.states.value.keys)
        group.stop()
        delay(100)
        assertTrue(encoder.closed)
    }
}

class CastTimingTest {
    private val ms = 1_000_000L

    @Test fun ordinaryRoundTripsAreHalved() {
        val travel = Travel()
        listOf(40, 44, 38, 42, 40).forEachIndexed { i, it -> travel.add(it * ms, i * 60 * ms) }
        assertTrue(travel.known)
        assertEquals(20.0, travel.nanos / 1e6, 0.5)
    }

    @Test fun oneSlowStartCountsAgainstTheSpeaker() {
        val travel = Travel()
        listOf(95, 40, 40, 40, 40).forEachIndexed { i, it -> travel.add(it * ms, i * 60 * ms) }
        // The way there took 75 of the 95, and the speaker is still holding on to that.
        assertEquals(70.0, travel.nanos / 1e6, 2.0)
        // Half a minute later it has mostly forgotten.
        for (i in 1..120) travel.add(40 * ms, i * 500 * ms)
        assertEquals(27.0, travel.nanos / 1e6, 2.0)
    }

    @Test fun nonsenseIsIgnored() {
        val travel = Travel()
        travel.add(-5, 0)
        travel.add(5_000 * ms, 0)
        assertEquals(0, travel.nanos)
    }

    @Test fun frameNumbersAreRebuiltFromEightBits() {
        assertEquals(-1, CastPackets.expand(255, 0))
        assertEquals(255, CastPackets.expand(255, 260))
        assertEquals(260, CastPackets.expand(4, 260))
        assertEquals(1_000_000, CastPackets.expand(1_000_000 and 0xFF, 1_000_100))
    }

    @Test fun damagedFeedbackIsIgnored() {
        assertNull(CastPackets.feedback(ByteArray(3), 3, 1))
        assertNull(CastPackets.feedback(byteArrayOf(0x8F.toByte(), 206.toByte(), 0x7F, 0x7F, 1, 2, 3, 4), 8, 1))
        assertNull(CastPackets.feedback(ByteArray(64), 64, 1))
    }

    @Test fun everyFrameIsEncryptedDifferently() {
        val cipher = CastCipher(ByteArray(16) { it.toByte() }, ByteArray(16) { (it * 3).toByte() })
        val sound = ByteArray(100) { it.toByte() }
        assertContentEquals(sound, cipher.apply(7, cipher.apply(7, sound)))
        assertTrue(!cipher.apply(7, sound).contentEquals(cipher.apply(8, sound)))
    }
}
