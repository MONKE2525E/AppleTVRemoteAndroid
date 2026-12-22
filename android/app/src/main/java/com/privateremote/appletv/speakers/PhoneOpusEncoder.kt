package com.privateremote.appletv.speakers

import android.media.MediaCodec
import android.media.MediaFormat
import dev.atvremote.protocol.cast.CastGroup
import dev.atvremote.protocol.cast.OpusEncoder

/** The Opus encoder that comes with Android 10 and later. */
class PhoneOpusEncoder : OpusEncoder {
    private val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS)
    private val info = MediaCodec.BufferInfo()
    private val packets = ArrayDeque<ByteArray>()
    private var frames = 0L

    init {
        codec.configure(
            MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, CastGroup.SAMPLE_RATE, 2).apply {
                setInteger(MediaFormat.KEY_BIT_RATE, CastGroup.BIT_RATE)
                setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, CastGroup.FRAMES_PER_PACKET * 4)
            },
            null, null, MediaCodec.CONFIGURE_FLAG_ENCODE,
        )
        codec.start()
    }

    override fun encode(pcm: ByteArray): ByteArray {
        val input = codec.dequeueInputBuffer(WAIT_MICROS)
        if (input >= 0) {
            codec.getInputBuffer(input)!!.put(pcm)
            codec.queueInputBuffer(input, 0, pcm.size, frames * 1_000_000 / CastGroup.SAMPLE_RATE, 0)
            frames += CastGroup.FRAMES_PER_PACKET
        }
        while (true) {
            // Only worth waiting when there is nothing to send yet.
            val output = codec.dequeueOutputBuffer(info, if (packets.isEmpty()) WAIT_MICROS else 0)
            if (output == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) continue
            if (output < 0) break
            // The first output describes the stream, which speakers are told another way.
            if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                packets += ByteArray(info.size).also { codec.getOutputBuffer(output)!!.apply { position(info.offset) }.get(it) }
            }
            codec.releaseOutputBuffer(output, false)
        }
        return packets.removeFirstOrNull() ?: ByteArray(0)
    }

    override fun close() {
        runCatching { codec.stop() }
        codec.release()
    }

    private companion object {
        const val WAIT_MICROS = 10_000L
    }
}
