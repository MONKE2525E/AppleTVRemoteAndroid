package com.privateremote.appletv

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Bundle
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.privateremote.appletv.speakers.PhoneAudio

/** A see-through window for the sheet that opens over other apps. Drawn by src/mini/MiniRemote.tsx. */
@androidx.annotation.OptIn(markerClass = [androidx.media3.common.util.UnstableApi::class])
class MiniRemoteActivity : RemoteActivity() {
  /** What it was opened from, which is also what it controls. */
  enum class Mode(val wireValue: String) { TV("tv"), PHONE_AUDIO("phoneAudio") }

  private val mode get() = Mode.entries.firstOrNull { it.name == intent.action } ?: Mode.TV

  override val controlsPhoneAudio get() = mode == Mode.PHONE_AUDIO && PhoneAudio.active

  override fun getMainComponentName(): String = "MiniRemote"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      object : DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled) {
        override fun getLaunchOptions() = Bundle().apply { putString("mode", mode.wireValue) }
      }

  companion object {
    /** Starts over when it is already open, because the other mode is another sheet. */
    fun open(context: Context, mode: Mode): PendingIntent = PendingIntent.getActivity(context, 0,
      Intent(context, MiniRemoteActivity::class.java).setAction(mode.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }
}
