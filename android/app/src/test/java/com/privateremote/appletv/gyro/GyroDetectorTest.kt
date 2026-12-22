package com.privateremote.appletv.gyro

import java.io.File
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test

class GyroDetectorTest {
    private val flat = floatArrayOf(0f, 0f, 9.8f)

    /** Each swing is a pitch, roll and yaw rate held for a number of 5 ms samples. */
    private fun run(vararg swings: Pair<List<Float>, Int>): List<String> {
        val detector = GyroDetector(flat)
        return swings.flatMap { (rate, count) -> List(count) { detector.add(rate[0], rate[1], rate[2], 0.005) } }.filterNotNull()
    }
    private val rest = listOf(0f, 0f, 0f)

    @Test fun `returning never fires the opposite`() {
        assertEquals(listOf("left"), run(listOf(0f, 0f, 8f) to 25, rest to 40, listOf(0f, 0f, -8f) to 25, rest to 60))
        assertEquals(listOf("down"), run(listOf(-8f, 0f, 0f) to 25, listOf(8f, 0f, 0f) to 25, rest to 60))
        assertEquals(listOf("twist"), run(listOf(0f, 10f, 0f) to 26, listOf(0f, -10f, 0f) to 26, rest to 60))
    }

    @Test fun `standing up fires once, however long it stays up`() {
        assertEquals(listOf("stand"), run(listOf(5f, 0f, 0f) to 55, rest to 1000, listOf(-7f, 0f, 0f) to 40, rest to 60))
        assertEquals(listOf("up"), run(listOf(8f, 0f, 0f) to 25, listOf(-8f, 0f, 0f) to 25, rest to 60))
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
