package com.privateremote.appletv.updates

import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

class SigningTrustTest {
    private val old = setOf("fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c")
    private val new = setOf(SigningTrust.ROTATED_CERTIFICATE)
    private val other = setOf("0".repeat(64))

    @Test fun `accepts the same signer before and after rotation`() {
        assertTrue(SigningTrust.accepts(old, old, old))
        assertTrue(SigningTrust.accepts(new, new, old + new))
        assertTrue(SigningTrust.accepts(old, old, emptySet()))
    }
    @Test fun `accepts rotation to the pinned certificate with the installed signer in its history`() {
        assertTrue(SigningTrust.accepts(old, new, old + new))
    }
    @Test fun `rejects the pinned certificate without the installed signer in its history`() {
        assertFalse(SigningTrust.accepts(old, new, new))
        assertFalse(SigningTrust.accepts(old, new, emptySet()))
        assertFalse(SigningTrust.accepts(other, new, old + new))
    }
    @Test fun `rejects rotation to any other certificate`() {
        assertFalse(SigningTrust.accepts(old, other, old + other))
        assertFalse(SigningTrust.accepts(old, new + other, old + new))
        assertFalse(SigningTrust.accepts(old + other, new, old + other + new))
    }
    @Test fun `rejects going back to the old key after rotation`() {
        assertFalse(SigningTrust.accepts(new, old, old))
        assertFalse(SigningTrust.accepts(new, old, old + new))
    }
    @Test fun `rejects missing signers`() {
        assertFalse(SigningTrust.accepts(emptySet(), emptySet(), emptySet()))
        assertFalse(SigningTrust.accepts(old, emptySet(), old))
        assertFalse(SigningTrust.accepts(emptySet(), new, new))
    }
}
