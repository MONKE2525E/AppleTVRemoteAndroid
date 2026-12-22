package dev.atvremote.protocol.googletv

import org.bouncycastle.asn1.ASN1Integer
import org.bouncycastle.asn1.DERBitString
import org.bouncycastle.asn1.DERNull
import org.bouncycastle.asn1.DERSequence
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.asn1.x509.AlgorithmIdentifier
import org.bouncycastle.asn1.x509.SubjectPublicKeyInfo
import org.bouncycastle.asn1.x509.Time
import org.bouncycastle.asn1.x509.V3TBSCertificateGenerator
import java.io.ByteArrayInputStream
import java.net.Socket
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.Principal
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import java.util.Date
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509ExtendedKeyManager
import javax.net.ssl.X509TrustManager

/** This phone's key. A TV that has been paired with accepts connections from its certificate. */
class GoogleTvIdentity private constructor(private val key: PrivateKey, val certificate: X509Certificate) {

    fun serialize(): String = listOf(key.encoded, certificate.encoded).joinToString(":") { Base64.getEncoder().encodeToString(it) }

    /**
     * TVs sign their own certificates, so there is no authority to check them against. Pairing proves the TV's
     * certificate with the code on its screen. Later connections carry only button presses.
     */
    internal fun socket(): SSLSocket {
        val context = SSLContext.getInstance("TLS").apply { init(arrayOf(KeyManager()), arrayOf(AnyCertificate), SecureRandom()) }
        // What the TV's service speaks. TLS 1.3 would report a forgotten pairing only after the connection looks fine.
        return (context.socketFactory.createSocket() as SSLSocket).apply { enabledProtocols = arrayOf("TLSv1.2") }
    }

    /** Always offers the one certificate. The stock key manager holds it back when a TV names the issuers it wants. */
    private inner class KeyManager : X509ExtendedKeyManager() {
        override fun chooseClientAlias(keyType: Array<String>?, issuers: Array<Principal>?, socket: Socket?) = ALIAS
        override fun getClientAliases(keyType: String?, issuers: Array<Principal>?) = arrayOf(ALIAS)
        override fun getCertificateChain(alias: String?) = arrayOf(certificate)
        override fun getPrivateKey(alias: String?) = key
        override fun getServerAliases(keyType: String?, issuers: Array<Principal>?): Array<String>? = null
        override fun chooseServerAlias(keyType: String?, issuers: Array<Principal>?, socket: Socket?): String? = null
    }

    private object AnyCertificate : X509TrustManager {
        override fun checkClientTrusted(chain: Array<X509Certificate>?, authType: String?) = Unit
        override fun checkServerTrusted(chain: Array<X509Certificate>?, authType: String?) = Unit
        override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    }

    companion object {
        private const val ALIAS = "remote"
        private const val DAY_MS = 24L * 60 * 60 * 1000

        fun parse(saved: String): GoogleTvIdentity {
            val (key, certificate) = saved.split(":").map { Base64.getDecoder().decode(it) }
            return GoogleTvIdentity(KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(key)), certificateFrom(certificate))
        }

        fun create(now: Long = System.currentTimeMillis()): GoogleTvIdentity {
            val keys = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
            val algorithm = AlgorithmIdentifier(PKCSObjectIdentifiers.sha256WithRSAEncryption, DERNull.INSTANCE)
            val name = X500Name("CN=atvremote")
            val body = V3TBSCertificateGenerator().apply {
                setSerialNumber(ASN1Integer(now))
                setSignature(algorithm)
                setIssuer(name)
                setSubject(name)
                // A TV whose clock is behind must not see a certificate from the future.
                setStartDate(Time(Date(now - 365 * DAY_MS)))
                setEndDate(Time(Date(now + 30 * 365 * DAY_MS)))
                setSubjectPublicKeyInfo(SubjectPublicKeyInfo.getInstance(keys.public.encoded))
            }.generateTBSCertificate()
            val signature = Signature.getInstance("SHA256withRSA").run {
                initSign(keys.private)
                update(body.encoded)
                sign()
            }
            val certificate = DERSequence(arrayOf(body, algorithm, DERBitString(signature)))
            return GoogleTvIdentity(keys.private, certificateFrom(certificate.encoded))
        }

        private fun certificateFrom(encoded: ByteArray) =
            CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(encoded)) as X509Certificate
    }
}
