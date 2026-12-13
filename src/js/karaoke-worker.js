// Processamento do Karaokê de alta precisão fora da interface (não congela a tela).
import { processWhole } from './karaoke-dsp.js';

self.onmessage = (e) => {
  const { left, right, sampleRate, params } = e.data;
  try {
    const res = processWhole(left, right, sampleRate, params, (p) => self.postMessage({ progress: p }));
    self.postMessage({ done: true, ...res }, [res.left.buffer, res.right.buffer, res.vocalsLeft.buffer, res.vocalsRight.buffer]);
  } catch (err) {
    self.postMessage({ error: String(err?.message || err) });
  }
};
