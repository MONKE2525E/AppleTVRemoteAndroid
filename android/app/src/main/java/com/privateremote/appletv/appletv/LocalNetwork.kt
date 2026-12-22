package com.privateremote.appletv.appletv

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface

internal data class Subnet(val address: Inet4Address, val prefixLength: Int) {
    operator fun contains(other: Inet4Address): Boolean {
        if (prefixLength !in 1..32) return false
        fun bits(value: Inet4Address) = value.address.fold(0) { total, byte -> (total shl 8) or (byte.toInt() and 0xff) }
        val mask = -1 shl (32 - prefixLength)
        return bits(address) and mask == bits(other) and mask
    }
}

internal data class NetworkState(val hasLan: Boolean, val vpnActive: Boolean, val subnets: List<Subnet>)

private val IPV4 = Regex("""\d{1,3}(\.\d{1,3}){3}""")

private fun ipv4(address: String): Inet4Address? =
    if (IPV4.matches(address)) runCatching { InetAddress.getByName(address) as? Inet4Address }.getOrNull() else null

/** True only for an IPv4 device that no local subnet contains. */
internal fun isOffSubnet(address: String, subnets: List<Subnet>): Boolean {
    val device = ipv4(address) ?: return false
    return !device.isLoopbackAddress && subnets.isNotEmpty() && subnets.none { device in it }
}

/**
 * Whether connecting cannot work from this network. [savedAddress] is only set for
 * the saved device; [routed] records that it was reached off-subnet before (VLANs).
 */
internal fun isWrongNetwork(network: NetworkState, address: String, savedAddress: Boolean, routed: Boolean): Boolean {
    if (network.vpnActive || ipv4(address)?.isLoopbackAddress == true) return false
    if (!network.hasLan) return true
    return savedAddress && !routed && isOffSubnet(address, network.subnets)
}

/** Needs only ACCESS_NETWORK_STATE, never location. Interfaces also cover a phone hotspot. */
internal fun readNetworkState(context: Context): NetworkState {
    val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    @Suppress("DEPRECATION")
    val capabilities = connectivity.allNetworks.mapNotNull(connectivity::getNetworkCapabilities)
    val interfaces = runCatching {
        NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }
    }.getOrDefault(emptyList())
    val lanNames = Regex("""(wlan|swlan|softap|ap|eth|rndis|usb|bt-pan)\d*""")
    return NetworkState(
        hasLan = capabilities.any {
            it.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || it.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
        } || interfaces.any { lanNames.matches(it.name) && it.interfaceAddresses.any { a -> a.address is Inet4Address } },
        vpnActive = capabilities.any { it.hasTransport(NetworkCapabilities.TRANSPORT_VPN) },
        subnets = interfaces.flatMap { it.interfaceAddresses }.mapNotNull { link ->
            (link.address as? Inet4Address)?.let { Subnet(it, link.networkPrefixLength.toInt()) }
        },
    )
}
