package com.privateremote.appletv.appletv

import android.content.Context
import android.graphics.BitmapFactory
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.Locale

/** Best-effort covers for music and YouTube videos. Only an exact title and artist or channel counts, so nothing gets a wrong picture. */
internal class ArtworkLookup(context: Context) {
    private val directory = context.cacheDir.resolve("artwork-lookup").apply { mkdirs() }
    private val memory = object : LinkedHashMap<String, ByteArray>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ByteArray>?) = size > 20
    }

    /** The cover a device says goes with what it plays. */
    fun download(url: String): ByteArray? {
        synchronized(memory) { memory[url]?.let { return it } }
        return runCatching {
            if (URI(url).scheme !in setOf("http", "https")) return null
            fetch(url, MAX_BYTES)?.takeIf(::isPicture)?.also { synchronized(memory) { memory[url] = it } }
        }.getOrNull()
    }

    fun find(title: String, artist: String, app: String): ByteArray? {
        if (title.isBlank() || artist.isBlank()) return null
        val key = listOf(title, artist, app).joinToString("\u0000")
        synchronized(memory) { memory[key]?.let { return it } }
        val name = MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }
        val file = directory.resolve(name)
        val cached = runCatching { if (file.length() in 1..MAX_BYTES.toLong()) file.readBytes() else null }.getOrNull()
        if (cached != null) { synchronized(memory) { memory[key] = cached }; return cached }
        return runCatching {
            val bytes = (if (app.equals("YouTube", ignoreCase = true)) youTubeThumbnail(title, artist) else songCover(title, artist)) ?: return null
            directory.listFiles()?.sortedByDescending { it.lastModified() }?.drop(49)?.forEach { it.delete() }
            file.writeBytes(bytes)
            synchronized(memory) { memory[key] = bytes }
            bytes
        }.getOrNull()
    }

    private fun songCover(title: String, artist: String): ByteArray? {
        val term = URLEncoder.encode("$title $artist", "UTF-8")
        val json = JSONObject(String(fetch("https://itunes.apple.com/search?media=music&entity=song&limit=20&term=$term", 256 * 1024) ?: return null))
        val results = json.optJSONArray("results") ?: return null
        val match = (0 until results.length()).mapNotNull { results.optJSONObject(it) }.firstOrNull {
            normalize(it.optString("trackName")) == normalize(title) &&
                normalize(it.optString("artistName")) == normalize(artist)
        } ?: return null
        val url = match.optString("artworkUrl100").replace("100x100bb", "1024x1024bb")
        val uri = URI(url)
        if (uri.scheme != "https" || !uri.host.orEmpty().endsWith(".mzstatic.com")) return null
        return fetch(url, MAX_BYTES)?.takeIf(::isPicture)
    }

    /** YouTube on a TV sends a video's title and channel, but no picture. */
    private fun youTubeThumbnail(title: String, channel: String): ByteArray? {
        val request = JSONObject()
            .put("context", JSONObject().put("client", JSONObject().put("clientName", "WEB").put("clientVersion", "2.20260101.00.00")))
            .put("query", "$title $channel")
        val answer = fetch("https://www.youtube.com/youtubei/v1/search?prettyPrint=false", 4 * MAX_BYTES, request.toString()) ?: return null
        val id = youTubeVideo(JSONObject(String(answer)), title, channel) ?: return null
        // Not every video has the large one. The small one has no black bars either.
        return listOf("maxresdefault", "mqdefault").firstNotNullOfOrNull { size ->
            fetch("https://i.ytimg.com/vi/$id/$size.jpg", MAX_BYTES)?.takeIf(::isPicture)
        }
    }

    /** Bounds decoding returns null by design; validate dimensions separately. */
    private fun isPicture(bytes: ByteArray): Boolean {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        return bounds.outWidth in 1..4096 && bounds.outHeight in 1..4096
    }

    private fun fetch(url: String, limit: Int, json: String? = null): ByteArray? {
        val connection = URI(url).toURL().openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 2500
            connection.readTimeout = 2500
            connection.instanceFollowRedirects = false
            if (json != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(json.toByteArray()) }
            }
            if (connection.responseCode != 200 || connection.contentLength > limit) return null
            return connection.inputStream.use { input ->
                val output = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (output.size() + count > limit) return null
                    output.write(buffer, 0, count)
                }
                output.toByteArray()
            }
        } finally { connection.disconnect() }
    }

    private companion object { const val MAX_BYTES = 1024 * 1024 }
}

private fun normalize(value: String) = value.trim().lowercase(Locale.ROOT).replace(Regex("\\s+"), " ")

/** The id of the video with exactly this title and channel in what YouTube's search answered. */
internal fun youTubeVideo(answer: JSONObject, title: String, channel: String): String? {
    fun text(value: JSONObject?): String {
        val runs = value?.optJSONArray("runs") ?: return ""
        return (0 until runs.length()).joinToString("") { runs.optJSONObject(it)?.optString("text").orEmpty() }
    }
    fun search(node: Any?): String? = when (node) {
        is JSONArray -> (0 until node.length()).firstNotNullOfOrNull { search(node.opt(it)) }
        is JSONObject -> node.optJSONObject("videoRenderer")
            ?.takeIf { normalize(text(it.optJSONObject("title"))) == normalize(title) && normalize(text(it.optJSONObject("ownerText"))) == normalize(channel) }
            ?.optString("videoId")?.takeIf { it.matches(Regex("[\\w-]{11}")) }
            ?: node.keys().asSequence().firstNotNullOfOrNull { search(node.opt(it)) }
        else -> null
    }
    return search(answer)
}
