// Passes the microphone's sound to the page in frames of the size the voice detector reads
// (FRAME in shared/turnDetector.ts). Plain JavaScript: an audio worklet is loaded as it is.
const FRAME = 512

class Mic extends AudioWorkletProcessor {
  frame = new Float32Array(FRAME)
  filled = 0

  process([[channel]]) {
    if (!channel) return true
    for (let at = 0; at < channel.length;) {
      const part = channel.subarray(at, at + FRAME - this.filled)
      this.frame.set(part, this.filled)
      this.filled += part.length
      at += part.length
      if (this.filled < FRAME) continue
      this.port.postMessage(this.frame, [this.frame.buffer])
      this.frame = new Float32Array(FRAME)
      this.filled = 0
    }
    return true
  }
}

registerProcessor('verdandi-mic', Mic)
