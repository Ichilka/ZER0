// Hands the microphone's sound to the page, a little at a time.
registerProcessor('zer0-recorder', class extends AudioWorkletProcessor {
  constructor() { super(); this.parts = []; this.n = 0 }
  process(inputs) {
    const channel = inputs[0][0]
    if (channel) {
      this.parts.push(channel.slice()); this.n += channel.length
      if (this.n >= sampleRate / 10) {
        const all = new Float32Array(this.n)
        let at = 0
        for (const p of this.parts) { all.set(p, at); at += p.length }
        this.port.postMessage(all, [all.buffer]); this.parts = []; this.n = 0
      }
    }
    return true
  }
})
