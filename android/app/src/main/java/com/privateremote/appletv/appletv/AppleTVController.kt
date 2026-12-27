package com.privateremote.appletv.appletv

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.Log
import dev.atvremote.protocol.airplay.AirPlayAuth
import dev.atvremote.protocol.airplay.AirPlayConnection
import dev.atvremote.protocol.airplay.Ap2Session
import dev.atvremote.protocol.cast.CastRemote
import dev.atvremote.protocol.cast.CastUnsupportedException
import dev.atvremote.protocol.companion.AppleTvRemote
import dev.atvremote.protocol.companion.Button
import dev.atvremote.protocol.companion.CompanionClient
import dev.atvremote.protocol.companion.ProtocolException
import dev.atvremote.protocol.companion.TouchPhase
import dev.atvremote.protocol.discovery.AppleTvDevice
import dev.atvremote.protocol.discovery.DeviceKind
import dev.atvremote.protocol.discovery.withHomeTheaters
import dev.atvremote.protocol.discovery.withoutReceiverDuplicates
import dev.atvremote.protocol.googletv.GoogleTvAuthenticationException
import dev.atvremote.protocol.googletv.GoogleTvIdentity
import dev.atvremote.protocol.googletv.GoogleTvLinkException
import dev.atvremote.protocol.googletv.GoogleTvPairing
import dev.atvremote.protocol.googletv.GoogleTvRemote
import dev.atvremote.protocol.hap.HapIdentityException
import dev.atvremote.protocol.companion.MediaCapabilities
import dev.atvremote.protocol.mrp.NowPlaying
import dev.atvremote.protocol.mrp.PlaybackState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.IOException
import java.net.SocketTimeoutException
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.roundToInt

/**
 * Session/controller layer between [AppleTVService] and the vendored
 * protocol module. This is the *only* class in the app that is allowed to
 * import `dev.atvremote.protocol.*` directly (see android/protocol/UPSTREAM.md
 * and the layering note in the project plan): React Native UI -> TurboModule
 * facade -> AppleTVService -> AppleTVController -> vendored protocol module.
 *
 * Owns the actual network session and survives independently of both React
 * Native's lifecycle and (via [CredentialStore]'s last-device record) the
 * hosting process's lifecycle.
 */
class AppleTVController(
    context: Context,
    private val scope: CoroutineScope,
) {
    private val appContext = context.applicationContext
    private val discovery = AndroidDeviceDiscovery(appContext)
    private val rokuDiscovery = RokuDiscovery(appContext)
    private val fireDiscovery = AndroidDeviceDiscovery(appContext, fireTv = true)
    private val fireDialDiscovery = FireTvDiscovery(appContext)
    private val fireSubnetDiscovery = FireTvSubnetDiscovery(appContext)
    @Volatile private var fireTv: FireTvRemote? = null
    private var firePairing: FireTvRemote? = null
    @Volatile private var googleTv: GoogleTvRemote? = null
    private var googlePairing: GoogleTvPairing? = null
    @Volatile private var cast: CastRemote? = null
    @Volatile private var roku: RokuRemote? = null
    private val store = CredentialStore(appContext)
    private val refresher = DeviceRefresher(appContext, store)
    private val attempts = ConnectAttempts()
    /** Set when a Roku refuses a command; nothing more is sent until the next connect. */
    @Volatile private var rokuBlocked: ConnectFailure? = null
    private val deviceName = "Android Remote"
    private val artworkLookup = ArtworkLookup(appContext)
    private var artworkJob: Job? = null
    private var artworkKey: Triple<String, String, String>? = null
    private var artworkUrl: String? = null

    var listener: AppleTVListener? = null

    @Volatile private var connectionState: ConnectionState = ConnectionState.Disconnected

    private fun publishConnection(state: ConnectionState) {
        connectionState = state
        listener?.onConnectionChanged(state)
    }

    private val devicesById = ConcurrentHashMap<String, AppleTvDevice>()
    @Volatile private var listedDevices = emptyList<AppleTvDevice>()
    @Volatile private var receivers = emptyList<AppleTvDevice>()

    private fun publishDevices(found: List<AppleTvDevice>) {
        val devices = withHomeTheaters(found)
        val listed = withoutReceiverDuplicates(devices)
        listedDevices = listed
        receivers = devices.filter { it.kind in AUDIO_KINDS }
        listener?.onDevicesChanged(listed, receivers)
    }

    /** Apple TVs only take sound from a phone they were paired with for it. */
    fun canSendAudio(device: AppleTvDevice): Boolean = device.kind != DeviceKind.APPLE_TV || store.isAirPlayPaired(device.credentialKey)

    fun isPaired(device: AppleTvDevice): Boolean = store.hasCredentials(device)

    /** Keeps a device that was connected or paired until the user forgets it. */
    private fun remember(device: AppleTvDevice) {
        if (store.saved.remember(device)) publishSaved()
    }

    /** It is also the one to reconnect to. */
    private fun rememberConnected(device: AppleTvDevice) {
        store.saveLastDevice(device)
        remember(device)
    }

    /** Resends `paired` after stored credentials change. */
    private fun republishPairing(deviceKey: String) {
        if (listedDevices.isNotEmpty()) listener?.onDevicesChanged(listedDevices, receivers)
        publishSaved()
        attempts.locked {
            val state = connectionState
            if (state is ConnectionState.Failed && state.device?.credentialKey == deviceKey) publishConnection(state)
        }
    }

    @Volatile private var remote: AppleTvRemote? = null
    @Volatile private var ap2: Ap2Session? = null
    @Volatile private var currentDevice: AppleTvDevice? = null
    @Volatile private var lastNowPlaying: NowPlaying? = null
    @Volatile private var lastCapabilities: MediaCapabilities? = null
    private var volumeBeforeMute: Double? = null
    private val volumeGate = Mutex()
    private val buttonGate = Mutex()
    private val held = HeldButton()
    /** Releases still being sent, by button. */
    private val releases = ConcurrentHashMap<String, Job>()
    private val textFocusGate = TextFocusGate()

    private var discoveryJob: Job? = null
    private var refreshJob: Job? = null
    private var nowPlayingJob: Job? = null

    private var pairingClient: CompanionClient? = null
    private var pairingSession: CompanionClient.PairingSession? = null
    private var pairingDevice: AppleTvDevice? = null

    private var airplayConnection: AirPlayConnection? = null
    private var airplayPairing: AirPlayAuth.AirPlayPairing? = null
    private var airplayPairingDevice: AppleTvDevice? = null
    /** False when the code was asked for sound, which leaves the remote where it is. */
    private var connectAfterAirPlayPairing = false

    // ---------------------------------------------------------- diagnostics
    @Volatile private var reconnectCount = 0
    @Volatile private var touchEventsReceived = 0L
    @Volatile private var touchEventsSent = 0L
    @Volatile private var touchEventsCoalesced = 0L

    // Must be initialized before the init block below: scope.launch schedules
    // onto a real thread immediately, so if this were declared later in the
    // class body (in initialization order) drainTouch() could start running
    // -- and read this property -- before its own initializer had run.
    private val touchChannel = Channel<TouchSample>(Channel.UNLIMITED)

    init {
        scope.launch { drainTouch() }
    }

    // ----------------------------------------------------------- discovery

    fun startDiscovery() {
        // It would keep this scan waiting.
        refreshJob?.cancel()
        discoveryJob?.cancel()
        discoveryJob = scope.launch {
            val results = ConcurrentHashMap<String, AppleTvDevice>()
            while (isActive) {
                scan(results, ::publishDevices)
                delay(750)
            }
        }
    }

    /** Looks once for the saved devices, to pick up new names and addresses and those only known by their keys. */
    fun refreshSavedDevices() {
        if (discoveryJob?.isActive == true || refreshJob?.isActive == true || !store.saved.anyKnown()) return
        refreshJob = scope.launch {
            // A scan reports when it ends, so most devices show up after the short one.
            for (timeoutMs in listOf(QUICK_SCAN_MS, DISCOVERY_TIMEOUT_MS)) {
                scan(ConcurrentHashMap(), {}, timeoutMs, fireTv = store.saved.anyKnown("firetv:"), roku = store.saved.anyKnown("roku:"))
            }
        }
    }

    fun savedDevices(): List<AppleTvDevice> = store.saved.list()

    private fun publishSaved() { listener?.onSavedDevicesChanged(savedDevices()) }

    /** Keeps the saved list up to date with what discovery sees. */
    private fun recognize(found: AppleTvDevice): AppleTvDevice {
        val (device, changed) = store.saved.found(found)
        if (changed) publishSaved()
        return device
    }

    private suspend fun scan(
        results: ConcurrentHashMap<String, AppleTvDevice>,
        publish: (List<AppleTvDevice>) -> Unit,
        timeoutMs: Long = DISCOVERY_TIMEOUT_MS,
        fireTv: Boolean = true,
        roku: Boolean = true,
    ) {
        try {
            val fireResults = mutableMapOf<String, AppleTvDevice>()
            val certifiedAddresses = FireTvCertifiedAddresses()
            coroutineScope {
                val fireIdentities = FireTvIdentities(store::loadFireTvAlias, store::saveFireTvAlias) { store.loadFireTv(it) != null || it in store.saved }
                val found: (AppleTvDevice) -> Unit = { discovered ->
                    synchronized(results) {
                        if (discovered.isFireTv) {
                            certifiedAddresses.record(discovered)
                            val device = fireIdentities.resolve(discovered)
                            val previous = fireResults[device.address] ?: results.values.firstOrNull { it.isFireTv && it.address == device.address }
                            val merged = recognize(mergeFireTvName(device, previous))
                            fireResults[device.address] = merged
                            results.values.filter { it.isFireTv && it.address == device.address }.forEach {
                                results.remove(it.credentialKey)
                                devicesById.remove(it.credentialKey, it)
                            }
                            devicesById[merged.credentialKey] = merged
                            results[merged.credentialKey] = merged
                            publish(results.values.toList())
                        } else {
                            val device = recognize(discovered)
                            devicesById[device.credentialKey] = device
                            results[device.credentialKey] = device
                            publish(results.values.toList())
                        }
                    }
                }
                launch {
                    try { discovery.scan(timeoutMs, found) }
                    catch (e: CancellationException) { throw e }
                    catch (e: Exception) { Log.w(TAG, "Apple TV discovery failed", e) }
                }
                if (fireTv) launch {
                    coroutineScope {
                        val multicastFound: (AppleTvDevice) -> Unit = { advertised ->
                            launch {
                                val certificate = try { probeFireTv(advertised.address, allowActivation = false) }
                                catch (e: CancellationException) { throw e }
                                catch (_: Exception) { null }
                                if (certificate != null) found(certificate)
                                found(advertised)
                            }
                        }
                        launch {
                            try { fireDiscovery.scan(timeoutMs, multicastFound) }
                            catch (e: CancellationException) { throw e }
                            catch (e: Exception) { Log.w(TAG, "Fire TV discovery failed", e) }
                        }
                        launch {
                            try { fireDialDiscovery.scan(timeoutMs, multicastFound) }
                            catch (e: CancellationException) { throw e }
                            catch (e: Exception) { Log.w(TAG, "Fire TV DIAL discovery failed", e) }
                        }
                        launch {
                            try {
                                delay(2000)
                                val foundAddresses = certifiedAddresses.snapshot()
                                fireSubnetDiscovery.scan(foundAddresses, found)
                            } catch (e: CancellationException) { throw e }
                            catch (e: Exception) { Log.w(TAG, "Fire TV subnet discovery failed", e) }
                        }
                    }
                    synchronized(results) {
                        results.values.filter { it.isFireTv }.forEach { previous ->
                            results.remove(previous.credentialKey)
                            devicesById.remove(previous.credentialKey, previous)
                        }
                        fireResults.values.forEach { device ->
                            devicesById[device.credentialKey] = device
                            results[device.credentialKey] = device
                        }
                        publish(results.values.toList())
                    }
                }
                if (roku) launch {
                    try { rokuDiscovery.scan(3000, found) }
                    catch (e: CancellationException) { throw e }
                    catch (e: Exception) { Log.w(TAG, "Roku discovery failed", e) }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(TAG, "discovery failed", e)
        }
    }

    fun stopDiscovery() {
        endDiscovery()
        // It took over from this scan, perhaps before finding every saved device.
        if (refreshJob?.isCancelled == true) refreshSavedDevices()
    }

    private fun endDiscovery() {
        discoveryJob?.cancel()
        discoveryJob = null
    }

    // ------------------------------------------------- pairing (Companion)

    suspend fun startPairing(deviceId: String) {
        val device = deviceFor(deviceId) ?: throw IllegalArgumentException("Unknown device $deviceId")
        if (device.isRoku || device.kind == DeviceKind.CAST) { connect(deviceId); return }
        if (device.isFireTv) {
            endDiscovery()
            closePairing()
            val candidate = FireTvRemote(device)
            candidate.startPairing()
            firePairing = candidate
            pairingDevice = device
            return
        }
        if (device.isGoogleTv) {
            endDiscovery()
            closePairing()
            val identity = store.loadGoogleTvIdentity() ?: withContext(Dispatchers.Default) { GoogleTvIdentity.create() }.also(store::saveGoogleTvIdentity)
            val candidate = GoogleTvPairing(identity, device.address)
            googlePairing = candidate
            pairingDevice = device
            try { candidate.start(deviceName) } catch (e: Exception) { closePairing(); throw connectionFailure(e) }
            return
        }
        if (device.kind == DeviceKind.HOMEPOD || device.kind == DeviceKind.AIRPLAY) {
            startAirPlayPairing(deviceId)
            connectAfterAirPlayPairing = true
            return
        }
        Log.i(TAG, "startPairing ${device.name} ${device.address}:${device.port} id=$deviceId")
        endDiscovery()
        closePairing()
        val client = CompanionClient(device.address, device.port, scope)
        pairingClient = client
        try {
            client.connect()
            Log.i(TAG, "companion TCP connected, sending pair-setup M1")
            pairingSession = client.startPairing(deviceName)
            pairingDevice = device
        } catch (e: Exception) {
            closePairing()
            throw connectionFailure(e)
        }
        Log.i(TAG, "pair-setup M2 received — PIN should now be on the TV")
    }

    suspend fun submitPin(deviceId: String, pin: String): Boolean {
        if (airplayPairingDevice?.credentialKey == deviceId) return submitAirPlayPin(deviceId, pin)
        val fire = firePairing
        if (fire != null) {
            val device = pairingDevice ?: throw IllegalStateException("No pairing in progress")
            require(device.credentialKey == deviceId) { "Pairing device changed" }
            val (token, certificate) = fire.completePairing(pin)
            store.saveFireTv(deviceId, token, certificate)
            remember(device)
            republishPairing(deviceId)
            closePairing()
            try { connect(deviceId) } catch (e: ConnectCancelled) { Log.i(TAG, "Connect cancelled after pairing") }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { Log.w(TAG, "Fire TV pairing succeeded but connection failed", e) }
            return true
        }
        val google = googlePairing
        if (google != null) {
            val device = pairingDevice ?: throw IllegalStateException("No pairing in progress")
            require(device.credentialKey == deviceId) { "Pairing device changed" }
            try { google.finish(pin) } catch (e: Exception) { closePairing(); throw connectionFailure(e) }
            store.saveGoogleTvPaired(deviceId)
            remember(device)
            republishPairing(deviceId)
            closePairing()
            try { connect(deviceId) } catch (e: ConnectCancelled) { Log.i(TAG, "Connect cancelled after pairing") }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { Log.w(TAG, "Google TV pairing succeeded but connection failed", e) }
            return true
        }
        val session = pairingSession ?: throw IllegalStateException("No pairing in progress")
        val device = pairingDevice ?: throw IllegalStateException("No pairing in progress")
        val credentials = try {
            session.complete(pin)
        } catch (e: Exception) {
            closePairing()
            throw connectionFailure(e)
        }
        store.saveCompanion(device.credentialKey, credentials)
        remember(device)
        republishPairing(device.credentialKey)
        closePairing()
        try {
            connect(deviceId)
        } catch (e: ConnectCancelled) {
            Log.i(TAG, "Connect cancelled after pairing")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // connect() publishes the failure state for the existing Retry UI.
            // The PIN was accepted and its credentials were saved, so do not
            // send the pairing dialog back through Pair Setup.
            Log.w(TAG, "Pairing succeeded but the TV connection failed", e)
        }
        return true
    }

    fun cancelPairing(deviceId: String) {
        closePairing()
        closeAirPlayPairing()
    }

    private fun closePairing() {
        runCatching { pairingClient?.close() }
        pairingClient = null
        firePairing = null
        googlePairing?.close()
        googlePairing = null
        pairingSession = null
        pairingDevice = null
    }

    // -------------------------------------------------- pairing (AirPlay)

    suspend fun startAirPlayPairing(deviceId: String) {
        val device = deviceFor(deviceId) ?: throw IllegalArgumentException("Unknown device $deviceId")
        closeAirPlayPairing()
        val connection = AirPlayConnection(device.address, device.airplayPort)
        airplayConnection = connection
        try {
            connection.connect()
            airplayPairing = AirPlayAuth.startPairing(connection, deviceName)
            airplayPairingDevice = device
        } catch (e: Exception) {
            closeAirPlayPairing()
            throw connectionFailure(e)
        }
    }

    suspend fun submitAirPlayPin(deviceId: String, pin: String): Boolean {
        val pairing = airplayPairing ?: throw IllegalStateException("No AirPlay pairing in progress")
        val device = airplayPairingDevice ?: throw IllegalStateException("No AirPlay pairing in progress")
        val credentials = try {
            pairing.complete(pin)
        } catch (e: Exception) {
            closeAirPlayPairing()
            throw connectionFailure(e)
        }
        store.saveAirPlay(device.credentialKey, credentials)
        // An Apple TV's sound has a code of its own. That alone does not make it a remote.
        if (store.hasCredentials(device)) remember(device)
        republishPairing(device.credentialKey)
        val connects = connectAfterAirPlayPairing
        closeAirPlayPairing()
        val connected = (connectionState as? ConnectionState.Connected)?.device
        if (connects) {
            connect(device.credentialKey)
        } else if (device.kind == DeviceKind.APPLE_TV && connected?.credentialKey == device.credentialKey) {
            startNowPlaying(device)
            publishConnection(ConnectionState.Connected(device, true))
        }
        return true
    }

    private fun closeAirPlayPairing() {
        runCatching { airplayConnection?.close() }
        airplayConnection = null
        airplayPairing = null
        airplayPairingDevice = null
        connectAfterAirPlayPairing = false
    }

    private fun connectionFailure(error: Exception): Exception =
        unreachableFailure(vpnConnectionFailure(error, vpnIsDefault()))

    private fun vpnIsDefault(): Boolean {
        val connectivity = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        return connectivity.getNetworkCapabilities(connectivity.activeNetwork)
            ?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
    }

    // -------------------------------------------------------- connection

    /** The one to reconnect to, at the address discovery last saw it. */
    private fun lastDevice(): AppleTvDevice? = store.loadLastDevice()?.let { store.saved.find(it.credentialKey) ?: it }

    private fun deviceFor(deviceId: String): AppleTvDevice? =
        devicesById[deviceId]
            ?: currentDevice?.takeIf { it.credentialKey == deviceId }
            ?: (store.saved.find(deviceId) ?: store.loadLastDevice()?.takeIf { it.credentialKey == deviceId })
                ?.also { devicesById[deviceId] = it }

    suspend fun transferPlayback(targetDeviceId: String) {
        val target = deviceFor(targetDeviceId) ?: throw UnknownTargetException()
        val uid = target.outputUid ?: throw TransferFailure("TARGET_UID_UNAVAILABLE", "The target did not advertise an output device ID")
        val session = ap2 ?: throw TransferFailure("MRP_NOT_CONNECTED", "Connect playback details before routing audio")
        try { session.setOutputDevice(uid) }
        catch (e: TimeoutCancellationException) { throw TransferFailure("ROUTING_TIMEOUT", "The device did not confirm the requested output") }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { throw TransferFailure("ROUTING_FAILED", e.message ?: "Could not request playback output") }
    }

    /** The user's own choice: it interrupts any other attempt and resumes auto-reconnect. */
    suspend fun connect(deviceId: String) {
        letGo()
        userCancelled = false
        autoReconnectJob?.cancel()
        attempt(deviceId, preempt = true)
    }

    /** Stops connecting at once. Pairing and the saved device are kept. */
    fun cancelConnect() {
        userCancelled = true
        autoReconnectJob?.cancel()
        attempts.cancelAll {
            closeSessions()
            publishConnection(ConnectionState.Disconnected)
        }
    }

    private fun closeSessions() {
        textFocusGate.clear()
        nowPlayingJob?.cancel()
        currentDevice = null
        remote?.onDisconnect = null
        ap2?.onDisconnect = null
        runCatching { remote?.close() }
        runCatching { ap2?.close() }
        remote = null
        ap2 = null
        roku?.close()
        roku = null
        rokuBlocked = null
        fireTv = null
        googleTv?.close()
        googleTv = null
        cast?.close()
        cast = null
        lastNowPlaying = null
        lastCapabilities = null
        listener?.onPlaybackChanged(null)
    }

    private suspend fun attempt(deviceId: String, preempt: Boolean) = attempts.run(deviceId, preempt) {
        val device = deviceFor(deviceId) ?: throw IllegalArgumentException("Unknown device $deviceId")
        attempts.commit {
            rokuBlocked = null
            if (store.loadLastDevice()?.credentialKey?.let { it != deviceId } == true) store.clearLastDevice()
            if (currentDevice?.credentialKey != deviceId) closeSessions()
        }
        val network = readNetworkState(appContext)
        var seen = false
        try {
            if (isWrongNetwork(network, device.address, deviceId in store.saved, store.isRouted(deviceId))) {
                // A new router can also have moved the TV to other addresses.
                if (network.hasLan) attempts.commit { publishConnection(ConnectionState.Connecting(device)) }
                devicesById[deviceId] = (if (network.hasLan) refresher.find(device) else null)
                    ?: throw ConnectFailure(ConnectCode.WRONG_NETWORK)
                seen = true
            }
            retryConnection(
                // Saved ports and addresses can change while the app is closed.
                beforeRetry = {
                    refresher.find(deviceFor(deviceId) ?: device)?.let { found ->
                        seen = true
                        devicesById[deviceId] = found
                    }
                },
                worthRetrying = { e -> seen || e !is IOException || refresher.acceptsTcp(deviceFor(deviceId) ?: device) },
            ) {
                try { connectDevice(deviceId) }
                catch (e: CancellationException) { throw e }
                // Its address may belong to another TV by now.
                catch (e: HapIdentityException) { throw WrongDeviceException(e) }
                catch (e: Exception) { throw vpnConnectionFailure(e, vpnIsDefault()) }
            }
            // A VPN hides the real route, so it proves nothing about the home network.
            if (!network.vpnActive) attempts.commit {
                store.setRouted(deviceId, isOffSubnet(deviceFor(deviceId)?.address ?: device.address, network.subnets))
            }
        } catch (e: Exception) {
            if (e is CancellationException && e !is TimeoutCancellationException) throw e
            val rejected = isPairingRejected(e)
            if (rejected) { store.forgetRejectedKey(device); republishPairing(deviceId) }
            // Discovery just saw it at that address, so it is the right one and has been reset.
            val reset = seen && e is WrongDeviceException && e.cause is HapIdentityException
            val stale = e !is ConnectFailure && (rejected || reset || e is GoogleTvAuthenticationException ||
                (device.isGoogleTv && !store.hasCredentials(device)) ||
                (device.isFireTv && store.loadFireTv(deviceId) == null) ||
                (device.kind == DeviceKind.APPLE_TV && store.loadCompanion(deviceId) == null))
            val failure = connectFailure(e, stale)
            val code = failureCode(failure)
            attempts.commit {
                publishConnection(ConnectionState.Failed(
                    deviceFor(deviceId) ?: device, withoutAddresses(failure.message), stale,
                    !stale && code != ConnectCode.WRONG_NETWORK.name && !code.startsWith("ROKU_"), code,
                ))
            }
            throw failure
        }
    }

    private suspend fun connectDevice(deviceId: String) {
        val device = deviceFor(deviceId) ?: throw IllegalArgumentException("Unknown device $deviceId")
        textFocusGate.clear()
        if (device.isFireTv) {
            connectFireTv(device)
            return
        }
        if (device.isGoogleTv) {
            connectGoogleTv(device)
            return
        }
        if (device.isRoku) {
            connectRoku(device)
            return
        }
        if (device.kind == DeviceKind.HOMEPOD || device.kind == DeviceKind.AIRPLAY) {
            connectAirPlay(device)
            return
        }
        if (device.kind == DeviceKind.CAST) {
            connectCast(device)
            return
        }
        val credentials = store.loadCompanion(device.credentialKey)
            ?: throw IllegalStateException("Not paired with this TV")
        attempts.commit {
            closeSessions()
            volumeBeforeMute = null
            publishConnection(ConnectionState.Connecting(device))
        }
        val r = AppleTvRemote(device.address, device.port, credentials, scope, deviceName)
        val textFocusSession = textFocusGate.start()
        try {
            r.onCapabilities = { caps ->
                lastCapabilities = caps
                listener?.onCapabilitiesChanged(caps)
            }
            r.onTextFocus = { session ->
                textFocusGate.emit(textFocusSession) {
                    listener?.onTextInputRequested(session?.textBeforeCursor, session != null)
                }
            }
            r.onDisconnect = { error ->
                if (remote === r) handleDisconnect(device, error)
            }
            closeOnCancellation({ r.close() }) { r.connect() }

            attempts.commit {
                remote = r
                currentDevice = device
                rememberConnected(device)
                reconnectCount = 0
                publishConnection(ConnectionState.Connected(device, store.isAirPlayPaired(device.credentialKey)))
                startNowPlaying(device)
            }
        } catch (e: Exception) {
            textFocusGate.clear(textFocusSession)
            r.onDisconnect = null
            runCatching { r.close() }
            if (e is CancellationException) throw e
            if (remote === r) remote = null
            throw e
        }
    }

    private suspend fun connectAirPlay(device: AppleTvDevice) {
        val session = Ap2Session(device.address, store.loadAirPlay(device.credentialKey), scope, deviceName, device.airplayPort)
        session.onNowPlaying = { if (ap2 === session) publishPlayback(it) { ap2 === session } }
        session.onVolume = { if (ap2 === session) listener?.onVolumeChanged(it) }
        session.onDisconnect = { error -> if (ap2 === session) handleDisconnect(device, error) }
        attempts.commit {
            closeSessions()
            publishConnection(ConnectionState.Connecting(device))
            ap2 = session
            listener?.onVolumeChanged(null)
        }
        try {
            closeOnCancellation({ session.close() }) {
                withTimeoutOrNull(15_000) { session.connect() } ?: throw SocketTimeoutException("Connection to TV timed out")
            }
            attempts.commit {
                currentDevice = device
                rememberConnected(device)
                lastCapabilities = MediaCapabilities(play = true, pause = true, nextTrack = true, previousTrack = true, volume = true)
                listener?.onCapabilitiesChanged(lastCapabilities!!)
                publishConnection(ConnectionState.Connected(device, true))
            }
        } catch (e: Exception) {
            session.onDisconnect = null
            session.close()
            if (ap2 === session) ap2 = null
            throw e
        }
    }

    private suspend fun connectCast(device: AppleTvDevice) {
        val session = CastRemote(device.address, device.port, scope)
        session.onPlayback = { if (cast === session) publishPlayback(it?.nowPlaying, it?.artworkUrl) { cast === session } }
        session.onVolume = { if (cast === session) listener?.onVolumeChanged(castVolume(session)) }
        session.onCapabilities = { if (cast === session) { lastCapabilities = it; listener?.onCapabilitiesChanged(it) } }
        session.onDisconnect = { error -> if (cast === session) handleDisconnect(device, error) }
        attempts.commit {
            closeSessions()
            publishConnection(ConnectionState.Connecting(device))
            cast = session
            listener?.onVolumeChanged(null)
        }
        try {
            closeOnCancellation({ session.close() }) { session.connect() }
            attempts.commit {
                currentDevice = device
                rememberConnected(device)
                lastCapabilities = session.capabilities
                listener?.onCapabilitiesChanged(session.capabilities)
                publishConnection(ConnectionState.Connected(device, true))
            }
        } catch (e: Exception) {
            session.onDisconnect = null
            session.close()
            if (cast === session) cast = null
            throw e
        }
    }

    /** Cast keeps mute apart from the level. The slider only knows a level, where nothing means muted. */
    private fun castVolume(session: CastRemote): Double? = session.volume?.let { if (it.muted) 0.0 else it.level }

    private fun requireCast(): CastRemote = cast ?: throw ConnectFailure(ConnectCode.UNREACHABLE)

    private suspend fun setCastVolume(level: Double) {
        val session = requireCast()
        session.setVolume(level)
        if (level > 0 && session.volume?.muted == true) session.setMuted(false)
    }

    private suspend fun connectFireTv(device: AppleTvDevice) {
        val (token, certificate) = store.loadFireTv(device.credentialKey) ?: throw IllegalStateException("Not paired with Fire TV")
        attempts.commit { publishConnection(ConnectionState.Connecting(device)) }
        val candidate = FireTvRemote(device, certificate, token)
        candidate.verify()
        val volume = try { candidate.supportsVolume() } catch (e: CancellationException) { throw e } catch (e: Exception) {
            Log.w(TAG, "Fire TV did not report volume support", e)
            false
        }
        attempts.commit {
            closeSessions()
            fireTv = candidate
            currentDevice = device
            rememberConnected(device)
            lastCapabilities = MediaCapabilities(play = true, pause = true, volume = volume)
            listener?.onCapabilitiesChanged(lastCapabilities!!)
            publishConnection(ConnectionState.Connected(device, true))
        }
    }

    /** A [quiet] reconnect replaces a session the TV hung up on without showing it. */
    private suspend fun connectGoogleTv(device: AppleTvDevice, quiet: Boolean = false) {
        val identity = store.loadGoogleTvIdentity()?.takeIf { store.hasCredentials(device) } ?: throw GoogleTvAuthenticationException()
        if (!quiet) attempts.commit { publishConnection(ConnectionState.Connecting(device)) }
        val candidate = GoogleTvRemote(identity, device.address, device.port, scope)
        candidate.onDisconnect = { error -> if (googleTv === candidate) handleDisconnect(device, error) }
        try {
            closeOnCancellation({ candidate.close() }) { candidate.connect() }
            attempts.commit {
                if (quiet) googleTv?.close() else closeSessions()
                googleTv = candidate
                if (!quiet) {
                    val named = device.copy(model = candidate.model ?: device.model)
                    currentDevice = named
                    rememberConnected(named)
                    lastCapabilities = MediaCapabilities(play = true, pause = true, volume = true)
                    listener?.onCapabilitiesChanged(lastCapabilities!!)
                    publishConnection(ConnectionState.Connected(named, true))
                }
            }
        } catch (e: Exception) {
            candidate.close()
            throw e
        }
    }

    private suspend fun googleCommand(block: suspend GoogleTvRemote.() -> Unit) {
        val current = googleTv
        try {
            (current ?: reconnectGoogleTv()).block()
        } catch (e: GoogleTvLinkException) {
            currentDevice?.let { device ->
                try { attempts.run(device.credentialKey, false) { connectGoogleTv(device, quiet = true) } }
                catch (failed: CancellationException) { throw failed }
                catch (failed: Exception) { googleTv = null; handleDisconnect(device, failed) }
            }
            throw e
        } catch (e: IOException) {
            // A ConnectFailure is already the result of a reconnect.
            if (e is ConnectFailure || current == null) throw e
            googleTv = null
            current.close()
            reconnectGoogleTv().block()
        }
    }

    private suspend fun reconnectGoogleTv(): GoogleTvRemote {
        reconnect()
        return googleTv ?: throw ConnectFailure(ConnectCode.UNREACHABLE)
    }

    private suspend fun connectRoku(device: AppleTvDevice) {
        attempts.commit {
            nowPlayingJob?.cancel()
            roku?.close()
            roku = null
            publishConnection(ConnectionState.Connecting(device))
        }
        val candidate = RokuRemote(device)
        val info = try { candidate.probe() }
        catch (e: RokuHttpException) {
            if (e.statusCode != 401 && e.statusCode != 403) throw e
            throw ConnectFailure(ConnectCode.ROKU_CONTROL_DISABLED, e)
        }
        rokuControlFailure(info.controlMode)?.let { throw ConnectFailure(it) }
        val verified = info.device
        // Another Roku may have taken over the saved address.
        if (verified.credentialKey != device.credentialKey) throw WrongDeviceException()
        attempts.commit {
            closeSessions()
            volumeBeforeMute = null
            rokuMuted = false
            roku = candidate
            currentDevice = verified
            rememberConnected(verified)
            lastCapabilities = MediaCapabilities(play = true, pause = true, volume = true)
            listener?.onCapabilitiesChanged(lastCapabilities!!)
            publishConnection(ConnectionState.Connected(verified, true, candidate.sessionId))
            pollRoku(verified, candidate)
        }
    }

    private fun pollRoku(device: AppleTvDevice, candidate: RokuRemote) {
        nowPlayingJob = scope.launch {
            var failures = 0
            while (isActive && roku === candidate) {
                try {
                    val np = candidate.playback()
                    if (roku !== candidate) break
                    failures = 0
                    lastNowPlaying = np
                    listener?.onPlaybackChanged(np)
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) {
                    Log.w(TAG, "Roku playback query failed", e)
                    if (++failures == 3) {
                        lastNowPlaying = null
                        listener?.onPlaybackChanged(null)
                    }
                    // Outside this job: reconnecting cancels it.
                    if (failures % 6 == 3) scope.launch { followRoku(device, candidate) }
                }
                delay(if (failures == 0) 2000 else 5000)
            }
        }
    }

    /** Reconnects only if the same Roku now answers at another address. */
    private suspend fun followRoku(device: AppleTvDevice, candidate: RokuRemote) {
        val found = refresher.find(device) ?: return
        if (found.address == device.address || roku !== candidate) return
        devicesById[device.credentialKey] = found
        try { attempt(device.credentialKey, preempt = false) }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { Log.w(TAG, "Roku moved but could not be reconnected", e) }
    }

    /** Sends a Roku command once; it is repeated only if it certainly never reached the TV. */
    private suspend fun rokuSend(target: RokuRemote, resend: Boolean = true, block: suspend RokuRemote.() -> Unit) {
        try {
            target.block()
        } catch (e: RokuHttpException) {
            if (e.statusCode != 401 && e.statusCode != 403) throw e
            throw blockRoku(target, e)
        } catch (e: RokuNotDelivered) {
            val device = currentDevice
            if (roku !== target || device == null) throw rokuBlocked ?: e
            attempt(device.credentialKey, preempt = false)
            val revived = roku
            if (!resend || revived == null) throw ConnectFailure(ConnectCode.UNREACHABLE, e)
            rokuSend(revived, resend = false, block)
        }
    }

    /** Publishes the refusal once and ends the session. */
    private suspend fun blockRoku(target: RokuRemote, cause: RokuHttpException): ConnectFailure {
        if (roku !== target) return rokuBlocked ?: ConnectFailure(ConnectCode.OTHER, cause)
        // Limited mode still answers queries; disabled refuses them too.
        val code = try { rokuControlFailure(target.probe().controlMode) ?: ConnectCode.ROKU_CONTROL_LIMITED }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { ConnectCode.ROKU_CONTROL_DISABLED }
        val failure = ConnectFailure(code, cause)
        attempts.locked {
            val device = currentDevice
            if (roku === target && device != null) {
                nowPlayingJob?.cancel()
                target.close()
                roku = null
                rokuBlocked = failure
                listener?.onPlaybackChanged(null)
                publishConnection(ConnectionState.Failed(device, code.reason, false, false, code.name))
            }
        }
        return rokuBlocked ?: failure
    }

    private var autoReconnectJob: Job? = null

    private fun handleDisconnect(device: AppleTvDevice, error: Throwable?) {
        if (userCancelled || currentDevice?.credentialKey != device.credentialKey) return
        textFocusGate.clear()
        remote = null
        googleTv = null
        cast?.close()
        cast = null
        if (device.kind == DeviceKind.HOMEPOD || device.kind == DeviceKind.AIRPLAY) {
            ap2?.onDisconnect = null
            runCatching { ap2?.close() }
            ap2 = null
        }
        publishConnection(ConnectionState.Connecting(device))
        Log.w(TAG, "companion dropped (${error?.message ?: "no cause"}); retrying")
        autoReconnectJob?.cancel()
        autoReconnectJob = scope.launch {
            var attempt = 0
            // The saved device, not the session: a failed attempt has no session.
            while (isActive && store.loadLastDevice()?.credentialKey == device.credentialKey) {
                delay((1000L * (1L shl attempt.coerceAtMost(5))).coerceAtMost(30_000))
                try {
                    attempt(device.credentialKey, preempt = false)
                    return@launch
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    Log.w(TAG, "reconnect attempt ${attempt + 1} failed", e)
                    // Only an absent TV is worth polling; the rest need the user.
                    if (e is VpnConnectionFailure || e is ConnectFailure &&
                        e.code != ConnectCode.UNREACHABLE && e.code != ConnectCode.OTHER) return@launch
                }
                attempt++
            }
        }
    }

    suspend fun disconnect() {
        letGo()
        autoReconnectJob?.cancel()
        attempts.cancelAll {
            closeSessions()
            store.clearLastDevice()
            publishConnection(ConnectionState.Disconnected)
        }
    }

    suspend fun forgetDevice(deviceId: String) {
        val key = deviceFor(deviceId)?.credentialKey ?: deviceId
        // A failed or reconnecting device has no session, but its retries must stop too.
        val state = connectionState
        val shown = (state as? ConnectionState.Failed)?.device ?: (state as? ConnectionState.Connecting)?.device
        if (listOfNotNull(currentDevice, shown, store.loadLastDevice()).any { it.credentialKey == key }) disconnect()
        store.forgetDevice(key)
        devicesById.remove(key)
        republishPairing(key)
    }

    /** Restores the last connection after process death; a no-op if nothing was saved. */
    suspend fun ensureConnected() {
        if (!isConnected() && !userCancelled) store.loadLastDevice()?.let { attempt(it.credentialKey, preempt = false) }
    }

    fun autoReconnectIfPossible() {
        if (userCancelled || isConnected()) return
        if (autoReconnectJob?.isActive == true) {
            if (connectionState !is ConnectionState.Failed) return
            // Foregrounding should not wait for a dropped session's long backoff.
            autoReconnectJob?.cancel()
        }
        val device = lastDevice() ?: return
        devicesById[device.credentialKey] = device
        currentDevice = device
        publishConnection(ConnectionState.Connecting(device))
        autoReconnectJob = scope.launch {
            try { attempt(device.credentialKey, preempt = false) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                Log.w(TAG, "Saved TV connection failed after retries", e)
            }
        }
    }

    /** Current session for a freshly bound JS runtime (Metro reload / process restart). */
    fun isConnected(): Boolean = remote != null || roku != null || fireTv != null || googleTv != null || (cast != null && currentDevice?.kind == DeviceKind.CAST) || (ap2 != null && currentDevice?.kind in listOf(DeviceKind.HOMEPOD, DeviceKind.AIRPLAY))

    /** A Fire TV or Cast device that can't change the volume leaves the keys to the phone. */
    fun handlesVolumeKeys(): Boolean = isConnected() && (fireTv == null && cast == null || lastCapabilities?.volume == true)
    fun snapshotPlayback(): NowPlaying? = lastNowPlaying
    fun snapshotVolume(): Double? = cast?.let(::castVolume) ?: ap2?.volume?.takeIf { currentDevice?.kind in listOf(DeviceKind.HOMEPOD, DeviceKind.AIRPLAY) }
    fun snapshotCapabilities(): MediaCapabilities? = lastCapabilities

    fun snapshotConnection(): ConnectionState {
        if (userCancelled || connectionState != ConnectionState.Disconnected) return connectionState
        val last = lastDevice() ?: return ConnectionState.Disconnected
        return ConnectionState.Connecting(last)
    }

    // -------------------------------------------------- now playing (MRP)

    private fun startNowPlaying(device: AppleTvDevice) {
        nowPlayingJob?.cancel()
        ap2?.onDisconnect = null
        runCatching { ap2?.close() }
        ap2 = null
        val credentials = store.loadAirPlay(device.credentialKey) ?: return
        nowPlayingJob = scope.launch {
            var attempt = 0
            while (isActive && currentDevice?.credentialKey == device.credentialKey) {
                val closed = CompletableDeferred<Unit>()
                val session = Ap2Session(device.address, credentials, scope, deviceName, device.airplayPort)
                ap2 = session
                session.onNowPlaying = { np ->
                    if (ap2 === session) {
                        publishPlayback(np, np.artworkUrl) { ap2 === session }
                    }
                }
                session.onDisconnect = { closed.complete(Unit) }
                try {
                    withTimeout(15_000) { session.connect() }
                    attempt = 0
                    closed.await()
                } catch (e: TimeoutCancellationException) {
                    Log.w(TAG, "now-playing connection timed out", e)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    Log.w(TAG, "now-playing tunnel failed", e)
                    if (isPairingRejected(e)) {
                        store.forgetAirPlay(device.credentialKey)
                        republishPairing(device.credentialKey)
                        publishConnection(ConnectionState.Connected(device, false))
                        break
                    }
                } finally {
                    session.onDisconnect = null
                    runCatching { session.close() }
                    if (ap2 === session) {
                        ap2 = null
                        lastNowPlaying = null
                        listener?.onPlaybackChanged(null)
                    }
                }
                delay((1000L * (1L shl attempt.coerceAtMost(4))).coerceAtMost(15_000))
                attempt++
            }
        }
    }

    /** Also finds a cover if [playback] has none: from [artworkUrl], or by title and artist. */
    private fun publishPlayback(playback: NowPlaying?, artworkUrl: String? = null, isCurrent: () -> Boolean) {
        if (playback == null) {
            artworkJob?.cancel()
            artworkJob = null
            artworkKey = null
            this.artworkUrl = null
            lastNowPlaying = null
            listener?.onPlaybackChanged(null)
            return
        }
        val key = Triple(playback.title.orEmpty(), playback.artist.orEmpty(), playback.appName.orEmpty())
        if (artworkKey != key || this.artworkUrl != artworkUrl || playback.artwork != null) {
            artworkJob?.cancel()
            artworkJob = null
            artworkKey = key
            this.artworkUrl = artworkUrl
        }
        val previous = lastNowPlaying
        val resolved = if (playback.artwork == null && previous != null &&
            Triple(previous.title.orEmpty(), previous.artist.orEmpty(), previous.appName.orEmpty()) == key) {
            playback.copy(artwork = previous.artwork)
        } else playback
        lastNowPlaying = resolved
        listener?.onPlaybackChanged(resolved)
        if (resolved.artwork == null && (artworkUrl != null || key.first.isNotBlank() && key.second.isNotBlank()) && artworkJob == null) {
            artworkJob = scope.launch {
                val bytes = withContext(Dispatchers.IO) {
                    artworkUrl?.let(artworkLookup::download) ?: artworkLookup.find(key.first, key.second, key.third)
                }
                val current = lastNowPlaying
                if (bytes != null && isCurrent() && artworkKey == key && current != null && current.artwork == null) {
                    val updated = current.copy(artwork = bytes)
                    lastNowPlaying = updated
                    listener?.onPlaybackChanged(updated)
                }
            }
        }
    }

    // ------------------------------------------------------------ commands

    /** Fire-and-forget-with-retry: an Apple TV drops the connection routinely when it sleeps. */
    private suspend fun <T> command(block: suspend AppleTvRemote.() -> T): T {
        rokuBlocked?.let { throw it }
        if (roku != null || fireTv != null || currentDevice?.isGoogleTv == true) throw UnsupportedOperationException("This command is not supported on this TV")
        val current = remote ?: return send(reconnect() ?: throw ConnectFailure(ConnectCode.UNREACHABLE), block)
        return try {
            send(current, block)
        } catch (e: Exception) {
            // A ConnectFailure is already the result of a reconnect.
            if (e is CancellationException || e is ConnectFailure || !isConnectionLost(e)) throw e
            send(reconnect() ?: throw e, block)
        }
    }

    private suspend fun <T> send(target: AppleTvRemote, block: suspend AppleTvRemote.() -> T): T = try {
        target.block()
    } catch (e: TimeoutCancellationException) {
        currentCoroutineContext().ensureActive()
        // A button release went unanswered. The press may have landed, so repair the link without resending.
        reconnect()
        throw ConnectFailure(ConnectCode.UNREACHABLE, e)
    }

    /** Throws the published connection failure, so the command reports the same code. */
    private suspend fun reconnect(): AppleTvRemote? {
        val device = currentDevice ?: lastDevice() ?: return null
        if (userCancelled) return null
        reconnectCount++
        attempt(device.credentialKey, preempt = false)
        return remote
    }

    private fun isConnectionLost(e: Exception): Boolean = e is IOException || e is ProtocolException

    suspend fun sleep() {
        roku?.let { rokuSend(it) { press("SLEEP") }; return }
        if (currentDevice?.isGoogleTv == true) { googleCommand { press(googleTvKey("SLEEP")) }; return }
        command { sleep() }
    }

    suspend fun wake(deviceId: String) {
        if (currentDevice?.credentialKey != deviceId) {
            // A Roku in standby may not answer queries yet; PowerOn is safe to send twice.
            deviceFor(deviceId)?.takeIf { it.isRoku }?.let {
                try { RokuRemote(it).press("WAKE") }
                catch (e: IOException) { Log.w(TAG, "Early Roku PowerOn failed", e) }
            }
            connect(deviceId)
        }
        roku?.let { rokuSend(it) { press("WAKE") }; return }
        if (currentDevice?.isGoogleTv == true) { googleCommand { press(googleTvKey("WAKE")) }; return }
        command { wake() }
    }

    /**
     * Companion Link has no dedicated hardware-mute command; only
     * [Button.VOLUME_UP]/[Button.VOLUME_DOWN] and, when the TV can route
     * volume (HDMI-CEC), an absolute [AppleTvRemote.setVolume]. Mute here
     * means "drive absolute volume to zero and remember what to restore."
     */
    private var rokuMuted = false
    suspend fun setMuted(muted: Boolean) {
        // Fire TV only has a toggle, and doesn't say whether it's muted.
        fireTv?.let { r -> volumeGate.withLock { fireCommand(r, "MUTE") }; return }
        if (currentDevice?.isGoogleTv == true) {
            // Also a toggle. Always send it: the TV may have been muted with its own remote, and a press must do something.
            volumeGate.withLock { googleCommand { press(googleTvKey("MUTE")) } }
            return
        }
        roku?.let {
            if (muted != rokuMuted) { rokuSend(it) { press("MUTE") }; rokuMuted = muted }
            return
        }
        volumeGate.withLock {
            if (currentDevice?.kind == DeviceKind.CAST) { requireCast().setMuted(muted); return@withLock }
            if (currentDevice?.kind in listOf(DeviceKind.HOMEPOD, DeviceKind.AIRPLAY)) {
                val session = ap2 ?: throw IllegalStateException("AirPlay session is not connected")
                if (muted) { volumeBeforeMute = session.volume ?: volumeBeforeMute; session.setVolume(0.0) }
                else { session.setVolume(volumeBeforeMute ?: 0.5); volumeBeforeMute = null }
                return@withLock
            }
            command {
                if (muted) {
                    volumeBeforeMute = getVolume() ?: volumeBeforeMute
                    setVolume(0.0)
                } else {
                    setVolume(volumeBeforeMute ?: 0.5)
                    volumeBeforeMute = null
                }
            }
        }
    }

    suspend fun setVolume(level: Double) {
        if (roku != null) throw UnsupportedOperationException("Use the volume buttons on Roku")
        volumeGate.withLock {
            if (currentDevice?.kind == DeviceKind.CAST) setCastVolume(level)
            else if (currentDevice?.kind in listOf(DeviceKind.HOMEPOD, DeviceKind.AIRPLAY))
                (ap2 ?: throw IllegalStateException("AirPlay session is not connected")).setVolume(level)
            else command { setVolume(level) }
        }
    }

    private fun buttonFromName(name: String): Button = when (name.uppercase()) {
        "UP" -> Button.UP
        "DOWN" -> Button.DOWN
        "LEFT" -> Button.LEFT
        "RIGHT" -> Button.RIGHT
        "MENU", "BACK" -> Button.MENU
        "SELECT" -> Button.SELECT
        "HOME", "TV" -> Button.HOME
        "PLAY_PAUSE" -> Button.PLAY_PAUSE
        "VOLUME_UP" -> Button.VOLUME_UP
        "VOLUME_DOWN" -> Button.VOLUME_DOWN
        "SIRI" -> Button.SIRI
        "SCREENSAVER" -> Button.SCREENSAVER
        "SLEEP" -> Button.SLEEP
        "WAKE" -> Button.WAKE
        "GUIDE" -> Button.GUIDE
        "CHANNEL_UP" -> Button.CHANNEL_UP
        "CHANNEL_DOWN" -> Button.CHANNEL_DOWN
        "PAGE_UP" -> Button.PAGE_UP
        "PAGE_DOWN" -> Button.PAGE_DOWN
        else -> throw IllegalArgumentException("Unknown button $name")
    }

    private suspend fun fireCommand(remote: FireTvRemote, name: String) = fireRequest(remote) { press(name) }

    private suspend fun <T> fireRequest(remote: FireTvRemote, block: suspend FireTvRemote.() -> T): T =
        try { remote.block() } catch (e: Exception) {
            if (e is CancellationException || e !is IOException) throw e
            val device = currentDevice
            if (fireTv === remote && device != null) {
                fireTv = null
                val stale = e is FireTvAuthenticationException
                if (stale) { store.forgetRejectedKey(device); republishPairing(device.credentialKey) }
                val failure = connectFailure(e, stale)
                publishConnection(ConnectionState.Failed(device, withoutAddresses(failure.message), stale, !stale, failureCode(failure)))
            }
            throw e
        }

    suspend fun pressButton(name: String) {
        if (currentDevice?.isGoogleTv == true) { googleTvKey(name).let { key -> buttonGate.withLock { googleCommand { press(key) } } }; return }
        fireTv?.let { r -> buttonGate.withLock { fireCommand(r, name) }; return }
        roku?.let { r -> buttonGate.withLock { rokuSend(r) { press(name) } }; return }
        if (currentDevice?.kind == DeviceKind.CAST) {
            when (name.uppercase()) {
                "VOLUME_UP" -> nudgeVolume(true)
                "VOLUME_DOWN" -> nudgeVolume(false)
                "PLAY_PAUSE" -> playPause()
                "NEXT" -> requireCast().next()
                "PREVIOUS" -> requireCast().previous()
                else -> throw CastUnsupportedException()
            }
            return
        }
        if (currentDevice?.kind in listOf(DeviceKind.HOMEPOD, DeviceKind.AIRPLAY)) {
            when (name.uppercase()) {
                "VOLUME_UP" -> nudgeVolume(true)
                "VOLUME_DOWN" -> nudgeVolume(false)
                "PLAY_PAUSE" -> playPause()
                "FAST_FORWARD", "NEXT", "NEXT_TRACK" -> ap2?.sendCommand(5) ?: throw IllegalStateException("AirPlay session is not connected")
                "REWIND", "PREVIOUS", "PREVIOUS_TRACK" -> ap2?.sendCommand(6) ?: throw IllegalStateException("AirPlay session is not connected")
                else -> throw UnsupportedOperationException("Button is not supported for AirPlay receivers")
            }
            return
        }
        when (name.uppercase()) {
            "VOLUME_UP" -> nudgeVolume(up = true)
            "VOLUME_DOWN" -> nudgeVolume(up = false)
            else -> buttonGate.withLock { command { press(buttonFromName(name)) } }
        }
    }

    /** Relative keys do not depend on a possibly stale or unavailable absolute level. */
    suspend fun nudgeVolume(up: Boolean) {
        volumeGate.withLock {
            val r = roku
            val fire = fireTv
            if (r != null) rokuSend(r) { press(if (up) "VOLUME_UP" else "VOLUME_DOWN") }
            else if (fire != null) fireCommand(fire, if (up) "VOLUME_UP" else "VOLUME_DOWN")
            else if (currentDevice?.isGoogleTv == true) googleCommand { press(googleTvKey(if (up) "VOLUME_UP" else "VOLUME_DOWN")) }
            else if (currentDevice?.kind in listOf(DeviceKind.HOMEPOD, DeviceKind.AIRPLAY)) {
                val session = ap2 ?: throw IllegalStateException("AirPlay session is not connected")
                session.volumeStep(up)
            }
            else if (currentDevice?.kind == DeviceKind.CAST) {
                val level = requireCast().volume?.level ?: throw CastUnsupportedException()
                setCastVolume((level + if (up) CAST_STEP else -CAST_STEP).coerceIn(0.0, 1.0))
            }
            else command { press(if (up) Button.VOLUME_UP else Button.VOLUME_DOWN) }
        }
    }

    /** A long press: down, long enough that the TV doesn't take it for a tap, then up. */
    suspend fun holdButton(name: String) = buttonGate.withLock { hold(name) { delay(HOLD_MS) } }

    /**
     * Holds a button for as long as the finger stays on it, until [endHold]. Apple TV, Fire TV and Roku repeat a button
     * that is down by themselves. Google TV isn't known to, and volume is a step at a time, so those are pressed repeatedly.
     *
     * Returns the sending, which can come later. The hold itself starts now, so that an [endHold] that follows always ends it.
     */
    fun startHold(name: String): suspend () -> Unit {
        val lifted = held.start(name)
        return {
            if (currentDevice?.isGoogleTv == true || name.startsWith("VOLUME")) repeatUntil(lifted) { pressButton(name) }
            else {
                val sent = buttonGate.withLock { !lifted.isCompleted.also { over -> if (!over) hold(name, follow = true) { waitFor(lifted) } } }
                // Over before an earlier press was out of the way: it still counts as one press.
                if (!sent) pressButton(name)
            }
        }
    }

    /** Ends the hold of [name], or of whatever is held. */
    fun endHold(name: String? = null) { held.end(name) }

    /** Gives a held button the time to come up while there is still a connection. */
    private suspend fun letGo() {
        if (held.end()) withTimeoutOrNull(1_000) { buttonGate.withLock { } }
    }

    /**
     * A TV may not notice that the phone dropped off the network, and would keep repeating a button that is down.
     * So when a hold fails, its release is sent until it arrives, for as long as this TV is the one in use.
     */
    private suspend fun keepReleasing(name: String, release: suspend () -> Unit, block: suspend () -> Unit) {
        val device = currentDevice?.credentialKey
        // A late release would cut this hold short, and it ends with one of its own.
        releases.remove(name)?.cancel()
        try { block() } catch (e: Exception) {
            val lost = e is IOException || e is ProtocolException
            if (lost && e !is FireTvAuthenticationException && e !is RokuHttpException) releases[name] = scope.launch {
                repeat(RELEASE_TRIES) {
                    delay(RELEASE_EVERY_MS)
                    if (currentDevice != null && currentDevice?.credentialKey != device) return@launch
                    if (runCatching { withTimeout(RELEASE_EVERY_MS) { release() } }.isSuccess) return@launch
                }
            }
            throw e
        }
    }

    /**
     * Keeps a button down on the TV until [until] returns. When the connection is replaced on the way,
     * a hold that is already over is only let go of, so it never happens a second time.
     */
    private suspend fun hold(name: String, follow: Boolean = false, until: suspend () -> Unit) {
        var over = false
        val held: suspend () -> Unit = { until(); over = true }
        val fire = fireTv
        val r = roku
        if (currentDevice?.isGoogleTv == true) {
            val key = googleTvKey(name)
            keepReleasing(name, { googleTv!!.release(key) }) { googleCommand { if (over) release(key) else hold(key, held) } }
        } else if (fire != null) keepReleasing(name, { fire.release(name) }) { fireRequest(fire) { hold(name, follow, held) } }
        else if (r != null) keepReleasing(name, { r.release(name) }) { rokuSend(r) { if (over) release(name) else hold(name, follow, held) } }
        else if (currentDevice?.kind in listOf(DeviceKind.CAST, DeviceKind.HOMEPOD, DeviceKind.AIRPLAY)) {
            throw UnsupportedOperationException("Speakers have no buttons to hold")
        } else {
            val button = buttonFromName(name)
            // The answer can be lost after the TV took the press, so a press that was sent is never sent again.
            val once = HoldOnce()
            keepReleasing(name, { remote!!.buttonUp(button) }) {
                command { once.send(hold = { onDown -> hold(button, onDown, until) }, release = { buttonUp(button) }) }
            }
        }
    }

    suspend fun playPause() {
        buttonGate.withLock {
            val before = lastNowPlaying
            val r = roku
            val fire = fireTv
            if (r != null) rokuSend(r) { press("PLAY_PAUSE") }
            else if (fire != null) fireCommand(fire, "PLAY_PAUSE")
            else if (currentDevice?.isGoogleTv == true) googleCommand { press(googleTvKey("PLAY_PAUSE")) }
            else if (currentDevice?.kind in listOf(DeviceKind.HOMEPOD, DeviceKind.AIRPLAY))
                (ap2 ?: throw IllegalStateException("AirPlay session is not connected")).sendCommand(3)
            else if (currentDevice?.kind == DeviceKind.CAST) requireCast().let {
                if (it.playback?.nowPlaying?.playbackState == PlaybackState.PLAYING) it.pause() else it.play()
            }
            else command { playPause() }
            // A device push received during the command takes precedence.
            if (before != null && lastNowPlaying === before &&
                before.playbackState in listOf(PlaybackState.PLAYING, PlaybackState.PAUSED)) {
                val next = before.copy(playbackState =
                    if (before.playbackState == PlaybackState.PLAYING) PlaybackState.PAUSED else PlaybackState.PLAYING)
                lastNowPlaying = next
                listener?.onPlaybackChanged(next)
            }
        }
    }

    suspend fun setPlaying(playing: Boolean) {
        buttonGate.withLock {
            val r = roku
            if (r != null) {
                val state = r.playback().playbackState
                if (state == PlaybackState.PLAYING && !playing || state == PlaybackState.PAUSED && playing) rokuSend(r) { press("PLAY_PAUSE") }
            } else if (fireTv != null) {
                throw UnsupportedOperationException("Fire TV does not report playback state")
            } else if (currentDevice?.isGoogleTv == true) {
                googleCommand { press(googleTvKey(if (playing) "PLAY" else "PAUSE")) }
            } else if (currentDevice?.kind in listOf(DeviceKind.HOMEPOD, DeviceKind.AIRPLAY))
                (ap2 ?: throw IllegalStateException("AirPlay session is not connected")).sendCommand(if (playing) 1 else 2)
            else if (currentDevice?.kind == DeviceKind.CAST) requireCast().let { if (playing) it.play() else it.pause() }
            else command { if (playing) play() else pause() }
        }
    }

    suspend fun skipBy(seconds: Double) {
        if (roku != null) throw UnsupportedOperationException("Roku does not support skipping by seconds")
        command { skipBy(seconds) }
    }

    /**
     * Companion Link only offers a relative skip, so an absolute seek is the
     * difference from the last known playhead position reported over MRP.
     */
    suspend fun seekTo(seconds: Double) {
        val currentPosition = lastNowPlaying?.position?.first
            ?: throw IllegalStateException("Current position unknown")
        command { skipBy(seconds - currentPosition) }
    }

    suspend fun sendText(text: String, clearPrevious: Boolean) {
        command { sendText(text, clearPrevious) }
    }

    suspend fun sendRokuEdit(sessionId: String, backspaces: Int, text: String) {
        buttonGate.withLock {
            val r = requireRokuSession(roku, sessionId)
            // Never resent: part of the edit may already be on screen.
            rokuSend(r, resend = false) {
                repeat(backspaces) { press("BACKSPACE") }
                if (text.isNotEmpty()) sendText(text)
            }
        }
    }

    suspend fun loadApps() {
        val device = currentDevice ?: throw IllegalStateException("Not connected")
        val currentRoku = roku
        if (currentRoku != null) {
            val apps = currentRoku.apps()
            if (currentDevice === device && roku === currentRoku) {
                listener?.onAppsChanged(device.credentialKey, apps)
            }
            return
        }
        val fire = fireTv
        if (fire != null) {
            // A TV that can't list its apps still takes button presses, so this doesn't end the connection.
            val apps = fire.apps()
            if (currentDevice === device && fireTv === fire) listener?.onAppsChanged(device.credentialKey, apps)
            return
        }

        val currentRemote = remote ?: throw IllegalStateException("Not connected")
        val apps = currentRemote.listApps()
        if (currentDevice === device && remote === currentRemote && roku == null) {
            listener?.onAppsChanged(device.credentialKey, apps)
        }
    }

    suspend fun launchApp(bundleId: String) {
        val device = currentDevice ?: throw IllegalStateException("Not connected")
        val currentRoku = roku
        if (currentRoku != null) {
            if (currentDevice !== device || roku !== currentRoku) throw IllegalStateException("TV session changed")
            rokuSend(currentRoku) { launch(bundleId) }
            return
        }
        fireTv?.let { r -> buttonGate.withLock { fireRequest(r) { launch(bundleId) } }; return }
        if (device.isGoogleTv) { buttonGate.withLock { googleCommand { launch(bundleId) } }; return }

        val currentRemote = remote ?: throw IllegalStateException("Not connected")
        if (currentDevice !== device || remote !== currentRemote || roku != null) {
            throw IllegalStateException("TV session changed")
        }
        currentRemote.launchApp(bundleId)
    }

    // ------------------------------------------------------- touch surface

    private data class TouchSample(val x: Int, val y: Int, val phase: TouchPhase)

    fun touchStart(x: Double, y: Double) = enqueueTouch(x, y, TouchPhase.PRESS)
    fun touchMove(x: Double, y: Double) = enqueueTouch(x, y, TouchPhase.HOLD)
    fun touchEnd(x: Double, y: Double) = enqueueTouch(x, y, TouchPhase.RELEASE)

    private fun enqueueTouch(x: Double, y: Double, phase: TouchPhase) {
        touchEventsReceived++
        touchChannel.trySend(
            TouchSample(x.roundToInt().coerceIn(0, 1000), y.roundToInt().coerceIn(0, 1000), phase),
        )
    }

    /**
     * A swipe is Press, then Holds, then Release, and must reach the device
     * in that order -- so a single consumer drains a channel rather than one
     * coroutine per sample. Hold samples are throttled to ~12ms/83Hz (the
     * coordinates are absolute; the wire does not need more), matching the
     * value the upstream reference app settled on.
     */
    private suspend fun drainTouch() {
        var lastHoldNanos = 0L
        for (sample in touchChannel) {
            if (sample.phase == TouchPhase.HOLD) {
                val now = System.nanoTime()
                if (now - lastHoldNanos < HOLD_THROTTLE_NANOS) {
                    touchEventsCoalesced++
                    continue
                }
                lastHoldNanos = now
            }
            val r = remote ?: continue
            touchEventsSent++
            runCatching { r.touch(sample.x, sample.y, sample.phase) }
        }
    }

    // ---------------------------------------------------------- diagnostics

    fun diagnosticsSnapshot(): Map<String, Any?> = mapOf(
        "connected" to isConnected(),
        "currentDeviceName" to currentDevice?.name,
        "discoveredDeviceCount" to devicesById.size,
        "reconnectCount" to reconnectCount,
        "mrpConnected" to (ap2 != null),
        "touchEventsReceived" to touchEventsReceived,
        "touchEventsSent" to touchEventsSent,
        "touchEventsCoalesced" to touchEventsCoalesced,
    )

    // -------------------------------------------------------------- lifecycle

    fun shutdown() {
        textFocusGate.clear()
        discoveryJob?.cancel()
        refreshJob?.cancel()
        autoReconnectJob?.cancel()
        nowPlayingJob?.cancel()
        remote?.onDisconnect = null
        ap2?.onDisconnect = null
        touchChannel.close()
        runCatching { remote?.close() }
        googleTv?.close()
        cast?.close()
        runCatching { ap2?.close() }
        closePairing()
        closeAirPlayPairing()
    }

    private companion object {
        /** Process-wide so a recreated service does not undo the user's cancel. */
        @Volatile var userCancelled = false
        const val TAG = "AppleTVController"
        val AUDIO_KINDS = setOf(DeviceKind.HOMEPOD, DeviceKind.AIRPLAY, DeviceKind.APPLE_TV, DeviceKind.CAST)
        const val DISCOVERY_TIMEOUT_MS = 10_000L
        const val QUICK_SCAN_MS = 3_000L
        // Ap2Session's own AIRPLAY_PORT constant is private; 7000 is the
        // fixed AirPlay control port and is what upstream's app module uses
        // directly for the same reason.
        const val AIRPLAY_PORT = 7000
        /** The step Google speakers use themselves. */
        const val CAST_STEP = 0.05
        /** TVs take half a second or more for a hold. */
        const val HOLD_MS = 1_000L
        const val RELEASE_TRIES = 150
        const val RELEASE_EVERY_MS = 2_000L
        const val HOLD_THROTTLE_NANOS = 12_000_000L
    }
}

class TransferUnsupportedException : UnsupportedOperationException("Playback output routing is not supported by this protocol implementation")

class UnknownTargetException : IllegalArgumentException("Unknown playback target")

class TransferFailure(val code: String, message: String) : Exception(message)
