package com.privateremote.appletv.appletv

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

internal class ConnectCancelled : CancellationException("Connection cancelled")

/**
 * Serializes connection attempts to one device and cancels them without waiting.
 * A cancelled attempt may still be unwinding blocked I/O, so it can only change
 * session state through [commit], which refuses once it has been cancelled.
 */
internal class ConnectAttempts {
    private val lock = Any()
    private val live = mutableMapOf<Job, String>()
    private var gate = Mutex()

    /** [preempt] is set for the user's own choice; background reconnects never interrupt another device. */
    suspend fun <T> run(key: String, preempt: Boolean, block: suspend () -> T): T {
        try {
            return coroutineScope {
                val job = coroutineContext[Job]!!
                val mine = synchronized(lock) {
                    val others = live.filterValues { it != key }.keys.toList()
                    if (others.isNotEmpty()) {
                        if (!preempt) throw ConnectCancelled()
                        cancelLocked(others)
                    }
                    live[job] = key
                    gate
                }
                try { mine.withLock { block() } }
                finally { synchronized(lock) { live.remove(job) } }
            }
        } catch (e: CancellationException) {
            if (e is TimeoutCancellationException) throw e
            currentCoroutineContext().ensureActive()
            throw ConnectCancelled()
        }
    }

    private fun cancelLocked(jobs: List<Job>) {
        jobs.forEach { live.remove(it); it.cancel() }
        gate = Mutex()
    }

    fun cancelAll(then: () -> Unit) = synchronized(lock) {
        cancelLocked(live.keys.toList())
        then()
    }

    /** Atomic with [cancelAll]: nothing from a cancelled attempt is applied or published. */
    suspend fun <T> commit(block: () -> T): T {
        val job = currentCoroutineContext()[Job]!!
        return synchronized(lock) {
            job.ensureActive()
            block()
        }
    }

    fun <T> locked(block: () -> T): T = synchronized(lock) { block() }
}
