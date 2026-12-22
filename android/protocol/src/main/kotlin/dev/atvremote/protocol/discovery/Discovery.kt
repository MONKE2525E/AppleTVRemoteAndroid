package dev.atvremote.protocol.discovery

/** An Apple TV (or other Companion-capable device) found on the local network. */
data class AppleTvDevice(
    val name: String,
    val address: String,
    val port: Int,
    /** Hardware identifier, e.g. "AppleTV14,1". */
    val model: String? = null,
    /** Stable per-device identifier advertised as rpMRtID. */
    val identifier: String? = null,
    val kind: DeviceKind = classifyDevice(model, identifier),
    val outputUid: String? = null,
    val airplayPort: Int = 7000,
    /** An AirPlay or Cast receiver that shows video: a TV rather than a speaker. */
    val hasScreen: Boolean = false,
    /** False for a receiver that only speaks the original AirPlay. */
    val airPlay2: Boolean = true,
    /** The AirPlay group it is in now. */
    val groupId: String? = null,
    /** Paired with other speakers for good: a stereo pair or an Apple TV's home theater. */
    val inSpeakerSet: Boolean = false,
    /** The Apple TV this HomePod is a home theater speaker of. See [withHomeTheaters]. */
    val playsThrough: String? = null,
) {
    /**
     * Key used to store credentials for this device.
     *
     * Deliberately excludes the port: an Apple TV rotates its ephemeral
     * Companion port, so including it would orphan the stored pairing.
     */
    val credentialKey: String get() = identifier ?: address
    val isGoogleTv: Boolean get() = identifier?.startsWith(GOOGLE_TV_ID) == true
}

private const val GOOGLE_TV_ID = "googletv:"
private const val CAST_ID = "cast:"

const val CAST_SERVICE_TYPE = "_googlecast._tcp"
/** Google's TV remote service, on Android TV and Google TV. */
const val GOOGLE_TV_SERVICE_TYPE = "_androidtvremote2._tcp"
const val COMPANION_SERVICE_TYPE = "_companion-link._tcp"
const val COMPANION_SERVICE = "$COMPANION_SERVICE_TYPE.local."

/**
 * Discovery is platform-specific: the JVM uses jmDNS, Android uses NsdManager.
 * Keeping the protocol module free of either lets both consume it unchanged.
 */
interface DeviceDiscovery {
    suspend fun scan(timeoutMs: Long = 6000): List<AppleTvDevice>
}

/** Device types supported by the app's public discovery contract. */
enum class DeviceKind(val wireValue: String) {
    APPLE_TV("apple_tv"), ROKU("roku"), HOMEPOD("homepod"),
    AIRPLAY("airplay"), ANDROID_TV("android_tv"), FIRE_TV("fire_tv"), CAST("cast"),
}

fun classifyDevice(model: String?, identifier: String?, serviceType: String = COMPANION_SERVICE_TYPE): DeviceKind = when {
    identifier?.startsWith("roku:") == true -> DeviceKind.ROKU
    identifier?.startsWith("firetv:") == true -> DeviceKind.FIRE_TV
    identifier?.startsWith(GOOGLE_TV_ID) == true -> DeviceKind.ANDROID_TV
    identifier?.startsWith(CAST_ID) == true || serviceType.contains(CAST_SERVICE_TYPE, ignoreCase = true) -> DeviceKind.CAST
    serviceType.contains(GOOGLE_TV_SERVICE_TYPE, ignoreCase = true) -> DeviceKind.ANDROID_TV
    model?.startsWith("AudioAccessory", ignoreCase = true) == true -> DeviceKind.HOMEPOD
    serviceType.contains("_airplay._tcp", ignoreCase = true) -> DeviceKind.AIRPLAY
    else -> DeviceKind.APPLE_TV
}

/** AirPlay feature bits for video (0), screen mirroring (7) and video v2 (49), sent as "0xLOW,0xHIGH". */
private fun airplayShowsVideo(features: String?): Boolean {
    val words = features?.split(',')?.map { it.trim().removePrefix("0x").toLongOrNull(16) ?: 0L } ?: return false
    return words[0] and 0x81L != 0L || (words.getOrElse(1) { 0L } and 0x20000L) != 0L
}

/** Feature bits only AirPlay 2 receivers have: unified media control (38) and its pairing (48). */
private fun airplayIsVersion2(features: String?): Boolean {
    val high = features?.split(',')?.getOrNull(1)?.trim()?.removePrefix("0x")?.toLongOrNull(16) ?: return false
    return high and 0x10040L != 0L
}

/** Cast speakers and groups lack the video capability, bit 0 of `ca`. */
private fun castShowsVideo(capabilities: String?): Boolean = capabilities?.toLongOrNull()?.let { it and 1L != 0L } ?: true

/**
 * A TV also answers as an AirPlay or Cast receiver. Keep the entry that can be fully controlled.
 * A Cast group is found at the address of one of its members, but is not that device.
 */
fun withoutReceiverDuplicates(devices: List<AppleTvDevice>): List<AppleTvDevice> {
    val tvs = devices.filter { it.kind == DeviceKind.ROKU || it.kind == DeviceKind.FIRE_TV || it.isGoogleTv }.map { it.address }.toSet()
    return devices.filterNot { (it.kind == DeviceKind.AIRPLAY || it.kind == DeviceKind.CAST && it.hasScreen) && it.address in tvs }
}

/**
 * Marks the HomePods that are an Apple TV's home theater speakers. The Apple TV relays their
 * traffic, which can take half a second each way, so sound has to go to the Apple TV instead.
 */
fun withHomeTheaters(devices: List<AppleTvDevice>): List<AppleTvDevice> {
    val tvs = devices.filter { it.groupId != null && it.model?.startsWith("AppleTV") == true }.associateBy { it.groupId }
    return devices.map { device ->
        val tv = if (device.kind == DeviceKind.HOMEPOD && device.inSpeakerSet) tvs[device.groupId] else null
        if (device.playsThrough == tv?.name) device else device.copy(playsThrough = tv?.name)
    }
}

/** Parse the relevant DNS-SD TXT records without Android dependencies. */
fun deviceFromService(name: String, address: String, port: Int, serviceType: String, txt: Map<String, String>): AppleTvDevice {
    val attributes = txt.mapKeys { it.key.lowercase() }
    val model = attributes["rpmd"] ?: attributes["model"] ?: attributes["md"]
    val kind = classifyDevice(model, null, serviceType)
    val id = when (kind) {
        DeviceKind.ANDROID_TV ->
            // `bt` is the TV's Bluetooth address, which outlives a renamed TV.
            GOOGLE_TV_ID + (attributes["bt"]?.ifBlank { null } ?: name)
        DeviceKind.CAST -> attributes["id"]?.let { CAST_ID + it }
        DeviceKind.AIRPLAY, DeviceKind.HOMEPOD -> attributes["deviceid"] ?: attributes["pi"] ?: attributes["rpmrtid"]
        else -> attributes["rpmrtid"]
    }
    val uid = attributes["psi"] ?: attributes["pi"] ?: attributes["deviceid"]
    val airplayPort = if (serviceType.contains("_airplay._tcp", ignoreCase = true)) port else 7000
    // Cast service names end in a long ID; `fn` is the name its owner chose.
    val shownName = attributes["fn"]?.takeIf { kind == DeviceKind.CAST && it.isNotBlank() } ?: name
    return AppleTvDevice(shownName, address, port, model, id, kind, uid, airplayPort,
        hasScreen = when (kind) {
            DeviceKind.AIRPLAY -> airplayShowsVideo(attributes["features"])
            DeviceKind.CAST -> castShowsVideo(attributes["ca"])
            else -> false
        },
        airPlay2 = kind != DeviceKind.AIRPLAY || airplayIsVersion2(attributes["features"]),
        groupId = attributes["gid"]?.ifBlank { null },
        inSpeakerSet = !attributes["tsid"].isNullOrBlank())
}
