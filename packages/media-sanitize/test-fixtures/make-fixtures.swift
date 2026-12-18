// Regenerate: xcrun swift make-fixtures.swift <this folder>. photo.webp: cwebp -lossless -metadata all photo.png -o photo.webp
// Writes small media files carrying made-up location and device details, using Apple's own encoders.
import AVFoundation
import ImageIO
import UniformTypeIdentifiers

let out = URL(fileURLWithPath: CommandLine.arguments[1])
let w = 64, h = 48
func picture(_ shift: Int) -> CGImage {
  var px = [UInt8](repeating: 255, count: w * h * 4)
  for y in 0..<h { for x in 0..<w { let i = (y * w + x) * 4; px[i] = UInt8((x * 4 + shift) % 256); px[i+1] = UInt8(y * 5); px[i+2] = UInt8((x + y) * 2) } }
  let space = CGColorSpace(name: CGColorSpace.displayP3)!
  return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: space,
    bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: CGDataProvider(data: Data(px) as CFData)!,
    decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
}
let meta: [CFString: Any] = [
  kCGImagePropertyOrientation: 6,
  kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 51.5007, kCGImagePropertyGPSLatitudeRef: "N", kCGImagePropertyGPSLongitude: 0.1246, kCGImagePropertyGPSLongitudeRef: "W"],
  kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFMake: "FAKEMAKE", kCGImagePropertyTIFFModel: "FAKEMODEL", kCGImagePropertyTIFFSoftware: "FAKESOFT", kCGImagePropertyTIFFArtist: "FAKEOWNER", kCGImagePropertyTIFFOrientation: 6],
  kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2020:01:02 03:04:05", kCGImagePropertyExifBodySerialNumber: "FAKESERIAL", kCGImagePropertyExifLensModel: "FAKELENS"],
  kCGImagePropertyMakerAppleDictionary: ["33": 1.25, "48": 0.5, "17": "FAKE-CONTENT-ID"],
  kCGImagePropertyIPTCDictionary: [kCGImagePropertyIPTCCity: "FAKECITY", kCGImagePropertyIPTCByline: ["FAKEOWNER"]],
]
for (name, type, frames) in [("photo.jpg", UTType.jpeg, 1), ("photo.heic", UTType.heic, 1), ("photo.png", UTType.png, 1), ("photo.gif", UTType.gif, 2), ("photo.tiff", UTType.tiff, 1)] {
  let dest = CGImageDestinationCreateWithURL(out.appendingPathComponent(name) as CFURL, type.identifier as CFString, frames, nil)!
  for f in 0..<frames { CGImageDestinationAddImage(dest, picture(f * 90), meta as CFDictionary) }
  precondition(CGImageDestinationFinalize(dest), name)
}

func item(_ id: AVMetadataIdentifier, _ value: String) -> AVMetadataItem {
  let m = AVMutableMetadataItem(); m.identifier = id; m.value = value as NSString; m.dataType = kCMMetadataBaseDataType_UTF8 as String; return m
}
func video(_ name: String, _ type: AVFileType, _ metadata: [AVMetadataItem], timed: Bool) async {
  let url = out.appendingPathComponent(name)
  try? FileManager.default.removeItem(at: url)
  let writer = try! AVAssetWriter(outputURL: url, fileType: type)
  writer.metadata = metadata
  let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h])
  input.transform = CGAffineTransform(rotationAngle: .pi / 2)
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
  writer.add(input)
  var location: AVAssetWriterInputMetadataAdaptor?
  if timed {
    var format: CMFormatDescription?
    let spec: [String: Any] = [kCMMetadataFormatDescriptionMetadataSpecificationKey_Identifier as String: "mdta/com.apple.quicktime.location.ISO6709",
      kCMMetadataFormatDescriptionMetadataSpecificationKey_DataType as String: kCMMetadataDataType_QuickTimeMetadataLocation_ISO6709 as String]
    CMMetadataFormatDescriptionCreateWithMetadataSpecifications(allocator: nil, metadataType: kCMMetadataFormatType_Boxed, metadataSpecifications: [spec] as CFArray, formatDescriptionOut: &format)
    let meta = AVAssetWriterInput(mediaType: .metadata, outputSettings: nil, sourceFormatHint: format)
    location = AVAssetWriterInputMetadataAdaptor(assetWriterInput: meta)
    writer.add(meta)
  }
  precondition(writer.startWriting()); writer.startSession(atSourceTime: .zero)
  for i in 0..<5 {
    while !input.isReadyForMoreMediaData { usleep(1000) }
    var buffer: CVPixelBuffer?
    CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_32BGRA, nil, &buffer)
    CVPixelBufferLockBaseAddress(buffer!, [])
    memset(CVPixelBufferGetBaseAddress(buffer!), Int32(i * 50), CVPixelBufferGetDataSize(buffer!))
    CVPixelBufferUnlockBaseAddress(buffer!, [])
    precondition(adaptor.append(buffer!, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: 10)))
    if let location {
      let m = AVMutableMetadataItem(); m.identifier = .quickTimeMetadataLocationISO6709
      m.value = "+51.5007-000.1246/" as NSString; m.dataType = kCMMetadataDataType_QuickTimeMetadataLocation_ISO6709 as String
      precondition(location.append(AVTimedMetadataGroup(items: [m], timeRange: CMTimeRange(start: CMTime(value: CMTimeValue(i), timescale: 10), duration: CMTime(value: 1, timescale: 10)))))
    }
  }
  input.markAsFinished(); location?.assetWriterInput.markAsFinished()
  await writer.finishWriting()
  precondition(writer.status == .completed, "\(name): \(String(describing: writer.error))")
}
await video("video.mov", .mov, [item(.quickTimeMetadataLocationISO6709, "+51.5007-000.1246/"), item(.quickTimeMetadataMake, "FAKEMAKE"), item(.quickTimeMetadataModel, "FAKEMODEL"), item(.quickTimeMetadataSoftware, "FAKESOFT"), item(.quickTimeMetadataCreationDate, "2020-01-02T03:04:05+0000")], timed: true)
await video("video.mp4", .mp4, [item(.commonIdentifierLocation, "+51.5007-000.1246/"), item(.commonIdentifierMake, "FAKEMAKE"), item(.commonIdentifierModel, "FAKEMODEL")], timed: false)
