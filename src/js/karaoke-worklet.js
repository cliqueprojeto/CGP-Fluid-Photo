// Processador de áudio em tempo real do Karaokê de precisão e da mudança de tom.
import { KaraokeDSP } from './karaoke-dsp.js';

class GcpKaraokeProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.dsp = new KaraokeDSP({ sampleRate, N: 2048 });
    this.port.onmessage = (e) => { if (e.data?.params) this.dsp.setParams(e.data.params); };
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    if (!out || !out.length) return true;
    const oL = out[0], oR = out[1] || out[0];
    if (!inp || !inp.length || !inp[0]) { oL.fill(0); if (oR !== oL) oR.fill(0); return true; }
    const iL = inp[0], iR = inp[1] || inp[0];
    if (inp.length < 2 && this.dsp.params.karaoke) this.dsp.setParams({ karaoke: false });
    if (oR === oL) {
      const tmp = new Float32Array(oL.length);
      this.dsp.process(iL, iR, oL, tmp);
    } else this.dsp.process(iL, iR, oL, oR);
    return true;
  }
}
registerProcessor('gcp-karaoke', GcpKaraokeProcessor);
