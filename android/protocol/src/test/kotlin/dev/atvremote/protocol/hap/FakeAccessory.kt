package dev.atvremote.protocol.hap

import dev.atvremote.protocol.crypto.ChaChaCipher
import dev.atvremote.protocol.crypto.Crypto
import dev.atvremote.protocol.crypto.Srp
import java.math.BigInteger

/** The Apple TV's half of pairing: it shows [pin], and remembers the phones that entered it. */
class FakeAccessory(
    val id: String = "AA:BB:CC:DD:EE:FF",
    private val pin: String = "1234",
    private val seed: ByteArray = Crypto.randomBytes(32),
) {
    val publicKey: ByteArray = Crypto.ed25519PublicKey(seed)

    /** Phones it is paired with. Clearing this is what removing a remote on the TV does. */
    val phones = HashMap<String, ByteArray>()

    /** Answers the next step of any handshake with this instead, the way a busy TV does. */
    var refuseWith: HapError? = null

    fun session() = Session()

    private fun failure(step: Int, error: HapError) =
        mapOf(TlvValue.SEQ_NO to byteArrayOf(step.toByte()), TlvValue.ERROR to byteArrayOf(error.code.toByte()))

    /** One connection to it. */
    inner class Session {
        private lateinit var srpKey: ByteArray
        private lateinit var salt: ByteArray
        private lateinit var b: BigInteger
        private lateinit var serverPublic: BigInteger
        private lateinit var ourKey: ByteArray
        private lateinit var theirKey: ByteArray

        /** Set once the phone has proved who it is. */
        var shared: ByteArray? = null
            private set

        fun setup(request: Map<Int, ByteArray>): Map<Int, ByteArray> {
            val step = request.getValue(TlvValue.SEQ_NO)[0].toInt()
            refuseWith?.let { return failure(step + 1, it) }
            return when (step) {
                1 -> {
                    salt = Crypto.randomBytes(16)
                    b = BigInteger(1, Crypto.randomBytes(32))
                    serverPublic = K.multiply(verifier()).add(G.modPow(b, N)).mod(N)
                    mapOf(TlvValue.SEQ_NO to byteArrayOf(2), TlvValue.SALT to salt, TlvValue.PUBLIC_KEY to Srp.minimalBytes(serverPublic))
                }
                3 -> {
                    val a = BigInteger(1, request.getValue(TlvValue.PUBLIC_KEY))
                    val u = BigInteger(1, Crypto.sha512(pad(a), pad(serverPublic)))
                    srpKey = Crypto.sha512(Srp.minimalBytes(a.multiply(verifier().modPow(u, N)).modPow(b, N)))
                    val hashes = BigInteger(1, Crypto.sha512(Srp.minimalBytes(N))).xor(BigInteger(1, Crypto.sha512(Srp.minimalBytes(G))))
                    val expected = Crypto.sha512(Srp.minimalBytes(hashes), Crypto.sha512(USER.toByteArray()), salt,
                        Srp.minimalBytes(a), Srp.minimalBytes(serverPublic), srpKey)
                    val proof = request.getValue(TlvValue.PROOF)
                    if (!expected.contentEquals(proof)) return failure(4, HapError.AUTHENTICATION)
                    mapOf(TlvValue.SEQ_NO to byteArrayOf(4), TlvValue.PROOF to Crypto.sha512(Srp.minimalBytes(a), proof, srpKey))
                }
                else -> {
                    val cipher = Crypto.hkdf("Pair-Setup-Encrypt-Salt", "Pair-Setup-Encrypt-Info", srpKey)
                    val phone = Tlv8.read(ChaChaCipher.pairing(cipher).decrypt(request.getValue(TlvValue.ENCRYPTED_DATA), nonce = "PS-Msg05".toByteArray()))
                    phones[String(phone.getValue(TlvValue.IDENTIFIER))] = phone.getValue(TlvValue.PUBLIC_KEY)
                    val x = Crypto.hkdf("Pair-Setup-Accessory-Sign-Salt", "Pair-Setup-Accessory-Sign-Info", srpKey)
                    val inner = Tlv8.write(mapOf(TlvValue.IDENTIFIER to id.toByteArray(), TlvValue.PUBLIC_KEY to publicKey,
                        TlvValue.SIGNATURE to Crypto.ed25519Sign(seed, x + id.toByteArray() + publicKey)))
                    mapOf(TlvValue.SEQ_NO to byteArrayOf(6),
                        TlvValue.ENCRYPTED_DATA to ChaChaCipher.pairing(cipher).encrypt(inner, nonce = "PS-Msg06".toByteArray()))
                }
            }
        }

        fun verify(request: Map<Int, ByteArray>): Map<Int, ByteArray> {
            val step = request.getValue(TlvValue.SEQ_NO)[0].toInt()
            refuseWith?.let { return failure(step + 1, it) }
            if (step == 1) {
                val secret = Crypto.randomBytes(32)
                ourKey = Crypto.x25519PublicKey(secret)
                theirKey = request.getValue(TlvValue.PUBLIC_KEY)
                srpKey = Crypto.x25519SharedSecret(secret, theirKey)
                val inner = Tlv8.write(mapOf(TlvValue.IDENTIFIER to id.toByteArray(),
                    TlvValue.SIGNATURE to Crypto.ed25519Sign(seed, ourKey + id.toByteArray() + theirKey)))
                return mapOf(TlvValue.SEQ_NO to byteArrayOf(2), TlvValue.PUBLIC_KEY to ourKey,
                    TlvValue.ENCRYPTED_DATA to ChaChaCipher.pairing(verifyKey()).encrypt(inner, nonce = "PV-Msg02".toByteArray()))
            }
            val phone = Tlv8.read(ChaChaCipher.pairing(verifyKey()).decrypt(request.getValue(TlvValue.ENCRYPTED_DATA), nonce = "PV-Msg03".toByteArray()))
            val name = phone.getValue(TlvValue.IDENTIFIER)
            val known = phones[String(name)] ?: return failure(4, HapError.AUTHENTICATION)
            if (!Crypto.ed25519Verify(known, theirKey + name + ourKey, phone.getValue(TlvValue.SIGNATURE))) return failure(4, HapError.AUTHENTICATION)
            shared = srpKey
            return mapOf(TlvValue.SEQ_NO to byteArrayOf(4))
        }

        private fun verifyKey() = Crypto.hkdf("Pair-Verify-Encrypt-Salt", "Pair-Verify-Encrypt-Info", srpKey)

        private fun verifier() = G.modPow(BigInteger(1, Crypto.sha512(salt, Crypto.sha512("$USER:$pin".toByteArray()))), N)
    }

    private companion object {
        const val USER = "Pair-Setup"
        val N = BigInteger(Srp.PRIME_3072_HEX, 16)
        val G: BigInteger = BigInteger.valueOf(5)
        val K = BigInteger(1, Crypto.sha512(Srp.minimalBytes(N), pad(G)))
        fun pad(value: BigInteger) = Srp.minimalBytes(value).let { ByteArray(384 - it.size) + it }
    }
}
