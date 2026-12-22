package com.privateremote.appletv.appletv

/** `ecp-setting-mode` from query/device-info. Older firmware omits it and allows control. */
internal fun rokuControlFailure(mode: String?): ConnectCode? = when (mode?.trim()?.lowercase()) {
    "disabled" -> ConnectCode.ROKU_CONTROL_DISABLED
    "limited" -> ConnectCode.ROKU_CONTROL_LIMITED
    else -> null
}

/** The serial Roku advertises in SSDP, available even when ECP refuses every request. */
internal fun rokuSerialFromSsdp(response: String): String? =
    Regex("""^USN:\s*uuid:roku:ecp:([A-Za-z0-9]+)\s*$""", setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE))
        .find(response)?.groupValues?.get(1)
