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
import com.privateremote.appletv.specs.NativeGyroSpec
import java.io.File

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

    override fun getName() = NAME

    private fun folder() = File(reactApplicationContext.getExternalFilesDir(null), "gyro").apply { mkdirs() }

    override fun start() {
        sensors.unregisterListener(this)
        for (type in TYPES.keys) sensors.getDefaultSensor(type)?.let { sensors.registerListener(this, it, 5_000, handler) }
        window(true)
    }

    override fun stop() {
        sensors.unregisterListener(this)
        handler.post { keeping = false }
        window(false)
    }

    /** Twisting the phone would otherwise rotate the screen in the middle of a movement. */
    private fun window(active: Boolean) {
        val activity = reactApplicationContext.currentActivity ?: return
        activity.runOnUiThread {
            activity.requestedOrientation = if (active) ActivityInfo.SCREEN_ORIENTATION_LOCKED else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            if (active) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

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
        @Suppress("DEPRECATION")
        val rotation = reactApplicationContext.currentActivity?.windowManager?.defaultDisplay?.rotation ?: -1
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
