package com.privateremote.appletv.speakers

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import androidx.core.content.ContextCompat

/**
 * Keeps the phone itself quiet while its sound plays elsewhere.
 *
 * The mute outlives this process, so it is written down and taken back the next
 * time the app or its service starts.
 */
class PhoneMute(private val context: Context, private val onUnmutedByUser: () -> Unit) {
    private val audio = context.getSystemService(AudioManager::class.java)
    private val prefs = prefs(context)
    private var watching = false

    // Not in the SDK, but sent by every Android version.
    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (!prefs.getBoolean(MUTED, false) || audio.isStreamMute(AudioManager.STREAM_MUSIC)) return
            // Someone turned the phone up with its buttons.
            prefs.edit().remove(MUTED).apply()
            onUnmutedByUser()
        }
    }

    fun set(muted: Boolean) {
        if (muted) {
            if (!watching) {
                watching = true
                ContextCompat.registerReceiver(context, receiver,
                    IntentFilter("android.media.VOLUME_CHANGED_ACTION").apply { addAction("android.media.STREAM_MUTE_CHANGED_ACTION") },
                    ContextCompat.RECEIVER_NOT_EXPORTED)
            }
            // Already silent, so there is nothing to give back later.
            if (audio.isStreamMute(AudioManager.STREAM_MUSIC) || audio.getStreamVolume(AudioManager.STREAM_MUSIC) == 0) return
            prefs.edit().putBoolean(MUTED, true).commit()
            audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, 0)
        } else {
            undo(context)
        }
    }

    fun release() {
        if (watching) context.unregisterReceiver(receiver)
        watching = false
        undo(context)
    }

    companion object {
        private const val MUTED = "phone_muted"
        private fun prefs(context: Context) = context.getSharedPreferences("phone_audio", Context.MODE_PRIVATE)

        fun undo(context: Context) {
            val prefs = prefs(context)
            if (!prefs.getBoolean(MUTED, false)) return
            // Written first, so the receiver doesn't take this for someone pressing a button.
            prefs.edit().remove(MUTED).commit()
            context.getSystemService(AudioManager::class.java).adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0)
        }
    }
}
