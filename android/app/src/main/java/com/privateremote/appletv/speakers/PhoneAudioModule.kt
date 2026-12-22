package com.privateremote.appletv.speakers

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.os.Build
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.privateremote.appletv.appletv.logUncaught
import com.privateremote.appletv.specs.NativePhoneAudioSpec
import dev.atvremote.protocol.audio.SpeakerState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/** Commands and events for [PhoneAudioService]. It keeps playing whatever happens to React Native. */
class PhoneAudioModule(context: ReactApplicationContext) : NativePhoneAudioSpec(context) {
    private class Asking(val mix: Mix, val promise: Promise)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default + logUncaught("PhoneAudioModule"))
    private var asking: Asking? = null

    private val answers: ActivityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != REQUEST) return
            val asked = asking ?: return
            asking = null
            if (resultCode != Activity.RESULT_OK || data == null) return asked.promise.resolve(false)
            PhoneAudio.start(reactApplicationContext, asked.mix, data)
            asked.promise.resolve(true)
        }
    }

    init {
        context.addActivityEventListener(answers)
        // The app was killed while the phone was muted.
        if (PhoneAudio.service == null) PhoneMute.undo(context)
        scope.launch { PhoneAudio.state.collect { emit("phoneAudioChanged", Arguments.createMap().apply { putMap("state", it?.toWritableMap()) }) } }
        scope.launch { PhoneAudio.ends.collect { emit("phoneAudioEnded", Arguments.createMap().apply { putString("reason", it.wireValue) }) } }
    }

    override fun invalidate() {
        reactApplicationContext.removeActivityEventListener(answers)
        scope.cancel()
        super.invalidate()
    }

    override fun start(mix: ReadableMap, promise: Promise) {
        val wanted = mix.toMix()
        if (Build.VERSION.SDK_INT < 29) return promise.reject("NOT_AVAILABLE", "Needs Android 10 or later")
        if (PhoneAudio.switchTo(wanted)) return promise.resolve(true)
        val activity = reactApplicationContext.currentActivity ?: return promise.resolve(false)
        asking?.promise?.resolve(false)
        asking = Asking(wanted, promise)
        val manager = activity.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        // Sharing one app would only give that app's sound.
        val intent = if (Build.VERSION.SDK_INT >= 34) manager.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
        else manager.createScreenCaptureIntent()
        activity.startActivityForResult(intent, REQUEST)
    }

    override fun stop() = PhoneAudio.stop()
    override fun setVolume(level: Double) = PhoneAudio.setVolume(level)
    override fun setSpeakerVolume(id: String, level: Double) = PhoneAudio.setVolume(id, level)
    override fun retry(id: String) = PhoneAudio.retry(id)
    override fun setOnPhone(on: Boolean) = PhoneAudio.setOnPhone(on)

    override fun getState(promise: Promise) =
        promise.resolve(Arguments.createMap().apply { putMap("state", PhoneAudio.state.value?.toWritableMap()) })

    override fun addListener(eventName: String) { /* required by NativeEventEmitter; events are always on */ }
    override fun removeListeners(count: Double) { /* see addListener */ }

    private fun emit(event: String, params: WritableMap) {
        reactApplicationContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(event, params)
    }

    /** Mirrors `PhoneAudioState` in src/speakers/phoneAudio.ts. */
    private fun PhoneAudioState.toWritableMap(): WritableMap = Arguments.createMap().apply {
        putString("id", mix.id)
        putString("name", mix.name)
        putString("system", mix.system.wireValue)
        putDouble("volume", mix.volume)
        putBoolean("onPhone", onPhone)
        putString("sound", sound.wireValue)
        putArray("speakers", Arguments.createArray().apply {
            mix.speakers.forEach { speaker ->
                pushMap(Arguments.createMap().apply {
                    putString("id", speaker.id)
                    putDouble("volume", speaker.volume)
                    // Why it was lost stays here: the reason can hold an address.
                    putString("state", when (val state = speakers[speaker.id]) {
                        SpeakerState.Playing -> "playing"
                        SpeakerState.Taken -> "taken"
                        SpeakerState.Locked -> "locked"
                        is SpeakerState.Lost -> if (state.slow) "slow" else "lost"
                        SpeakerState.Connecting, null -> "connecting"
                    })
                })
            }
        })
    }

    private companion object {
        const val REQUEST = 4207
    }
}
