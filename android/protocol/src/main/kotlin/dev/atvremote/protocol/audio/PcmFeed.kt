package dev.atvremote.protocol.audio

/**
 * Sits between whatever records the sound and the clock that sends it.
 *
 * The two never run at quite the same speed: a phone's audio clock can be off by
 * a few parts in 100,000, which adds up to a fifth of a second in an hour. Left
 * alone the buffer would slowly run dry or overflow. This nudges it back by
 * dropping or repeating single frames, which cannot be heard, and only fills
 * with silence when nothing at all is arriving.
 */
class PcmFeed(
    val sampleRate: Int,
    private val packetFrames: Int,
    private val targetFrames: Int = sampleRate / 10,
    capacityFrames: Int = sampleRate,
) {
    private val data = ByteArray(capacityFrames * FRAME)
    private var start = 0
    private var size = 0
    private var smoothed = targetFrames.toDouble()
    private var primed = false

    @get:Synchronized val bufferedFrames: Int get() = size / FRAME

    /** Whole frames of 16-bit stereo. The oldest sound is dropped if the reader has stopped. */
    @Synchronized
    fun write(pcm: ByteArray, offset: Int = 0, length: Int = pcm.size - offset) {
        val count = length - length % FRAME
        val skip = (count - data.size).coerceAtLeast(0)
        val kept = count - skip
        val overflow = (size + kept - data.size).coerceAtLeast(0)
        start = (start + overflow) % data.size
        size -= overflow
        val end = (start + size) % data.size
        val first = minOf(kept, data.size - end)
        System.arraycopy(pcm, offset + skip, data, end, first)
        System.arraycopy(pcm, offset + skip + first, data, 0, kept - first)
        size += kept
    }

    /** One packet of sound. It is silent until [targetFrames] have arrived, and again after running dry. */
    @Synchronized
    fun read(): ByteArray {
        val out = ByteArray(packetFrames * FRAME)
        if (!primed) {
            if (bufferedFrames < targetFrames) return out
            primed = true
            smoothed = bufferedFrames.toDouble()
        }
        val frames = packetFrames
        // Averaged over about a second, because sound arrives in lumps.
        smoothed += (bufferedFrames - smoothed) * packetFrames / sampleRate
        // Repeat a frame when low and skip one when high.
        val nudge = when {
            smoothed > targetFrames * 1.5 -> 1
            smoothed < targetFrames * 0.5 -> -1
            else -> 0
        }
        if (bufferedFrames < frames + nudge) {
            take(out, 0, size)
            primed = false
            return out
        }
        if (nudge == 0) {
            take(out, 0, out.size)
        } else {
            val half = frames / 2 * FRAME
            take(out, 0, half)
            if (nudge > 0) {
                start = (start + FRAME) % data.size
                size -= FRAME
                take(out, half, out.size - half)
            } else {
                System.arraycopy(out, half - FRAME, out, half, FRAME)
                take(out, half + FRAME, out.size - half - FRAME)
            }
        }
        return out
    }

    private fun take(out: ByteArray, offset: Int, length: Int) {
        val first = minOf(length, data.size - start)
        System.arraycopy(data, start, out, offset, first)
        System.arraycopy(data, 0, out, offset + first, length - first)
        start = (start + length) % data.size
        size -= length
    }

    private companion object {
        const val FRAME = 4 // 16-bit stereo
    }
}
