package com.privateremote.appletv.appletv

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.atomic.AtomicReference

/** Longer than any list takes to scroll. Ends a hold whose end was somehow never reported. */
private const val MAX_HOLD_MS = 60_000L
private const val REPEAT_AFTER_MS = 450L
private const val REPEAT_EVERY_MS = 150L

/** The one button a finger is holding. Its start and end are taken in as they come, ahead of any command still being sent. */
internal class HeldButton {
    private class Hold(val name: String) { val lifted = CompletableDeferred<Unit>() }
    private val finger = AtomicReference<Hold?>()

    /** Returns what completes when the finger lifts. Any earlier hold ends. */
    fun start(name: String): Deferred<Unit> = Hold(name).also { finger.getAndSet(it)?.lifted?.complete(Unit) }.lifted

    /** Ends the hold of [name], or any. A finger that lifts late must not end what another is holding by now. Returns whether one ended. */
    fun end(name: String? = null): Boolean {
        val hold = finger.get() ?: return false
        if (name != null && hold.name != name || !finger.compareAndSet(hold, null)) return false
        return hold.lifted.complete(Unit)
    }
}

internal suspend fun waitFor(lifted: Deferred<Unit>) { withTimeoutOrNull(MAX_HOLD_MS) { lifted.await() } }

/** Presses once, and again and again until [lifted]. Each waits until the last is sent, and answered on a TV that answers. */
internal suspend fun repeatUntil(lifted: Deferred<Unit>, press: suspend () -> Unit) {
    press()
    if (withTimeoutOrNull(REPEAT_AFTER_MS) { lifted.await() } != null) return
    withTimeoutOrNull(MAX_HOLD_MS) {
        while (!lifted.isCompleted) {
            // The timeout must not cut a press off halfway.
            withContext(NonCancellable) { press() }
            withTimeoutOrNull(REPEAT_EVERY_MS) { lifted.await() }
        }
    }
}

/**
 * Holds a key on a TV that answers each request on its own, until [until] returns.
 *
 * With [follow], [until] is the finger. Otherwise it is a length, which counts from the answer: the time a new
 * connection takes must not come off a long press.
 *
 * When the TV hasn't answered [down] by then, [up] goes out at once instead of leaving the key down for the wait,
 * and again after the answer in case it overtook the press.
 */
internal suspend fun holdKey(follow: Boolean, until: suspend () -> Unit, down: suspend () -> Unit, up: suspend () -> Unit, mayHaveLanded: (Throwable) -> Boolean) {
    // Thrown outside the scope, which would otherwise hand callers a copy of the error.
    val error = coroutineScope {
        val holding = launch(start = CoroutineStart.LAZY) { until() }
        // Its own thread: a request blocks the one it is on until the TV answers.
        val press = async { runCatching { down() }.onFailure { holding.cancel() } }
        var failure: Throwable? = null
        try {
            if (!follow) press.join()
            holding.join()
        } finally {
            withContext(NonCancellable) {
                if (!press.isCompleted) runCatching { up() }
                failure = runCatching { press.await().getOrThrow() }.exceptionOrNull()
                val pressFailure = failure
                if (pressFailure == null) failure = runCatching { up() }.exceptionOrNull()
                else if (mayHaveLanded(pressFailure)) runCatching { up() }.onFailure(pressFailure::addSuppressed)
            }
        }
        failure
    }
    error?.let { throw it }
}
