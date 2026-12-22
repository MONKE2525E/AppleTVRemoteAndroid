package com.privateremote.appletv.speakers

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import dev.atvremote.protocol.audio.SpeakerState
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow

data class PhoneAudioState(
    val mix: Mix,
    val speakers: Map<String, SpeakerState>,
    val sound: Sound,
    /** Playing out loud on the phone as well. */
    val onPhone: Boolean,
)

/** Why it stopped without being asked to. */
enum class PhoneAudioEnd(val wireValue: String) { TAKEN("taken"), LOST("lost"), FAILED("failed") }

/** The way into [PhoneAudioService], which runs only while the phone's sound is being sent. */
object PhoneAudio {
    val state = MutableStateFlow<PhoneAudioState?>(null)
    val ends = MutableSharedFlow<PhoneAudioEnd>(extraBufferCapacity = 4, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    @Volatile internal var service: PhoneAudioService? = null
    @Volatile internal var requested: Mix? = null

    val active: Boolean get() = state.value != null

    /** [consent] is what Android's prompt returned. */
    fun start(context: Context, mix: Mix, consent: Intent) {
        requested = mix
        ContextCompat.startForegroundService(context,
            Intent(context, PhoneAudioService::class.java).setAction(PhoneAudioService.ACTION_START).putExtra(PhoneAudioService.EXTRA_CONSENT, consent))
    }

    /** Plays to [mix] from now on. False when nothing is being sent, so Android has to ask first. */
    fun switchTo(mix: Mix): Boolean = service?.takeIf { active }?.switchTo(mix) != null

    fun stop() { service?.stop() }
    fun setVolume(level: Double) { service?.player?.setVolume(level) }
    fun setVolume(id: String, level: Double) { service?.player?.setVolume(id, level) }
    fun retry(id: String) { service?.player?.retry(id) }
    fun setOnPhone(on: Boolean) { service?.setOnPhone(on) }

    fun nudgeVolume(up: Boolean) {
        val volume = state.value?.mix?.volume ?: return
        setVolume(volume + if (up) STEP else -STEP)
    }

    private const val STEP = 0.05
}
