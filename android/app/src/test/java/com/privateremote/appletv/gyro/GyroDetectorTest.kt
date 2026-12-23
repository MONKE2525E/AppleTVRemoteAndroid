package com.privateremote.appletv.gyro

import java.io.File
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test

class GyroDetectorTest {
    private val rest = listOf(0f, 0f, 0f)
    private val flat = floatArrayOf(0f, 0f, 9.8f)

    /** Each swing is a pitch, roll and yaw rate held for a number of 5 ms samples. */
    private fun run(vararg swings: Pair<List<Float>, Int>, moving: Boolean = false): List<String> {
        val detector = GyroDetector(flat)
        return (listOf(rest to if (moving) 0 else 5) + swings).flatMap { (rate, count) -> List(count) { detector.add(rate[0], rate[1], rate[2], 0.005) } }.filterNotNull()
    }

    @Test fun `returning never fires the opposite`() {
        assertEquals(listOf("left"), run(listOf(0f, 0f, 8f) to 25, rest to 40, listOf(0f, 0f, -8f) to 25, rest to 60))
        assertEquals(listOf("down"), run(listOf(-8f, 0f, 0f) to 25, listOf(8f, 0f, 0f) to 25, rest to 60))
        assertEquals(listOf("twist"), run(listOf(0f, 10f, 0f) to 26, listOf(0f, -10f, 0f) to 26, rest to 60))
    }

    @Test fun `standing up fires once, however long it stays up`() {
        assertEquals(listOf("stand"), run(listOf(5f, 0f, 0f) to 55, rest to 1000, listOf(-7f, 0f, 0f) to 40, rest to 60))
        assertEquals(listOf("up"), run(listOf(8f, 0f, 0f) to 25, listOf(-8f, 0f, 0f) to 25, rest to 60))
    }

    @Test fun `up, down and standing up stay apart`() {
        fun pitch(rate: Float, count: Int) = listOf(rate, 0f, 0f) to count
        // A wobble at the top is not a flick coming back.
        assertEquals(listOf("stand"), run(pitch(6f, 50), pitch(-2.5f, 12), pitch(2.5f, 12), rest to 300))
        // Pausing before coming back is not a second command.
        assertEquals(listOf("down"), run(pitch(-8f, 25), rest to 200, pitch(8f, 25), rest to 60))
        assertEquals(listOf("up"), run(pitch(8f, 25), rest to 200, pitch(-8f, 25), rest to 60))
        // Pressed while the phone was still coming back.
        assertEquals(emptyList<String>(), run(pitch(8f, 25), rest to 60, moving = true))
        assertEquals(emptyList<String>(), run(pitch(-8f, 25), rest to 60, moving = true))
        // A wind-up before a flick down.
        assertEquals(listOf("down"), run(pitch(4.5f, 24), pitch(-10f, 32), pitch(7f, 24), rest to 60))
    }

    @Test fun `a hand that drifts during a long hold still flicks both ways`() {
        fun pitch(rate: Float, count: Int) = listOf(rate, 0f, 0f) to count
        for (drift in listOf(0.4f, -0.4f)) {
            assertEquals(listOf("down"), run(pitch(drift, 400), pitch(-5f, 20), pitch(4f, 25), rest to 60))
            assertEquals(listOf("up"), run(pitch(drift, 400), pitch(6f, 25), pitch(-6f, 25), rest to 60))
        }
    }

    @Test fun `a small flick counts when it is quick, and a slow drift never does`() {
        // 13 degrees in 50 ms, then the same distance or more taken slowly.
        fun yaw(rate: Float, count: Int) = listOf(0f, 0f, rate) to count
        fun pitch(rate: Float, count: Int) = listOf(rate, 0f, 0f) to count
        assertEquals(listOf("right"), run(yaw(-4.5f, 11), yaw(4f, 12), rest to 60))
        assertEquals(listOf("down"), run(pitch(-4.5f, 11), pitch(4f, 12), rest to 60))
        assertEquals(listOf("up"), run(pitch(5f, 13), pitch(-4f, 16), rest to 60))
        assertEquals(emptyList<String>(), run(yaw(-1.5f, 60), yaw(1.5f, 60), rest to 60))
        // Lowered to a lap: ends up fast, but takes its time getting there.
        assertEquals(emptyList<String>(), run(pitch(-1.5f, 30), pitch(-3.9f, 30), rest to 60))
    }

    @Test fun `repeated flicks each count`() {
        val flick = arrayOf(listOf(0f, 0f, -8f) to 25, listOf(0f, 0f, 6f) to 33)
        assertEquals(listOf("right", "right", "right"), run(*flick, *flick, *flick))
    }

    /** GYRO_TAKES=folder of recorded takes prints a score. */
    @Test fun `recorded takes`() {
        val folder = System.getenv("GYRO_TAKES")
        assumeTrue(folder != null)
        val report = File(folder!!).listFiles()!!.filter { it.extension == "csv" }.sorted().map { file ->
            val rows = file.readLines().drop(3).map { it.split(',') }
            fun values(row: List<String>) = FloatArray(3) { row[it + 2].toFloat() }
            val detector = GyroDetector(values(rows.first { it[0] == "gravity" }))
            var last: Long? = null
            val seen = rows.filter { it[0] == "gyro" }.mapNotNull { row ->
                val now = row[1].toLong()
                val (x, y, z) = values(row)
                detector.add(x, y, z, (now - (last ?: now)) / 1e6).also { last = now }
            }
            val label = file.name.split('_')[1]
            val wanted = when {
                label.startsWith("none") -> emptyList()
                label.startsWith("twist") -> listOf("twist")
                label.endsWith("3") -> List(3) { label.dropLast(1) }
                else -> listOf(label)
            }
            "${if (seen == wanted) "ok" else "MISS"} ${file.nameWithoutExtension} $seen"
        }
        File(folder, "score.txt").writeText(report.joinToString("\n"))
    }
}
