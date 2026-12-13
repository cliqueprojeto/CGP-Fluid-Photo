// Gravador: copia as amostras da entrada (microfone, placa de som ou interface
// de áudio) sem compressão e envia em blocos para a página. Também mede o pico
// de cada canal para os medidores e a luz de saturação.
class GcpRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.recording = false;
    this.channels = 2;
    this.block = 8192;
    this.buf = [];
    this.fill = 0;
    this.peaks = [0, 0];
    this.meterEvery = Math.round(sampleRate / 30);
    this.meterCount = 0;
    this.port.onmessage = (e) => {
      const m = e.data || {};
      if (m.channels) this.channels = m.channels;
      if (m.cmd === 'start') { this.recording = true; this.reset(); }
      if (m.cmd === 'pause') { this.flush(); this.recording = false; }
      if (m.cmd === 'resume') { this.recording = true; }
      if (m.cmd === 'stop') { this.flush(); this.recording = false; this.port.postMessage({ type: 'stopped' }); }
    };
  }

  reset() {
    this.buf = Array.from({ length: this.channels }, () => new Float32Array(this.block));
    this.fill = 0;
  }

  flush() {
    if (!this.fill || !this.buf.length) return;
    const out = this.buf.map((b) => b.slice(0, this.fill));
    this.port.postMessage({ type: 'data', channels: out }, out.map((c) => c.buffer));
    this.reset();
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length) return true;
    const n = input[0].length;
    for (let c = 0; c < Math.min(2, input.length); c++) {
      const d = input[c];
      let p = this.peaks[c];
      for (let i = 0; i < n; i++) { const a = d[i] < 0 ? -d[i] : d[i]; if (a > p) p = a; }
      this.peaks[c] = p;
    }
    if (input.length === 1) this.peaks[1] = this.peaks[0];
    this.meterCount += n;
    if (this.meterCount >= this.meterEvery) {
      this.port.postMessage({ type: 'meter', peaks: this.peaks.slice() });
      this.peaks[0] = 0; this.peaks[1] = 0; this.meterCount = 0;
    }
    if (!this.recording) return true;
    if (!this.buf.length) this.reset();
    let off = 0;
    while (off < n) {
      const take = Math.min(n - off, this.block - this.fill);
      for (let c = 0; c < this.channels; c++) {
        const src = input[Math.min(c, input.length - 1)];
        this.buf[c].set(src.subarray(off, off + take), this.fill);
      }
      this.fill += take;
      off += take;
      if (this.fill >= this.block) this.flush();
    }
    return true;
  }
}
registerProcessor('gcp-recorder', GcpRecorder);
