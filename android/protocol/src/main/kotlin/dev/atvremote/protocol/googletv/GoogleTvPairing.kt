package dev.atvremote.protocol.googletv

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import java.math.BigInteger
import java.net.InetSocketAddress
import java.security.MessageDigest
import java.security.cert.X509Certificate
import java.security.interfaces.RSAPublicKey
import javax.net.ssl.SSLSocket

/** The code did not match the one the TV made for this phone. */
class GoogleTvCodeException : IOException("That code isn't right. Check the TV and try again.")

/** What proves the code was read off this TV: both certificates, then the code without its check byte. */
internal fun pairingSecret(client: RSAPublicKey, server: RSAPublicKey, code: String): ByteArray {
    if (!code.matches(Regex("[0-9A-Fa-f]{6}"))) throw GoogleTvCodeException()
    fun unsigned(value: BigInteger) = value.toByteArray().let { if (it.size > 1 && it[0] == 0.toByte()) it.copyOfRange(1, it.size) else it }
    val bytes = code.chunked(2).map { it.toInt(16).toByte() }
    val secret = MessageDigest.getInstance("SHA-256").run {
        listOf(client, server).forEach { update(unsigned(it.modulus)); update(unsigned(it.publicExponent)) }
        update(bytes[1])
        update(bytes[2])
        digest()
    }
    if (secret[0] != bytes[0]) throw GoogleTvCodeException()
    return secret
}

/** Pairs once: [start] puts a six-character code on the TV, [finish] sends it back. */
class GoogleTvPairing(private val identity: GoogleTvIdentity, private val address: String, private val port: Int = 6467) {
    private var socket: SSLSocket? = null

    suspend fun start(clientName: String) = withContext(Dispatchers.IO) {
        close()
        val opened = identity.socket()
        socket = opened
        try {
            opened.connect(InetSocketAddress(address, port), TIMEOUT_MS)
            opened.soTimeout = TIMEOUT_MS
            opened.startHandshake()
            opened.exchange(PAIRING_REQUEST, PAIRING_REQUEST_ACK) { string(1, "atvremote").string(2, clientName) }
            opened.exchange(OPTIONS, OPTIONS) {
                message(1) { varint(1, HEXADECIMAL).varint(2, CODE_LENGTH) }
                varint(3, ROLE_INPUT)
            }
            opened.exchange(CONFIGURATION, CONFIGURATION_ACK) {
                message(1) { varint(1, HEXADECIMAL).varint(2, CODE_LENGTH) }
                varint(2, ROLE_INPUT)
            }
        } catch (e: Exception) {
            close()
            throw e
        }
    }

    suspend fun finish(code: String) = withContext(Dispatchers.IO) {
        val opened = socket ?: throw IOException("Pairing was not started")
        val server = opened.session.peerCertificates.first() as X509Certificate
        val secret = pairingSecret(identity.certificate.publicKey as RSAPublicKey, server.publicKey as RSAPublicKey, code)
        opened.exchange(SECRET, SECRET_ACK) { bytes(1, secret) }
        close()
    }

    fun close() {
        runCatching { socket?.close() }
        socket = null
    }

    private fun SSLSocket.exchange(field: Int, reply: Int, block: ProtoWriter.() -> Unit) {
        val message = ProtoWriter().varint(PROTOCOL_VERSION, 2).varint(STATUS, STATUS_OK).message(field, block)
        outputStream.write(framed(message.toByteArray()))
        outputStream.flush()
        val answer = ProtoMessage(inputStream.readFramed())
        if (answer.int(STATUS) == STATUS_BAD_SECRET) throw GoogleTvCodeException()
        if (answer.int(STATUS) != STATUS_OK || !answer.has(reply)) throw IOException("The TV refused to pair. Try again.")
    }

    private companion object {
        const val TIMEOUT_MS = 10_000
        const val PROTOCOL_VERSION = 1
        const val STATUS = 2
        const val PAIRING_REQUEST = 10
        const val PAIRING_REQUEST_ACK = 11
        const val OPTIONS = 20
        const val CONFIGURATION = 30
        const val CONFIGURATION_ACK = 31
        const val SECRET = 40
        const val SECRET_ACK = 41
        const val STATUS_OK = 200
        const val STATUS_BAD_SECRET = 402
        const val HEXADECIMAL = 3
        const val CODE_LENGTH = 6
        const val ROLE_INPUT = 1
    }
}
