import CryptoKit
import ExpoModulesCore
import Foundation

/// AES-256-GCM and SHA-256 from CryptoKit, so large attachments are not processed in JavaScript. The output is the
/// ciphertext with the 16-byte tag appended, the same layout the Android module and the portable code produce.
/// Keys, IVs and additional data are chosen by the caller; nothing is stored or logged here.
private enum TcAeadError: Error, CustomStringConvertible {
  case badKey, badIv, tooShort, failed

  var description: String {
    switch self {
    case .badKey: return "A 256-bit key is required"
    case .badIv: return "A 96-bit IV is required"
    case .tooShort: return "The data is shorter than the authentication tag"
    case .failed: return "Authentication failed"
    }
  }
}

private let tagBytes = 16

private func seal(key: Data, iv: Data, data: Data, aad: Data?) throws -> Data {
  guard key.count == 32 else { throw TcAeadError.badKey }
  guard iv.count == 12 else { throw TcAeadError.badIv }
  let nonce = try AES.GCM.Nonce(data: iv)
  let box = try AES.GCM.seal(data, using: SymmetricKey(data: key), nonce: nonce, authenticating: aad ?? Data())
  return box.ciphertext + box.tag
}

private func open(key: Data, iv: Data, data: Data, aad: Data?) throws -> Data {
  guard key.count == 32 else { throw TcAeadError.badKey }
  guard iv.count == 12 else { throw TcAeadError.badIv }
  guard data.count >= tagBytes else { throw TcAeadError.tooShort }
  let nonce = try AES.GCM.Nonce(data: iv)
  let split = data.count - tagBytes
  let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: Data(data.prefix(split)), tag: Data(data.suffix(tagBytes)))
  do {
    return try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: aad ?? Data())
  } catch {
    throw TcAeadError.failed
  }
}

public class TcAeadModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TcAead")

    AsyncFunction("encrypt") { (key: Data, iv: Data, data: Data, aad: Data?) -> Data in
      try seal(key: key, iv: iv, data: data, aad: aad)
    }

    AsyncFunction("decrypt") { (key: Data, iv: Data, data: Data, aad: Data?) -> Data in
      try open(key: key, iv: iv, data: data, aad: aad)
    }

    Function("sha256") { (data: Data) -> Data in
      Data(SHA256.hash(data: data))
    }
  }
}
