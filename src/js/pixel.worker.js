// Contas pesadas de pixels fora da janela: a interface continua respondendo e o
// trabalho pode ser cancelado (o worker é encerrado).
import { guidedRefine, colorKey, colorBandRefine, protectSubject } from './removal.js';
import { contentAwareFill } from './contentaware.js';

const FNS = {
  guided: ({ img, mask, r, eps }) => guidedRefine(img, mask, r, eps),
  // Duas passadas: a segunda parte da borda já corrigida e alcança erros maiores.
  cloudRefine: ({ img, mask, band, r, eps }) => protectSubject(guidedRefine(img, colorBandRefine(img, colorBandRefine(img, mask, band), band), r, eps), mask, img.width, img.height, band),
  colorKey: ({ img, opts }) => colorKey(img, opts),
  contentAware: ({ img, mask, opts }) => contentAwareFill(img, mask, opts),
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
