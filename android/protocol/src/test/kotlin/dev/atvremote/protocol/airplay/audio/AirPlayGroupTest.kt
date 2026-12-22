package dev.atvremote.protocol.airplay.audio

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
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.math.abs
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

class AirPlayGroupTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val speakers = mutableListOf<FakeSpeaker>()
    private val group = AirPlayGroup(scope)

    private fun speaker() = FakeSpeaker().also { speakers += it }
    private fun FakeSpeaker.target(id: String) = AirPlaySpeaker(id, "127.0.0.1", port, airPlay2 = false)

    private suspend fun waitFor(id: String, state: (SpeakerState?) -> Boolean) =
        withTimeout(8_000) { group.states.first { state(it[id]) } }

    @AfterTest fun end() {
        runBlocking { group.stop() }
        scope.cancel()
        speakers.forEach(FakeSpeaker::close)
    }

    @Test fun everySpeakerGetsTheSamePlanEvenIfItJoinsLate() = runBlocking {
        val (a, b) = List(2) { speaker() }
        group.start()
        group.add(a.target("a"), 0.5)
        waitFor("a") { it is SpeakerState.Playing }
        delay(500)
        group.add(b.target("b"), 1.0)
        waitFor("b") { it is SpeakerState.Playing }
        delay(1500)

        // Whatever the moment, both are told the same start for frame zero.
        val starts = listOf(a, b).map { speaker -> speaker.syncs.map { it.startOfStream() } }
        starts.forEach { assertTrue(it.isNotEmpty()) }
        val all = starts.flatten()
        assertTrue(all.max() - all.min() < 50_000, "plans differ by ${all.max() - all.min()} ns")
        // The packet that arrives with a number holds the same sound for both.
        val shared = a.audio.keys.intersect(b.audio.keys)
        assertTrue(shared.size > 100)
        shared.forEach { assertContentEquals(a.audio[it], b.audio[it]) }
        assertTrue("volume: -15.0" in a.volumes.first())
        assertTrue("volume: 0.0" in b.volumes.first())
    }

    @Test fun oneSpeakerFailingLeavesTheOthersAloneAndComesBack() = runBlocking {
        val (a, b) = List(2) { speaker() }
        group.start()
        group.add(a.target("a"), 1.0)
        group.add(b.target("b"), 1.0)
        waitFor("a") { it is SpeakerState.Playing }
        waitFor("b") { it is SpeakerState.Playing }

        b.hangUp()
        waitFor("b") { it is SpeakerState.Lost }
        val before = a.audio.size
        assertIs<SpeakerState.Playing>(group.states.value["a"])
        waitFor("b") { it is SpeakerState.Playing }
        assertEquals(2, b.sessions)
        assertIs<SpeakerState.Playing>(group.states.value["a"])
        // Two seconds passed, and each second is 125 packets.
        assertTrue(a.audio.size - before > 200, "only ${a.audio.size - before} packets")
    }

    @Test fun leavingEndsOnlyThatSpeaker() = runBlocking {
        val (a, b) = List(2) { speaker() }
        group.start()
        group.add(a.target("a"), 1.0)
        group.add(b.target("b"), 1.0)
        waitFor("a") { it is SpeakerState.Playing }
        waitFor("b") { it is SpeakerState.Playing }
        group.remove("b")
        assertEquals(setOf("a"), group.states.value.keys)
        assertTrue("TEARDOWN" in b.requests)
        assertTrue("TEARDOWN" !in a.requests)
    }

    @Test fun aSpeakerThatIsOffIsReportedAndDoesNotBlock() = runBlocking {
        val a = speaker()
        val off = speaker().also(FakeSpeaker::close)
        group.start()
        group.add(off.target("off"), 1.0)
        group.add(a.target("a"), 1.0)
        waitFor("a") { it is SpeakerState.Playing }
        waitFor("off") { it is SpeakerState.Lost }
        group.setVolume("off", 0.2)
        assertEquals(setOf("a", "off"), group.states.value.keys)
    }

    @Test fun aSlowSpeakerGetsTimeAndIsToldFromOneThatIsGone() = runBlocking {
        val late = speaker().apply { setupTakes = 6_000 }
        val stuck = speaker().apply { setupTakes = 60_000 }
        group.start()
        group.add(late.target("late"), 1.0)
        group.add(stuck.target("stuck"), 1.0)
        waitFor("late") { it is SpeakerState.Playing }
        withTimeout(15_000) { group.states.first { (it["stuck"] as? SpeakerState.Lost)?.slow == true } }
        assertIs<SpeakerState.Playing>(group.states.value["late"])
    }

    @Test fun aSpeakerThatWantsACodeIsAskedOnlyOnce() = runBlocking {
        val tv = speaker().apply { wantsCode = true }
        group.start()
        group.add(AirPlaySpeaker("tv", "127.0.0.1", tv.port), 1.0)
        waitFor("tv") { it is SpeakerState.Locked }
        delay(2_500)
        assertEquals(1, tv.sessions)
        assertIs<SpeakerState.Locked>(group.states.value["tv"])
    }

    @Test fun leavingDoesNotWaitForAStuckSpeaker() = runBlocking {
        val stuck = speaker().apply { setupTakes = 60_000 }
        group.start()
        group.add(stuck.target("stuck"), 1.0)
        withTimeout(2_000) { while ("SETUP" !in stuck.requests) delay(10) }
        withTimeout(1_000) { group.remove("stuck") }
    }

    @Test fun missingPacketsAreSentAgain() = runBlocking {
        val a = speaker()
        group.start()
        group.add(a.target("a"), 1.0)
        waitFor("a") { it is SpeakerState.Playing }
        delay(500)
        val lost = a.audio.keys.toList()[5]
        a.askAgain(lost)
        withTimeout(2_000) { while (a.resent[lost] == null) delay(10) }
        // The marker on a session's first packet is not repeated.
        assertContentEquals(a.audio[lost], a.resent[lost])
    }
}

/** Takes the original AirPlay's requests on this machine and notes what it was sent. */
private class FakeSpeaker {
    private val server = ServerSocket(0, 5, InetAddress.getLoopbackAddress())
    private val sound = DatagramSocket(0, InetAddress.getLoopbackAddress())
    private val control = DatagramSocket(0, InetAddress.getLoopbackAddress())
    private val clients = CopyOnWriteArrayList<Socket>()
    @Volatile private var senderControl = 0

    val port get() = server.localPort
    val requests = ConcurrentLinkedQueue<String>()
    val volumes = ConcurrentLinkedQueue<String>()
    val syncs = ConcurrentLinkedQueue<Sync>()
    val audio: MutableMap<Int, ByteArray> = java.util.Collections.synchronizedMap(LinkedHashMap())
    val resent = java.util.concurrent.ConcurrentHashMap<Int, ByteArray>()
    @Volatile var sessions = 0
    @Volatile var setupTakes = 0L
    @Volatile var wantsCode = false

    class Sync(val frame: Int, val nanos: Long) {
        /** Undoes the plan: when frame zero of the RTP count would have been due. */
        fun startOfStream() = nanos - (frame.toLong() and 0xFFFFFFFFL) * AudioClock.NANOS / AirPlayFormat.SAMPLE_RATE
    }

    init {
        daemon { while (true) server.accept().let { clients += it; sessions++; daemon { serve(it) } } }
        daemon {
            receive(sound) { packet -> audio[ByteBuffer.wrap(packet).getShort(2).toInt() and 0xFFFF] = packet.copyOfRange(4, packet.size) }
        }
        daemon {
            receive(control) { packet ->
                val buffer = ByteBuffer.wrap(packet)
                when (packet[1].toInt() and 0xFF) {
                    0xD4 -> syncs += Sync(buffer.getInt(4), AudioClock.fromNtp(buffer.getLong(8)))
                    0xD6 -> resent[buffer.getShort(6).toInt() and 0xFFFF] = packet.copyOfRange(8, packet.size)
                }
            }
        }
    }

    private fun daemon(body: () -> Unit) = Thread { runCatching(body) }.apply { isDaemon = true }.start()

    private fun receive(socket: DatagramSocket, handle: (ByteArray) -> Unit) {
        while (true) DatagramPacket(ByteArray(2048), 2048).let { socket.receive(it); handle(it.data.copyOf(it.length)) }
    }

    private fun serve(client: Socket) {
        val input = client.getInputStream()
        while (true) {
            val head = StringBuilder()
            while (!head.endsWith("\r\n\r\n")) input.read().let { if (it < 0) return; head.append(it.toChar()) }
            fun header(name: String) = Regex("(?im)^$name: *([^\r\n]*)").find(head)?.groupValues?.get(1)
            val body = String(input.readNBytes(header("Content-Length")?.toInt() ?: 0))
            val method = head.takeWhile { it != ' ' }.toString()
            requests += method
            if (method == "SETUP") Thread.sleep(setupTakes)
            if (method == "SET_PARAMETER") volumes += body
            val status = if (wantsCode && "/pair-setup" in head) "470 Connection Authorization Required" else "200 OK"
            val extra = if (method != "SETUP") "" else {
                senderControl = Regex("control_port=(\\d+)").find(head)!!.groupValues[1].toInt()
                "Session: 1\r\nTransport: RTP/AVP/UDP;server_port=${sound.localPort};control_port=${control.localPort}\r\n"
            }
            client.getOutputStream().write("RTSP/1.0 $status\r\nCSeq: ${header("CSeq")}\r\n${extra}Content-Length: 0\r\n\r\n".toByteArray())
        }
    }

    fun askAgain(sequence: Int) {
        val request = ByteBuffer.allocate(8).putInt(0x80D50001.toInt()).putShort(sequence.toShort()).putShort(1).array()
        control.send(DatagramPacket(request, 8, InetAddress.getLoopbackAddress(), senderControl))
    }

    fun hangUp() = clients.forEach { it.close() }

    fun close() {
        server.close()
        hangUp()
        sound.close()
        control.close()
    }
}
