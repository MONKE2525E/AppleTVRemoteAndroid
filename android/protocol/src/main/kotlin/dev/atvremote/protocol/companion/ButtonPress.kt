package dev.atvremote.protocol.companion

import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

/**
 * The button stays down for [holdMs], not for however long the TV takes to answer: waiting for the
 * press to be acknowledged before releasing turned a tap on a slow link into a hold.
 * Releases even when the press acknowledgement or the hold fails.
 */
internal suspend fun pressAndRelease(holdMs: Long, hid: suspend (Boolean) -> Unit) {
    // Thrown outside the scope, which would otherwise hand callers a copy of the error.
    val error = coroutineScope {
        // Undispatched, so the press is on the wire before the release can be.
        val down = async(start = CoroutineStart.UNDISPATCHED) { runCatching { hid(true) } }
        var releaseError: Throwable? = null
        try {
            if (holdMs > 0) delay(holdMs)
        } finally {
            try {
                withContext(NonCancellable) {
                    withTimeout(1500) { hid(false) }
                }
            } catch (e: Throwable) {
                releaseError = e
            }
        }
        val failure = down.await().exceptionOrNull()
        releaseError?.let { failure?.addSuppressed(it) }
        failure ?: releaseError
    }
    error?.let { throw it }
}
