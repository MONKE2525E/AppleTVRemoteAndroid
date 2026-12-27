package com.privateremote.appletv

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.IBinder
import android.view.KeyEvent
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.privateremote.appletv.appletv.PlaybackWidget
import kotlinx.coroutines.launch
import com.privateremote.appletv.appletv.VolumeKeyDispatcher
import com.privateremote.appletv.appletv.AppleTVService
import com.privateremote.appletv.speakers.PhoneAudio
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel

@androidx.annotation.OptIn(markerClass = [androidx.media3.common.util.UnstableApi::class])
/** Connects a screen to the TV, and gives the phone's volume keys to whatever it controls. */
abstract class RemoteActivity : ReactActivity() {

  private val activityScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private var serviceBinder: AppleTVService.LocalBinder? = null
  /** Whether the volume keys change the speakers playing the phone's sound. */
  protected open val controlsPhoneAudio: Boolean get() = PhoneAudio.active
  private val volumeKeys = VolumeKeyDispatcher(activityScope,
    send = { up -> if (controlsPhoneAudio) PhoneAudio.nudgeVolume(up) else serviceBinder?.getController()?.nudgeVolume(up) },
    onError = { error ->
      android.util.Log.w("RemoteVolume", "TV volume command failed", error)
      serviceBinder?.reportCommandError("volume", error.javaClass.simpleName)
    },
  )

  private val connection = object : ServiceConnection {
    override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
      serviceBinder = service as AppleTVService.LocalBinder
      serviceBinder?.getController()?.autoReconnectIfPossible()
      serviceBinder?.refreshPlaybackActivity()
      handleWidgetAction()
    }
    override fun onServiceDisconnected(name: ComponentName?) {
      serviceBinder = null
    }
  }

  /** The component registered in index.js. */
  abstract override fun getMainComponentName(): String

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onStart() {
    super.onStart()
    val intent = Intent(this, AppleTVService::class.java)
    bindService(intent, connection, Context.BIND_AUTO_CREATE)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleWidgetAction()
  }

  override fun onResume() {
    super.onResume()
    serviceBinder?.refreshPlaybackActivity()
  }

  override fun onPause() {
    // Leaving the app takes the finger off the button.
    serviceBinder?.getController()?.endHold()
    super.onPause()
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    serviceBinder?.refreshPlaybackActivity()
  }

  private fun handleWidgetAction() {
    val controller = serviceBinder?.getController() ?: return
    if (intent.action != PlaybackWidget.ACTION_PLAY_PAUSE) return
    intent.action = null
    activityScope.launch {
      runCatching { controller.ensureConnected(); controller.playPause() }
        .onFailure { serviceBinder?.reportCommandError("playPause", it.javaClass.simpleName) }
    }
  }

  override fun onStop() {
    volumeKeys.reset()
    runCatching { unbindService(connection) }
    serviceBinder = null
    super.onStop()
  }

  override fun onDestroy() {
    activityScope.cancel()
    super.onDestroy()
  }

  /**
   * While this is open, the hardware volume rocker controls the Apple
   * TV's volume instead of the phone's own media volume -- matches the
   * physical Siri Remote / reference app. Speakers playing the phone's sound
   * come first, because that is the volume being heard. Both onKeyDown and onKeyUp are
   * consumed so no system volume UI ever appears.
   */
  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val volume = event.keyCode == KeyEvent.KEYCODE_VOLUME_UP || event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN
    if (!volume || !controlsPhoneAudio && serviceBinder?.getController()?.handlesVolumeKeys() != true) return super.dispatchKeyEvent(event)
    val up = event.keyCode == KeyEvent.KEYCODE_VOLUME_UP
    when (event.action) {
      KeyEvent.ACTION_DOWN -> volumeKeys.down(up, event.repeatCount > 0)
      KeyEvent.ACTION_UP -> volumeKeys.up(up)
    }
    return true
  }

}
