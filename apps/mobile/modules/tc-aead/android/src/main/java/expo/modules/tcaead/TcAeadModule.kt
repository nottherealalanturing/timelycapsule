package expo.modules.tcaead

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * AES-256-GCM and SHA-256 from Android's own provider, so large attachments are not processed in JavaScript.
 * Keys, IVs and additional data are chosen by the caller; nothing is stored or logged here.
 */
class TcAeadModule : Module() {
  private fun run(mode: Int, key: ByteArray, iv: ByteArray, data: ByteArray, aad: ByteArray?): ByteArray {
    require(key.size == 32) { "A 256-bit key is required" }
    require(iv.size == 12) { "A 96-bit IV is required" }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
    if (aad != null) cipher.updateAAD(aad)
    return cipher.doFinal(data)
  }

  override fun definition() = ModuleDefinition {
    Name("TcAead")

    AsyncFunction("encrypt") { key: ByteArray, iv: ByteArray, data: ByteArray, aad: ByteArray? ->
      run(Cipher.ENCRYPT_MODE, key, iv, data, aad)
    }

    AsyncFunction("decrypt") { key: ByteArray, iv: ByteArray, data: ByteArray, aad: ByteArray? ->
      run(Cipher.DECRYPT_MODE, key, iv, data, aad)
    }

    Function("sha256") { data: ByteArray ->
      MessageDigest.getInstance("SHA-256").digest(data)
    }
  }
}
