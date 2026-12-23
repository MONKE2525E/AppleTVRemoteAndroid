package com.privateremote.appletv.gyro

import android.content.Context
import android.content.pm.ActivityInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.HandlerThread
import android.view.WindowManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.privateremote.appletv.specs.NativeGyroSpec
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

/** Prototype. Takes go to the app's external files folder, which adb can read without root. */
class GyroModule(context: ReactApplicationContext) : NativeGyroSpec(context), SensorEventListener {
    private val sensors = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val thread = HandlerThread("gyro").apply { start() }
    private val handler = Handler(thread.looper)

    // Touched only on the sensor thread.
    private val rows = StringBuilder()
    private var gyroSamples = 0
    private var keeping = false
    private var startedAt = 0L
    private var gravity: FloatArray? = null
    private var detector: GyroDetector? = null
    private var listeningTo = -1
    private var lastSample = 0L

    private val presses = AtomicInteger()

    override fun getName() = NAME

    private fun folder() = File(reactApplicationContext.getExternalFilesDir(null), "gyro").apply { mkdirs() }

    override fun start(keepScreenOn: Boolean) {
        sensors.unregisterListener(this)
        for (type in TYPES.keys) sensors.getDefaultSensor(type)?.let { sensors.registerListener(this, it, 5_000, handler) }
        window(true, keepScreenOn)
    }

    override fun stop() {
        sensors.unregisterListener(this)
        stopListening()
        handler.post { keeping = false; gravity = null }
        window(false, false)
    }

    /** Twisting the phone would otherwise rotate the screen in the middle of a movement. */
    private fun window(active: Boolean, keepScreenOn: Boolean) {
        val activity = reactApplicationContext.currentActivity ?: return
        activity.runOnUiThread {
            activity.requestedOrientation = if (active) ActivityInfo.SCREEN_ORIENTATION_LOCKED else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            if (keepScreenOn) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    override fun listen() {
        val now = android.os.SystemClock.elapsedRealtimeNanos()
        val press = presses.incrementAndGet()
        handler.post {
            detector = null
            rows.setLength(0)
            gyroSamples = 0
            keeping = true
            startedAt = now
            listeningTo = press
        }
    }

    override fun stopListening() {
        val press = presses.getAndIncrement()
        val rotation = screenRotation()
        handler.post {
            if (listeningTo != press) return@post
            listeningTo = -1
            keeping = false
            if (gyroSamples > 0) runCatching { keepPress(rotation) }
        }
    }

    /** The last 300 presses, with what fired, so a wrong command can be traced afterwards. */
    private fun keepPress(rotation: Int) {
        val folder = File(reactApplicationContext.getExternalFilesDir(null), "gyro-live").apply { mkdirs() }
        File(folder, "${System.currentTimeMillis()}.csv").writeText("# {\"label\":\"live\"}\n# screenRotation=$rotation\nsensor,us,x,y,z,w\n$rows")
        folder.listFiles().orEmpty().sortedBy { it.name }.dropLast(300).forEach { it.delete() }
    }

    /** Any later press or release changes the count, which stops this at once, even with samples still queued. */
    private fun detect(event: SensorEvent) {
        if (listeningTo != presses.get()) return
        if (event.sensor.type != Sensor.TYPE_GYROSCOPE || event.timestamp < startedAt) return
        val held = gravity ?: return
        val current = detector ?: GyroDetector(held, screenRotation()).also { detector = it; lastSample = event.timestamp }
        val movement = current.add(event.values[0], event.values[1], event.values[2], (event.timestamp - lastSample) / 1e9)
        lastSample = event.timestamp
        if (movement != null) rows.append("# fired ").append((event.timestamp - startedAt) / 1000).append(' ').append(movement)
            // How long the sample took to get here, and the clock, to compare with when the TV gets the command.
            .append(' ').append((android.os.SystemClock.elapsedRealtimeNanos() - event.timestamp) / 1000)
            .append(' ').append(System.currentTimeMillis()).append('\n')
        if (movement == null || listeningTo != presses.get()) return
        reactApplicationContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit("gyroMovement", movement)
    }

    @Suppress("DEPRECATION")
    private fun screenRotation() = reactApplicationContext.currentActivity?.windowManager?.defaultDisplay?.rotation ?: 0

    override fun begin() {
        val now = android.os.SystemClock.elapsedRealtimeNanos()
        handler.post {
            rows.setLength(0)
            gyroSamples = 0
            startedAt = now
            keeping = true
        }
    }

    override fun discard() {
        handler.post { keeping = false }
    }

    override fun save(name: String, meta: String, promise: Promise) {
        val rotation = screenRotation()
        handler.post {
            keeping = false
            runCatching {
                File(folder(), "$name.csv").writeText("# $meta\n# screenRotation=$rotation\nsensor,us,x,y,z,w\n$rows")
            }.onSuccess { promise.resolve(gyroSamples.toDouble()) }.onFailure { promise.reject("GYRO_SAVE_FAILED", it) }
        }
    }

    override fun remove(name: String) {
        handler.post { File(folder(), "$name.csv").delete() }
    }

    override fun listTakes(promise: Promise) {
        val names = folder().list().orEmpty().filter { it.endsWith(".csv") }.sorted()
        promise.resolve(Arguments.createArray().apply { names.forEach { pushString(it.removeSuffix(".csv")) } })
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (event.sensor.type == Sensor.TYPE_GRAVITY) gravity = event.values.copyOf(3)
        detect(event)
        if (!keeping || event.timestamp < startedAt) return
        if (event.sensor.type == Sensor.TYPE_GYROSCOPE) gyroSamples++
        rows.append(TYPES[event.sensor.type]).append(',').append((event.timestamp - startedAt) / 1000)
        for (i in 0 until minOf(4, event.values.size)) rows.append(',').append(event.values[i])
        rows.append('\n')
    }

    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) {}

    override fun invalidate() {
        stop()
        thread.quitSafely()
        super.invalidate()
    }

    companion object {
        const val NAME = NativeGyroSpec.NAME
        private val TYPES = mapOf(
            Sensor.TYPE_GYROSCOPE to "gyro",
            Sensor.TYPE_ACCELEROMETER to "accel",
            Sensor.TYPE_LINEAR_ACCELERATION to "linear",
            Sensor.TYPE_GRAVITY to "gravity",
            Sensor.TYPE_GAME_ROTATION_VECTOR to "rotation",
        )
    }
}
