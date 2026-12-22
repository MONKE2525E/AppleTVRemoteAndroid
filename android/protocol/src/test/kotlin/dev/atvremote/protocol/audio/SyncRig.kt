package dev.atvremote.protocol.audio

import dev.atvremote.protocol.airplay.audio.AirPlayGroup
import dev.atvremote.protocol.airplay.audio.AirPlaySpeaker
import dev.atvremote.protocol.cast.CastGroup
import dev.atvremote.protocol.cast.CastSpeaker
import dev.atvremote.protocol.cast.OpusEncoder
import io.github.jaredmdobson.concentus.OpusApplication
import io.github.jaredmdobson.concentus.OpusSignal
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlin.math.abs
import kotlin.random.Random

/**
 * Plays a test signal to real receivers. It is run by tools/speaker-sync, not by the test task.
 *
 * Arguments: `airplay` or `cast`, seconds, clock error in parts per million, then one
 * `host` each, or `host:classic` for AirPlay 1. `+N@host` joins N seconds in, and `-N@host` leaves then.
 */
fun main(args: Array<String>): Unit = runBlocking {
    val seconds = args[1].toInt()
    val ppm = args[2].toDouble()
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    val began = System.nanoTime()
    val clock = AudioClock(nanoTime = { began + ((System.nanoTime() - began) * (1 + ppm / 1e6)).toLong() })
    if (args[0] == "cast") play(CastGroup(scope, Concentus(), clock), args.drop(3), seconds, began, scope) { host, _ -> CastSpeaker(host, host, 8010) }
    else play(AirPlayGroup(scope, clock), args.drop(3), seconds, began, scope) { host, kind -> AirPlaySpeaker(host, host, airPlay2 = kind != "classic") }
    kotlin.system.exitProcess(0)
}

private class Concentus : OpusEncoder {
    private val encoder = io.github.jaredmdobson.concentus.OpusEncoder(CastGroup.SAMPLE_RATE, 2, OpusApplication.OPUS_APPLICATION_AUDIO)
        .apply { bitrate = CastGroup.BIT_RATE; signalType = OpusSignal.OPUS_SIGNAL_MUSIC }
    private val out = ByteArray(1275)

    override fun encode(pcm: ByteArray): ByteArray =
        out.copyOf(encoder.encode(pcm, 0, CastGroup.FRAMES_PER_PACKET, out, 0, out.size))

    override fun close() = Unit
}

private suspend fun <T : Speaker> play(
    group: SpeakerGroup<T, *>, targets: List<String>, seconds: Int, began: Long, scope: CoroutineScope, speaker: (String, String) -> T,
) {
    val feed = group.feed
    // Noise never repeats, so lining up two recordings of it gives one clear answer.
    Thread {
        val random = Random(1)
        var written = 0L
        while (true) {
            val due = (System.nanoTime() - began) * (feed.sampleRate / 100) / 10_000_000
            val frames = (due - written).toInt()
            if (frames > 0) {
                val pcm = ByteArray(frames * 4)
                for (i in 0 until frames) {
                    val value = random.nextInt(-8000, 8000)
                    for (channel in 0..1) {
                        pcm[i * 4 + channel * 2] = value.toByte()
                        pcm[i * 4 + channel * 2 + 1] = (value shr 8).toByte()
                    }
                }
                feed.write(pcm)
                written = due
            }
            Thread.sleep(10)
        }
    }.apply { isDaemon = true }.start()

    group.start()
    scope.launch { group.states.collect { println("%.1fs %s".format((System.nanoTime() - began) / 1e9, it)) } }
    for (arg in targets) {
        val change = Regex("(?:([+-]\\d+)@)?(.+)").matchEntire(arg)!!
        val at = change.groupValues[1].toIntOrNull() ?: 0
        val (host, kind) = (change.groupValues[2] + ":").split(":")
        val target = speaker(host, kind)
        if (at <= 0) group.add(target, 1.0)
        if (at != 0) scope.launch {
            delay(abs(at) * 1000L)
            if (at > 0) group.add(target, 1.0) else group.remove(host)
        }
    }
    delay(seconds * 1000L)
    group.stop()
}
