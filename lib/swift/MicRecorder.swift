import AVFoundation
import CoreAudio
import Foundation

let args = CommandLine.arguments
guard args.count >= 2 else { exit(1) }
let url = URL(fileURLWithPath: args[1])

// WAV, 16 kHz, mono, 16-bit signed PCM
let settings: [String: Any] = [
  AVFormatIDKey: Int(kAudioFormatLinearPCM),
  AVSampleRateKey: 16000.0,
  AVNumberOfChannelsKey: 1,
  AVLinearPCMBitDepthKey: 16,
  AVLinearPCMIsFloatKey: false,
  AVLinearPCMIsBigEndianKey: false,
  AVLinearPCMIsNonInterleaved: false,
]

do {
  let recorder = try AVAudioRecorder(url: url, settings: settings)
  guard recorder.prepareToRecord(), recorder.record() else {
    print("could not start recording")
    exit(1)
  }

  // On Ctrl-C (SIGINT), stop cleanly so the WAV header is finalized,
  // then exit. Otherwise the file is left half-written.
  signal(SIGINT, SIG_IGN)
  let src = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
  src.setEventHandler {
    recorder.stop()
    exit(0)
  }
  src.resume()

  while true { RunLoop.main.run(until: Date(timeIntervalSinceNow: 1)) }
} catch {
  print(error)
  exit(1)
}
