package com.privateremote.appletv.speakers

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.os.Process
import androidx.annotation.RequiresApi
import java.io.IOException

/** Records what the phone's apps play. The phone's own volume makes no difference to it. */
@RequiresApi(29)
class PhoneCapture(
    projection: MediaProjection,
    private val sampleRate: Int,
    private val audio: AudioManager,
    private val onPcm: (ByteArray, Int) -> Unit,
    private val onSound: (Sound) -> Unit,
    private val onFailure: () -> Unit,
) {
    @Volatile private var running = true

    // The caller checks for RECORD_AUDIO.
    @SuppressLint("MissingPermission")
    private val record = AudioRecord.Builder()
        .setAudioPlaybackCaptureConfig(
            AudioPlaybackCaptureConfiguration.Builder(projection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .build(),
        )
        .setAudioFormat(
            AudioFormat.Builder().setSampleRate(sampleRate).setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build(),
        )
        .setBufferSizeInBytes(sampleRate / 5 * 4)
        .build()

    fun start() {
        if (record.state != AudioRecord.STATE_INITIALIZED) throw IOException("Can't record what the phone plays")
        record.startRecording()
        Thread(::read, "phone-audio").start()
    }

    fun stop() {
        running = false
    }

    private fun read() {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
        val pcm = ByteArray(sampleRate / 50 * 4)
        val check = SoundCheck(sampleRate)
        var last = check.sound
        while (running) {
            val length = record.read(pcm, 0, pcm.size)
            if (length < 0) {
                if (running) onFailure()
                break
            }
            onPcm(pcm, length)
            val sound = check.hear(pcm, length) { audio.isMusicActive }
            if (sound != last) onSound(sound)
            last = sound
        }
        record.release()
    }
}
