package com.privateremote.appletv.appletv

import dev.atvremote.protocol.companion.AppInfo
import dev.atvremote.protocol.discovery.AppleTvDevice
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

class FireTvAuthenticationException : IOException("Fire TV pairing was rejected. Pair it again.")

val AppleTvDevice.isFireTv: Boolean get() = identifier?.startsWith("firetv:") == true

/** Apps in the TV's own order. A shortcut opens by its launch name rather than its package. */
internal fun parseFireTvApps(body: String): List<AppInfo> {
    val list = JSONArray(body)
    return (0 until list.length()).mapNotNull { index ->
        val app = list.optJSONObject(index) ?: return@mapNotNull null
        fun text(key: String) = if (app.isNull(key)) null else app.optString(key).trim().ifEmpty { null }
        if (!app.optBoolean("isInstalled", true)) return@mapNotNull null
        val id = text("appShortcutLaunchIntent")?.takeIf { app.optBoolean("isShortcutApp") } ?: text("appId") ?: return@mapNotNull null
        AppInfo(text("name") ?: return@mapNotNull null, id, text("tvIconArt")?.takeIf { it.startsWith("https://") })
    }.distinctBy { it.bundleId }
}

/** The pinned certificate identifies the TV. Android only reuses a connection for the very same verifier object. */
private val ANY_HOST = HostnameVerifier { _, _ -> true }

/** Keys the TV takes a separate press and release for. */
private val HOLDABLE = setOf("dpad_up", "dpad_down", "dpad_left", "dpad_right", "select", "home")

/** The receiver uses a self-signed certificate. Keep the first certificate for the
 * duration of pairing and pin it alongside the token for subsequent requests. */
class FireTvRemote(private val device: AppleTvDevice, certificate: String? = null, private val token: String? = null, private val dialPort: Int = 8009) {
    private var fingerprint: String? = certificate

    /** When this app last started the TV's remote service, which also turns the TV on. */
    @Volatile private var activatedAt: Long? = null

    suspend fun startPairing() {
        withActivation { request("/v1/FireTV/pin/display", JSONObject().put("friendlyName", "Android Remote")) }
    }

    suspend fun completePairing(pin: String): Pair<String, String> {
        require(pin.matches(Regex("[0-9]{4}"))) { "Enter the four-digit code" }
        val body = request("/v1/FireTV/pin/verify", JSONObject().put("pin", pin))
        val newToken = JSONObject(body).optString("description").takeIf { it.isNotBlank() }
            ?: throw IOException("Fire TV did not accept the pairing code")
        return Pair(newToken, fingerprint ?: throw IOException("Fire TV certificate unavailable"))
    }

    suspend fun verify() { JSONObject(withActivation { request("/v1/FireTV/status", method = "GET") }) }

    /** Whether the TV passes volume keys on. Some sticks can't control the TV they are plugged into. */
    suspend fun supportsVolume(): Boolean =
        JSONObject(request("/v1/FireTV", method = "GET")).optBoolean("isVolumeControlsSupported")

    suspend fun apps(): List<AppInfo> = parseFireTvApps(request("/v1/FireTV/appsV2", method = "GET", limit = 1 shl 20))

    suspend fun launch(id: String) { request("/v1/FireTV/app/${URLEncoder.encode(id, "UTF-8").replace("+", "%20")}") }

    private suspend fun <T> withActivation(block: suspend () -> T): T {
        try { return block() } catch (e: java.net.ConnectException) {
            activate()
            kotlinx.coroutines.delay(1000)
            return block()
        }
    }

    private suspend fun activate() = withContext(Dispatchers.IO) {
        val host = if (device.address.contains(':')) "[${device.address}]" else device.address
        val conn = URL("http://$host:$dialPort/apps/FireTVRemote").openConnection() as java.net.HttpURLConnection
        try {
            conn.instanceFollowRedirects = false
            conn.connectTimeout = 4000
            conn.readTimeout = 4000
            conn.requestMethod = "POST"
            conn.doOutput = true
            conn.setFixedLengthStreamingMode(0)
            conn.outputStream.close()
            if (conn.responseCode !in 200..299) throw IOException("Fire TV activation failed (HTTP ${conn.responseCode})")
            activatedAt = System.nanoTime()
        } finally { conn.disconnect() }
    }

    /**
     * Turns the TV off or on, whichever it isn't. After a few minutes in standby it stops listening, and activating
     * it turns it on. A press just after that was meant to turn it on, so it must not toggle it back off.
     */
    private suspend fun pressPower() {
        if (activatedAt?.let { System.nanoTime() - it < 10_000_000_000 } != true) {
            try { request("/v1/FireTV?action=power"); return }
            catch (e: java.net.ConnectException) { activate(); kotlinx.coroutines.delay(1000) }
        }
        request("/v1/FireTV?action=wakeup")
        activatedAt = null
    }

    /** Keeps a key down until [until] returns. */
    suspend fun hold(name: String, until: suspend () -> Unit) {
        val action = action(name)
        if (action !in HOLDABLE) throw UnsupportedOperationException("This control can't be held on Fire TV")
        holdKey(until, down = { key(action, "keyDown") }, up = { release(name) }, mayHaveLanded = ::mayHaveLanded)
    }

    /** A down followed by its up as soon as the TV has answered. */
    private suspend fun tap(name: String) {
        try { key(action(name), "keyDown") }
        catch (e: Throwable) {
            if (mayHaveLanded(e)) runCatching { release(name) }.onFailure(e::addSuppressed)
            throw e
        }
        release(name)
    }

    /** A keyDown that timed out may still have reached the TV. */
    private fun mayHaveLanded(e: Throwable) = e !is FireTvAuthenticationException

    /** Tried twice, because a key that stays down keeps repeating on the TV. */
    suspend fun release(name: String) = kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) {
        try { key(action(name), "keyUp") }
        catch (e: FireTvAuthenticationException) { throw e }
        catch (_: IOException) { key(action(name), "keyUp") }
    }

    private suspend fun key(action: String, type: String) {
        request("/v1/FireTV?action=$action", JSONObject().put("keyActionType", type))
    }

    suspend fun press(name: String) {
        when (name.uppercase()) {
            "POWER" -> pressPower()
            "PLAY_PAUSE" -> request("/v1/media?action=play")
            "UP", "DOWN", "LEFT", "RIGHT", "SELECT" -> tap(name)
            else -> request("/v1/FireTV?action=${action(name)}")
        }
    }

    private fun action(name: String) = when (name.uppercase()) {
        "UP" -> "dpad_up"
        "DOWN" -> "dpad_down"
        "LEFT" -> "dpad_left"
        "RIGHT" -> "dpad_right"
        "SELECT" -> "select"
        "BACK", "MENU" -> "back"
        "HOME", "TV" -> "home"
        "VOLUME_UP" -> "volume_up"
        "VOLUME_DOWN" -> "volume_down"
        "MUTE" -> "mute"
        else -> throw UnsupportedOperationException("This control is not supported on Fire TV")
    }

    /** One per TV, so connections are reused: a new handshake between keyDown and keyUp made a tap last long enough to be a hold. */
    private val socketFactory by lazy {
        val trust = object : X509TrustManager {
            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
            override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) = Unit
            override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
                if (chain.isEmpty()) throw CertificateException("Missing Fire TV certificate")
                val actual = MessageDigest.getInstance("SHA-256").digest(chain[0].encoded)
                    .joinToString("") { "%02x".format(it.toInt() and 0xff) }
                val expected = fingerprint
                if (expected != null && expected != actual) throw CertificateException("Fire TV certificate changed")
                fingerprint = actual
            }
        }
        SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }.socketFactory
    }

    private suspend fun request(path: String, body: JSONObject? = null, method: String = "POST", limit: Int = 65536): String = withContext(Dispatchers.IO) {
        val urlHost = if (device.address.contains(':')) "[${device.address}]" else device.address
        val conn = URL("https://$urlHost:${device.port}$path").openConnection() as HttpsURLConnection
        try { closeOnCancellation({ conn.disconnect() }) {
            conn.sslSocketFactory = socketFactory
            conn.hostnameVerifier = ANY_HOST
            conn.connectTimeout = 4000
            conn.readTimeout = 4000
            conn.instanceFollowRedirects = false
            conn.requestMethod = method
            conn.setRequestProperty("X-Api-Key", "0987654321")
            token?.let { conn.setRequestProperty("X-Client-Token", it) }
            if (method == "POST") {
                val bytes = body?.toString()?.toByteArray(Charsets.UTF_8) ?: ByteArray(0)
                conn.setRequestProperty("Content-Type", "application/json")
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
            }
            val status = conn.responseCode
            if (status == 401 || status == 403) throw FireTvAuthenticationException()
            if (status !in 200..299) throw IOException("Fire TV request failed (HTTP $status)")
            conn.inputStream.use { input ->
                val bytes = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(4096)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (bytes.size() + count > limit) throw IOException("Fire TV response too large")
                    bytes.write(buffer, 0, count)
                }
                bytes.toString("UTF-8")
            }
        } }
        // Only a failed request drops its connection.
        catch (e: Throwable) { conn.disconnect(); throw e }
    }
}
