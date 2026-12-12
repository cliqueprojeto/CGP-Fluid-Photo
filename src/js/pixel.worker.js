// Contas pesadas de pixels fora da janela: a interface continua respondendo e o
// trabalho pode ser cancelado (o worker é encerrado).
import { guidedRefine, colorKey } from './removal.js';

const FNS = {
  guided: ({ img, mask, r, eps }) => guidedRefine(img, mask, r, eps),
  colorKey: ({ img, opts }) => colorKey(img, opts),
};

self.onmessage = (e) => {
  const { id, fn, args } = e.data;
  try {
    const result = FNS[fn](args);
    const transfer = result?.data?.buffer ? [result.data.buffer] : result?.buffer ? [result.buffer] : [];
    self.postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
