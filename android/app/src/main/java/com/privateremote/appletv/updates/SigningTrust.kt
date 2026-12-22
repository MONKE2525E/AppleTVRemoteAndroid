package com.privateremote.appletv.updates

/** Decides whether a downloaded APK's signer may replace the installed app. Digests are lowercase SHA-256 of the certificate. */
object SigningTrust {
    /** The release certificate this app may rotate to, using an APK Signature Scheme v3 lineage. */
    const val ROTATED_CERTIFICATE = "b64c023f58d36852c8ef43b8ef4c507a7bb47e8b08c82c1854909568dbd64996"

    /**
     * [installed] and [archive] are the current signers. [archiveHistory] is the archive's signing
     * history, empty before API 28.
     */
    fun accepts(installed: Set<String>, archive: Set<String>, archiveHistory: Set<String>): Boolean {
        if (installed.isEmpty()) return false
        if (archive == installed) return true
        // Forward rotation only: once on the new key, an APK signed by the old one falls through to false.
        return archive == setOf(ROTATED_CERTIFICATE) && installed.size == 1 && archiveHistory.containsAll(installed)
    }
}
