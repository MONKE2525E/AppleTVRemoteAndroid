package com.privateremote.appletv.appletv

import dev.atvremote.protocol.cast.CastUnsupportedException
import dev.atvremote.protocol.companion.ProtocolException
import dev.atvremote.protocol.googletv.GoogleTvLinkException
import dev.atvremote.protocol.hap.HapCodeRequiredException
import dev.atvremote.protocol.hap.HapError
import dev.atvremote.protocol.hap.HapException
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.TimeoutCancellationException
import java.io.IOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException

/** Failure codes shared with JS through `connectionChanged.code` and rejected promises. */
internal enum class ConnectCode(val reason: String) {
    UNREACHABLE("Could not reach the TV. Check that it is on and connected to the same network."),
    WRONG_NETWORK("This phone is not on the same network as the TV. Connect to the TV's Wi-Fi and try again."),
    ROKU_CONTROL_DISABLED("Control by mobile apps is turned off on this device. Enable it in the advanced system settings."),
    ROKU_CONTROL_LIMITED("This device only allows limited control by mobile apps. Set it to enabled in the advanced system settings."),
    STALE_PAIRING("This device no longer accepts the saved pairing. Pair it again."),
    OTHER("Could not connect to the TV."),
}

/** An expected, user-visible failure. Its message is always safe to show: no addresses. */
internal class ConnectFailure(val code: ConnectCode, cause: Throwable? = null) : IOException(code.reason, cause)

private fun isUnreachable(error: Throwable): Boolean =
    error is SocketTimeoutException || error is ConnectException || error is NoRouteToHostException ||
        error is TimeoutCancellationException

/** Another device answered at the saved address, so the connection has to look for the right one. */
internal class WrongDeviceException(cause: Throwable? = null) : IOException("A different device answered", cause)

/**
 * Whether the device itself said it does not accept this phone's keys. A device that is starting up,
 * busy or limiting attempts fails the same handshake in other ways, and still has the pairing.
 */
internal fun isPairingRejected(error: Throwable): Boolean =
    error is FireTvAuthenticationException || error is HapCodeRequiredException ||
        error is HapException && error.error == HapError.AUTHENTICATION

/** What a finished connection attempt reports. VPN failures keep their own type and advice. */
internal fun connectFailure(error: Exception, stalePairing: Boolean): Exception = when {
    error is VpnConnectionFailure || error is ConnectFailure -> error
    stalePairing -> ConnectFailure(ConnectCode.STALE_PAIRING, error)
    error is RokuHttpException -> ConnectFailure(ConnectCode.OTHER, error)
    error is IOException || error is TimeoutCancellationException ||
        error is ProtocolException && error.message?.startsWith("timed out ") == true ->
        ConnectFailure(ConnectCode.UNREACHABLE, error)
    else -> ConnectFailure(ConnectCode.OTHER, error)
}

/** Pairing keeps its own errors, except plain network ones. */
internal fun unreachableFailure(error: Exception): Exception =
    if (isUnreachable(error)) ConnectFailure(ConnectCode.UNREACHABLE, error) else error

internal fun failureCode(error: Exception): String = when {
    error is ConnectFailure -> error.code.name
    error is GoogleTvLinkException -> "LINK_REFUSED"
    error is VpnConnectionFailure -> "VPN"
    error is CastUnsupportedException -> "NOT_AVAILABLE"
    error is TransferUnsupportedException -> "TRANSFER_UNSUPPORTED"
    error is UnknownTargetException -> "UNKNOWN_TARGET"
    error is TransferFailure -> error.code
    isUnreachable(error) -> ConnectCode.UNREACHABLE.name
    error is CancellationException -> "CANCELLED"
    else -> error.javaClass.simpleName
}

private val ADDRESS = Regex("""/?(\b\d{1,3}(\.\d{1,3}){3}\b|\[?\b[0-9a-fA-F]{0,4}(:[0-9a-fA-F]{0,4}){2,7}(%\w+)?\]?)(:\d+)?""")

/** Native network errors put addresses in their text; nothing sent to JS may. */
internal fun withoutAddresses(message: String?): String = message.orEmpty().replace(ADDRESS, "the TV")

/** A stray background failure is logged, never a crash report carrying an address. */
internal fun logUncaught(tag: String) = CoroutineExceptionHandler { _, error ->
    Log.e(tag, "Background task failed: ${error.javaClass.simpleName}")
}
