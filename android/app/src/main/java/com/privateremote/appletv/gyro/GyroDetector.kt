package com.privateremote.appletv.gyro

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sqrt

/**
 * Turns gyro samples from one press into movements. Rates are rad/s, angles degrees.
 * Thresholds were tuned on 112 recorded takes, 56 per hand.
 *
 * Every axis is set from gravity at the press, so the angle the phone is held at doesn't matter.
 * After a movement nothing else counts until the phone has swung back, so returning never fires the opposite.
 */
class GyroDetector(gravity: FloatArray, screenRotation: Int = 0) {
    private val pitchAxis: FloatArray
    private val rollAxis: FloatArray
    private val yawAxis = unit(gravity)

    /** Pitch, roll, yaw: the swing in progress. */
    private val angle = DoubleArray(3)
    private val peak = DoubleArray(3)
    private val rate = DoubleArray(3)

    /** Seconds since an upward swing slowed down, while it could still be a flick or standing up. -1 when there is none. */
    private var raised = -1.0
    private var swinging = false

    // The movement that just fired, and how much of it has been undone.
    private var fired: String? = null
    private var axis = 0
    private var sign = 1
    private var amount = 0.0
    private var back = 0.0
    private var quiet = 0.0

    init {
        // Towards the top of the screen, flattened to the horizon.
        val top = when (screenRotation) {
            1 -> floatArrayOf(1f, 0f, 0f)
            2 -> floatArrayOf(0f, -1f, 0f)
            3 -> floatArrayOf(-1f, 0f, 0f)
            else -> floatArrayOf(0f, 1f, 0f)
        }
        var forward = flatten(top)
        // Held upright, the top points at the ceiling, so forward is out of the back of the phone.
        if (length(forward) < 0.35f) forward = flatten(floatArrayOf(0f, 0f, -1f))
        rollAxis = unit(forward)
        pitchAxis = cross(rollAxis, yawAxis)
    }

    /** Returns up, down, left, right, twist or stand when one is recognised. */
    fun add(x: Float, y: Float, z: Float, seconds: Double): String? {
        val dt = seconds.coerceIn(0.0, 0.05)
        rate[0] = dot(pitchAxis, x, y, z)
        rate[1] = dot(rollAxis, x, y, z)
        rate[2] = dot(yawAxis, x, y, z)
        quiet = if (rate.all { abs(it) < STILL }) quiet + dt else 0.0
        if (fired != null) {
            swingBack(dt)
            return null
        }
        for (k in 0..2) {
            if (k != 0 || !swinging) {
                if (abs(rate[k]) < STILL || rate[k] * angle[k] < 0) { angle[k] = 0.0; peak[k] = 0.0 }
                if (abs(rate[k]) < STILL) continue
            }
            angle[k] += rate[k] * dt * DEGREES
            peak[k] = max(peak[k], abs(rate[k]))
        }
        if (swinging) return upOrStand(dt)

        val biggest = (0..2).maxBy { abs(angle[it]) }
        val size = abs(angle[biggest])
        return when {
            biggest == 1 && size >= 38 && peak[1] >= 6.5 -> fire("twist", 1)
            biggest == 2 && size >= 20 && peak[2] >= 4.6 -> fire(if (angle[2] > 0) "left" else "right", 2)
            biggest == 0 && angle[0] <= -20 && peak[0] >= 4.8 -> fire("down", 0)
            biggest == 0 && angle[0] >= 28 && peak[0] >= 2.5 -> { swinging = true; raised = 0.0; null }
            else -> null
        }
    }

    /** A flick up snaps back at once. A phone that was stood up stays there. */
    private fun upOrStand(dt: Double): String? {
        val flicked = peak[0] >= 4.2
        if (rate[0] < -1.2) return if (flicked) fire("up", 0) else reset()
        if (rate[0] >= STILL) return null
        raised += dt
        if (raised < 0.15) return null
        return if (angle[0] >= 55) fire("stand", 0) else if (flicked) fire("up", 0) else reset()
    }

    private fun swingBack(dt: Double) {
        val outward = rate[axis] * sign
        if (outward < 0) back -= outward * dt * DEGREES
        else if (fired != "stand" && back < 0.4 * amount) amount += outward * dt * DEGREES
        val returned = back >= 0.45 * amount && outward > -STILL
        // Someone who stays where a flick ended has a new resting position. A stood-up phone has to come down first.
        if (returned || fired != "stand" && quiet > 0.8) { fired = null; reset() }
    }

    private fun fire(name: String, k: Int): String {
        fired = name
        axis = k
        sign = if (angle[k] > 0) 1 else -1
        amount = abs(angle[k])
        back = 0.0
        reset()
        return name
    }

    private fun reset(): String? {
        angle.fill(0.0)
        peak.fill(0.0)
        swinging = false
        raised = -1.0
        return null
    }

    private fun flatten(v: FloatArray): FloatArray {
        val up = dot(yawAxis, v[0], v[1], v[2]).toFloat()
        return FloatArray(3) { v[it] - up * yawAxis[it] }
    }

    private companion object {
        const val STILL = 0.6
        const val DEGREES = 180 / PI
        fun length(v: FloatArray) = sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
        fun unit(v: FloatArray) = length(v).let { n -> FloatArray(3) { v[it] / n } }
        fun dot(a: FloatArray, x: Float, y: Float, z: Float) = (a[0] * x + a[1] * y + a[2] * z).toDouble()
        fun cross(a: FloatArray, b: FloatArray) =
            floatArrayOf(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
    }
}
