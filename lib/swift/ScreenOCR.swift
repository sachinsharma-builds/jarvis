import AppKit
import Foundation
import Vision

// Usage: jarvis-ocr <image.png>
// Prints every recognized text line as "x,y <text>" (x,y = top-left of the
// text box, normalized 0..1 with the origin at the top-left of the screen).

let args = CommandLine.arguments
guard args.count >= 2 else {
  FileHandle.standardError.write("usage: jarvis-ocr <image>\n".data(using: .utf8)!)
  exit(1)
}

guard let img = NSImage(contentsOfFile: args[1]),
      let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
  FileHandle.standardError.write("could not read image\n".data(using: .utf8)!)
  exit(1)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true

let handler = VNImageRequestHandler(cgImage: cg, options: [:])
do {
  try handler.perform([request])
} catch {
  FileHandle.standardError.write("OCR failed: \(error)\n".data(using: .utf8)!)
  exit(1)
}

for obs in request.results ?? [] {
  guard let candidate = obs.topCandidates(1).first else { continue }
  // Vision's origin is bottom-left; flip y so it matches the screen.
  let x = obs.boundingBox.origin.x
  let y = 1.0 - obs.boundingBox.origin.y - obs.boundingBox.height
  print(String(format: "%.2f,%.2f %@", x, y, candidate.string))
}
