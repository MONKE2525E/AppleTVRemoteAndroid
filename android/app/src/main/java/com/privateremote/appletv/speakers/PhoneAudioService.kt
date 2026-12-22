package com.privateremote.appletv.speakers

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.core.content.IntentCompat
import com.privateremote.appletv.MiniRemoteActivity
import com.privateremote.appletv.R
import com.privateremote.appletv.appletv.AndroidDeviceDiscovery
import com.privateremote.appletv.appletv.CredentialStore
import com.privateremote.appletv.appletv.logUncaught
import dev.atvremote.protocol.airplay.audio.AirPlayGroup
import dev.atvremote.protocol.airplay.audio.AirPlaySpeaker
import dev.atvremote.protocol.airplay.audio.AirPlayTvPlayer
import dev.atvremote.protocol.audio.PcmFeed
import dev.atvremote.protocol.cast.CastGroup
import dev.atvremote.protocol.cast.CastSpeaker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** Records what the phone plays and sends it to speakers, with the screen on or off, until it is stopped. */
@RequiresApi(29)
class PhoneAudioService : Service() {
    /** One mix being played, from the recording to the speakers. */
    private class Run(val player: MixPlayer, val onTvPlayer: Boolean, val capture: PhoneCapture, val publishing: Job)

    private val main = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default + logUncaught("PhoneAudio"))
    private val sound = MutableStateFlow(Sound.QUIET)
    private val onPhone = MutableStateFlow(false)
    private lateinit var audio: AudioManager
    private lateinit var mute: PhoneMute
    private lateinit var wake: PowerManager.WakeLock
    private lateinit var wifi: WifiManager.WifiLock
    private var projection: MediaProjection? = null
    @Volatile private var run: Run? = null
    /** Speakers being told it is over, and what plays after them. */
    private var ending: Job? = null
    private var next: Mix? = null
    internal val player: MixPlayer? get() = run?.player

    private val captureEnded = object : MediaProjection.Callback() {
        // Stopped from the status bar, or by another app that started sharing the screen.
        override fun onStop() { stop() }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        audio = getSystemService(AudioManager::class.java)
        mute = PhoneMute(applicationContext) { onPhone.value = true }
        wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tvremote:phone-audio")
        // The low latency mode only works with the screen on.
        @Suppress("DEPRECATION")
        wifi = (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
            .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "tvremote:phone-audio")
        PhoneAudio.service = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> begin(intent)
            ACTION_STOP -> stop()
            ACTION_LOUDER -> PhoneAudio.nudgeVolume(true)
            ACTION_QUIETER -> PhoneAudio.nudgeVolume(false)
            else -> {
                // Android brought the service back after the app was killed. It can't record again without asking.
                PhoneMute.undo(this)
                stopSelf()
            }
        }
        return if (projection != null) START_STICKY else START_NOT_STICKY
    }

    private fun begin(intent: Intent) {
        val mix = PhoneAudio.requested ?: return stopSelf()
        try {
            startForeground(NOTIFICATION, notification(mix.name, Sound.QUIET), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
            if (projection == null) {
                val consent = requireNotNull(IntentCompat.getParcelableExtra(intent, EXTRA_CONSENT, Intent::class.java))
                projection = getSystemService(MediaProjectionManager::class.java)
                    .getMediaProjection(android.app.Activity.RESULT_OK, consent)!!
                    .also { it.registerCallback(captureEnded, main) }
            }
            @Suppress("WakelockTimeout") // Ends with the service, however long the music is.
            if (!wake.isHeld) wake.acquire()
            if (!wifi.isHeld) wifi.acquire()
            play(mix)
        } catch (e: Exception) {
            Log.w(TAG, "Phone audio didn't start", e)
            stop(PhoneAudioEnd.FAILED)
        }
    }

    internal fun switchTo(mix: Mix) {
        main.post {
            if (projection == null) return@post
            try { play(mix) } catch (e: Exception) {
                Log.w(TAG, "Phone audio didn't switch", e)
                stop(PhoneAudioEnd.FAILED)
            }
        }
    }

    /**
     * Speakers that stay keep playing. A different system or player needs a new recording, at the speed it wants,
     * and starts once the old speakers have stopped.
     */
    private fun play(mix: Mix) {
        val current = run
        if (current != null && current.onTvPlayer == mix.onTvPlayer && current.player.mix.value.let { it.id == mix.id && it.system == mix.system }) {
            current.player.update(mix)
            return
        }
        run = null
        mute.set(!onPhone.value)
        if (current != null) ending = end(current)
        val waiting = ending
        if (waiting == null) {
            run = launchRun(mix)
            return
        }
        // Someone picking again while the old ones stop only changes what comes next.
        val alreadyWaiting = next != null
        next = mix
        if (alreadyWaiting) return
        scope.launch {
            withTimeoutOrNull(GOODBYE_MILLIS) { waiting.join() }
            main.post {
                val wanted = next ?: return@post
                next = null
                ending = null
                if (projection == null) return@post
                try { run = launchRun(wanted) } catch (e: Exception) {
                    Log.w(TAG, "Phone audio didn't switch", e)
                    stop(PhoneAudioEnd.FAILED)
                }
            }
        }
    }

    private fun launchRun(mix: Mix): Run {
        val urgent = { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO) }
        val feed: PcmFeed
        val output: SpeakerOutput
        when (mix.system) {
            SpeakerSystem.AIRPLAY -> {
                val credentials = CredentialStore(this)
                val group = if (mix.onTvPlayer) AirPlayTvPlayer(scope, PhoneAacEncoder(), deviceName = "Android", onSenderThread = urgent)
                else AirPlayGroup(scope, deviceName = "Android", onSenderThread = urgent)
                feed = group.feed
                output = GroupOutput(group) { AirPlaySpeaker(it.id, it.address, it.port, credentials.loadAirPlay(it.id), it.airPlay2) }
                group.start()
            }
            SpeakerSystem.CAST -> {
                val group = CastGroup(scope, PhoneOpusEncoder(), onSenderThread = urgent)
                feed = group.feed
                output = GroupOutput(group) { CastSpeaker(it.id, it.address, it.port, it.hasScreen) }
                group.start()
            }
        }
        val discovery = AndroidDeviceDiscovery(this)
        val player = MixPlayer(scope, mix, output, find = { discovery.scan(SEARCH_MILLIS) }, onEnd = {
            stop(when (it) {
                MixEnd.TAKEN -> PhoneAudioEnd.TAKEN
                MixEnd.LOST -> PhoneAudioEnd.LOST
                MixEnd.LOCKED -> null
            })
        })
        sound.value = Sound.QUIET
        val capture = PhoneCapture(requireNotNull(projection), feed.sampleRate, audio,
            onPcm = { pcm, length -> feed.write(pcm, 0, length) },
            onSound = { sound.value = it },
            onFailure = { stop(PhoneAudioEnd.FAILED) })
        capture.start()
        val publishing = scope.launch {
            combine(player.mix, player.states, sound, onPhone) { current, speakers, heard, aloud -> PhoneAudioState(current, speakers, heard, aloud) }
                .collect { next ->
                    val last = PhoneAudio.state.value
                    PhoneAudio.state.value = next
                    if (last?.sound != next.sound || last.mix.name != next.mix.name) {
                        getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification(next.mix.name, next.sound))
                    }
                }
        }
        return Run(player, mix.onTvPlayer, capture, publishing)
    }

    private fun end(run: Run): Job {
        run.publishing.cancel()
        run.capture.stop()
        return scope.launch { run.player.stop() }
    }

    internal fun setOnPhone(on: Boolean) {
        onPhone.value = on
        mute.set(!on)
    }

    internal fun stop(reason: PhoneAudioEnd? = null) {
        main.post { finish(reason) }
    }

    private fun finish(reason: PhoneAudioEnd?) {
        // Otherwise the music would carry on out loud from wherever the phone is.
        if (!onPhone.value && sound.value == Sound.PLAYING) pauseMusic()
        mute.release()
        val ended = run?.let(::end) ?: ending
        run = null
        ending = null
        next = null
        projection?.unregisterCallback(captureEnded)
        projection?.stop()
        projection = null
        PhoneAudio.state.value = null
        reason?.let(PhoneAudio.ends::tryEmit)
        scope.launch {
            // Speakers are told it is over before the network can go to sleep.
            withTimeoutOrNull(GOODBYE_MILLIS) { ended?.join() }
            main.post {
                // It may have been started again in the meantime.
                if (projection == null) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                }
            }
        }
    }

    /** Taking the audio focus is how Android asks whatever is playing to pause. */
    private fun pauseMusic() {
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build())
            .build()
        audio.requestAudioFocus(request)
        audio.abandonAudioFocusRequest(request)
    }

    override fun onDestroy() {
        mute.release()
        run?.capture?.stop()
        PhoneAudio.state.value = null
        if (PhoneAudio.service === this) PhoneAudio.service = null
        if (wake.isHeld) wake.release()
        if (wifi.isHeld) wifi.release()
        scope.cancel()
        super.onDestroy()
    }

    private fun notification(name: String, sound: Sound): Notification {
        // Android hides quieter channels from the lock screen by default. This one still makes no sound.
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, "Phone audio", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "Shown while your phone's sound plays on speakers"
                setSound(null, null)
                enableVibration(false)
            })
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        fun action(label: String, action: String) = Notification.Action.Builder(null, label,
            PendingIntent.getService(this, action.hashCode(), Intent(this, PhoneAudioService::class.java).setAction(action), flags)).build()
        val text = when (sound) {
            Sound.PLAYING -> "Playing your phone's sound"
            Sound.QUIET -> "Play something on your phone"
            Sound.BLOCKED -> "The app that's playing doesn't allow this"
        }
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_speaker)
            .setContentTitle(name)
            .setContentText(text)
            .setContentIntent(MiniRemoteActivity.open(this, MiniRemoteActivity.Mode.PHONE_AUDIO))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .addAction(action("Quieter", ACTION_QUIETER))
            .addAction(action("Louder", ACTION_LOUDER))
            .addAction(action("Stop", ACTION_STOP))
            .apply { if (Build.VERSION.SDK_INT >= 31) setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE) }
            .build()
    }

    companion object {
        private const val TAG = "PhoneAudio"
        private const val NOTIFICATION = 103
        private const val CHANNEL = "phone_audio"
        private const val SEARCH_MILLIS = 4_000L
        private const val GOODBYE_MILLIS = 3_000L
        const val EXTRA_CONSENT = "consent"
        const val ACTION_START = "com.privateremote.PHONE_AUDIO_START"
        const val ACTION_STOP = "com.privateremote.PHONE_AUDIO_STOP"
        const val ACTION_LOUDER = "com.privateremote.PHONE_AUDIO_LOUDER"
        const val ACTION_QUIETER = "com.privateremote.PHONE_AUDIO_QUIETER"
    }
}
