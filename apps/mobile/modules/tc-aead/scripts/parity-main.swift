import CryptoKit
setvbuf(stdout, nil, _IONBF, 0)
import Foundation
func hex(_ d: Data) -> String { d.map { String(format: "%02x", $0) }.joined() }
let key = Data((0..<32).map { UInt8($0) })
let iv = Data((0..<12).map { UInt8(100 + $0) })
let aad = Data("capsule-aad".utf8)
let msg = Data((0..<5000).map { UInt8(($0 * 7) & 0xff) })
let out = try seal(key: key, iv: iv, data: msg, aad: aad)
print("ct " + hex(out))
print("rt " + String((try open(key: key, iv: iv, data: out, aad: aad)) == msg))
var bad = Data(out); bad[3] = bad[3] ^ 1
do { _ = try open(key: key, iv: iv, data: bad, aad: aad); print("tamper ACCEPTED") } catch { print("tamper rejected") }
do { _ = try open(key: key, iv: iv, data: out, aad: nil); print("aad-mismatch ACCEPTED") } catch { print("aad-mismatch rejected") }
let noaad = try seal(key: key, iv: iv, data: msg, aad: nil)
print("ctNoAad " + hex(noaad))
print("sha " + hex(Data(SHA256.hash(data: msg))))
