package dev.atvremote.protocol.airplay.audio

import dev.atvremote.protocol.audio.AudioClock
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
 * Arguments: seconds, clock error in parts per million, then one `host` or `host:classic` each.
 * `+N@host` joins N seconds in, and `-N@host` leaves then.
 */
fun main(args: Array<String>): Unit = runBlocking {
    val seconds = args[0].toInt()
    val ppm = args[1].toDouble()
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    val began = System.nanoTime()
    val clock = AudioClock(nanoTime = { began + ((System.nanoTime() - began) * (1 + ppm / 1e6)).toLong() })
    val feed = SpeakerGroup.feed()
    val group = SpeakerGroup(scope, feed, clock)

    // Noise never repeats, so lining up two recordings of it gives one clear answer.
    Thread {
        val random = Random(1)
        var written = 0L
        while (true) {
            val due = (System.nanoTime() - began) * 441 / 10_000_000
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
    for (arg in args.drop(2)) {
        val change = Regex("(?:([+-]\\d+)@)?(.+)").matchEntire(arg)!!
        val at = change.groupValues[1].toIntOrNull() ?: 0
        val (host, kind) = (change.groupValues[2] + ":").split(":")
        val target = SpeakerTarget(host, host, airPlay2 = kind != "classic")
        if (at <= 0) group.add(target, 1.0)
        if (at != 0) scope.launch {
            delay(abs(at) * 1000L)
            if (at > 0) group.add(target, 1.0) else group.remove(host)
        }
    }
    delay(seconds * 1000L)
    group.stop()
    kotlin.system.exitProcess(0)
}
