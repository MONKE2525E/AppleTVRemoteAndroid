package com.privateremote.appletv.gyro

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sign
import kotlin.math.sqrt

/**
 * Turns gyro samples from one press into movements. Rates are rad/s, angles degrees.
 * Thresholds were tuned on 112 recorded takes, 56 per hand, and on presses made while standing.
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
    private val age = DoubleArray(3)

    /** Whether the swing got up to speed at once. A flick does however small it is. A drifting or lowered hand doesn't. */
    private val quick = BooleanArray(3)

    /** Pitch since the phone last held still, in degrees. It follows a hand that drifts during a long hold. */
    private var pose = 0.0
    private var calm = 0.0

    /** Seconds the upward swing in progress has been rising. */
    private var rise = 0.0

    // An upward swing that is big enough, until it turns out to be a flick, standing up, or the wind-up to a flick down.
    private var swinging = false
    private var top = 0.0
    private var dropping = false
    private var slow = 0.0
    private var fastestDrop = 0.0

    /** Signs of swings already under way at the press. They belong to the movement before it. */
    private var ignored: IntArray? = null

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
        pose += rate[0] * dt * DEGREES
        quiet = if (rate.all { abs(it) < STILL }) quiet + dt else 0.0
        calm = if (abs(rate[0]) < STILL) calm + dt else 0.0
        if (calm > 0.1 && fired == null && !swinging) pose = 0.0
        val skip = ignored ?: IntArray(3) { if (abs(rate[it]) > 1.5) sign(rate[it]).toInt() else 0 }.also { ignored = it }
        if (fired != null) {
            swingBack(dt)
            return null
        }
        for (k in 0..2) {
            if (rate[k] * skip[k] > STILL) continue
            skip[k] = 0
            if (k == 0 && swinging) continue
            if (abs(rate[k]) < STILL || rate[k] * angle[k] < 0) {
                angle[k] = 0.0
                peak[k] = 0.0
                age[k] = 0.0
                quick[k] = false
                if (k == 0) rise = 0.0
            }
            if (abs(rate[k]) < STILL) continue
            angle[k] += rate[k] * dt * DEGREES
            peak[k] = max(peak[k], abs(rate[k]))
            age[k] += dt
            if (age[k] <= 0.12 && abs(rate[k]) >= if (k == 0 && rate[k] > 0) 4.0 else 3.8) quick[k] = true
            if (k == 0) rise += dt
        }
        if (swinging) return upOrStand(dt)

        val biggest = (0..2).maxBy { abs(angle[it]) }
        val size = abs(angle[biggest])
        return when {
            biggest == 1 && size >= 38 && peak[1] >= 6.5 -> fire("twist", 1)
            biggest == 2 && (size >= 16 && peak[2] >= 3.5 || size >= SMALL && quick[2]) -> fire(if (angle[2] > 0) "left" else "right", 2)
            biggest == 0 && angle[0] < 0 && (size >= 18 && peak[0] >= DOWN_RATE || size >= SMALL && quick[0]) && pose <= -BELOW_REST -> fire("down", 0)
            biggest == 0 && angle[0] > 0 && (size >= 25 && peak[0] >= 2.5 || size >= 15 && quick[0]) && pose >= 12 -> {
                swinging = true
                top = pose
                null
            }
            else -> null
        }
    }

    /**
     * A flick up drops back by a good part of its height. A phone that was stood up stays there, give or take a wobble.
     * A weak swing up that is followed by a bigger one down was the wind-up to a flick down.
     */
    private fun upOrStand(dt: Double): String? {
        if (!dropping && rate[0] >= STILL) {
            angle[0] += rate[0] * dt * DEGREES
            peak[0] = max(peak[0], rate[0])
            rise += dt
        }
        top = max(top, pose)
        if (rate[0] < STILL) slow += dt
        val drop = top - pose
        if (drop > 0) dropping = true
        fastestDrop = max(fastestDrop, -rate[0])
        val flicked = peak[0] >= 3.8

        if (drop >= max(8.0, 0.3 * top)) {
            val strong = peak[0] >= 5.5 && angle[0] >= 40
            if (!strong && pose <= -BELOW_REST && fastestDrop >= DOWN_RATE && (!flicked || drop > 1.5 * angle[0])) {
                return fire("down", 0, -1, drop, 0.0)
            }
            if (!strong && rate[0] <= -STILL) return null
            return if (flicked) fire("up", 0, 1, top, drop) else reset()
        }
        if (slow < 0.22) return null
        val fast = rise < 0.22 && peak[0] >= 7.5
        return if (top >= 55 && !fast) fire("stand", 0, 1, top, drop) else if (flicked) fire("up", 0, 1, top, drop) else reset()
    }

    private fun swingBack(dt: Double) {
        val outward = rate[axis] * sign
        if (outward < 0) back -= outward * dt * DEGREES
        else if (fired != "stand" && back < 0.4 * amount) amount += outward * dt * DEGREES
        val returned = back >= 0.45 * amount && outward > -STILL
        // Someone who stays where a flick ended has a new resting position. A stood-up phone has to come down first.
        if (returned || fired != "stand" && quiet > 1.5) { fired = null; reset() }
    }

    private fun fire(name: String, k: Int, direction: Int = if (angle[k] > 0) 1 else -1, size: Double = abs(angle[k]), undone: Double = 0.0): String {
        fired = name
        axis = k
        sign = direction
        amount = size
        back = undone
        reset()
        return name
    }

    private fun reset(): String? {
        angle.fill(0.0)
        peak.fill(0.0)
        age.fill(0.0)
        quick.fill(false)
        rise = 0.0
        swinging = false
        dropping = false
        slow = 0.0
        fastestDrop = 0.0
        return null
    }

    private fun flatten(v: FloatArray): FloatArray {
        val up = dot(yawAxis, v[0], v[1], v[2]).toFloat()
        return FloatArray(3) { v[it] - up * yawAxis[it] }
    }

    private companion object {
        const val STILL = 0.6
        const val DOWN_RATE = 4.0
        const val BELOW_REST = 8
        const val SMALL = 11
        const val DEGREES = 180 / PI
        fun length(v: FloatArray) = sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
        fun unit(v: FloatArray) = length(v).let { n -> FloatArray(3) { v[it] / n } }
        fun dot(a: FloatArray, x: Float, y: Float, z: Float) = (a[0] * x + a[1] * y + a[2] * z).toDouble()
        fun cross(a: FloatArray, b: FloatArray) =
            floatArrayOf(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
    }
}
