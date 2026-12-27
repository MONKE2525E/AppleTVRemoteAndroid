package com.privateremote.appletv.appletv

import android.content.Context
import android.util.Log
import dev.atvremote.protocol.discovery.AppleTvDevice
import dev.atvremote.protocol.discovery.DeviceKind
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap

private const val REFRESH_TIMEOUT_MS = 4_000L
private const val SCAN_MS = 3_000L
private const val TCP_PROBE_MS = 1_500

/**
 * Finds one saved device again by identity after its address or Companion port changed.
 * It has its own discovery instances so the picker's long scan cannot delay a connect.
 */
internal class DeviceRefresher(context: Context, private val store: CredentialStore) {
    private val discovery = AndroidDeviceDiscovery(context)
    private val rokuDiscovery = RokuDiscovery(context)
    private val fireDiscovery = AndroidDeviceDiscovery(context, fireTv = true)
    private val fireDialDiscovery = FireTvDiscovery(context)
    private val fireSubnetDiscovery = FireTvSubnetDiscovery(context)

    /** Returns the device as discovery sees it now, or null when it did not answer. */
    suspend fun find(device: AppleTvDevice): AppleTvDevice? {
        var result: AppleTvDevice? = null
        try {
            withTimeoutOrNull(REFRESH_TIMEOUT_MS) {
                when {
                    device.isRoku -> rokuDiscovery.find(device.credentialKey.removePrefix("roku:"), SCAN_MS)
                        ?.let { result = device.copy(address = it) }
                    device.isFireTv -> findFireTv(device) { result = it }
                    else -> discovery.scanUntil(SCAN_MS, stopWhen = { isSameDevice(device, it) }) { found ->
                        // Companion wins over AirPlay, which shares an address but not a port.
                        if (isSameDevice(device, found)) result = found.copy(
                            identifier = device.credentialKey,
                            outputUid = found.outputUid ?: device.outputUid,
                            airplayPort = if (found.airplayPort == 7000) device.airplayPort else found.airplayPort,
                        )
                    }
                }
            }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { Log.w("DeviceRefresher", "Reconnect discovery failed", e) }
        return result
    }

    private suspend fun findFireTv(device: AppleTvDevice, onFound: (AppleTvDevice) -> Unit) = coroutineScope {
        val identities = FireTvIdentities(store::loadFireTvAlias, store::saveFireTvAlias) { store.loadFireTv(it) != null || it in store.saved }
        val matched = ConcurrentHashMap.newKeySet<String>()
        val found: (AppleTvDevice) -> Unit = { discovered ->
            val resolved = identities.resolve(discovered)
            if (resolved.credentialKey == device.credentialKey) {
                matched.add(resolved.address)
                onFound(resolved)
            }
        }
        val multicastFound: (AppleTvDevice) -> Unit = { advertised ->
            launch {
                val certificate = try { probeFireTv(advertised.address, allowActivation = false) }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { null }
                certificate?.let(found)
                found(advertised)
            }
        }
        launch { fireDiscovery.scan(SCAN_MS, multicastFound) }
        launch { fireDialDiscovery.scan(SCAN_MS, multicastFound) }
        launch { fireSubnetDiscovery.scan(matched.toSet(), found) }
    }

    suspend fun acceptsTcp(device: AppleTvDevice): Boolean = withContext(Dispatchers.IO) {
        val airplay = device.kind == DeviceKind.HOMEPOD || device.kind == DeviceKind.AIRPLAY
        val socket = Socket()
        try {
            closeOnCancellation({ socket.close() }) {
                socket.connect(InetSocketAddress(device.address, if (airplay) device.airplayPort else device.port), TCP_PROBE_MS)
            }
            true
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { false }
        finally { runCatching { socket.close() } }
    }
}
