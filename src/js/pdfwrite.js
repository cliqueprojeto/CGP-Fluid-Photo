// PDF simples feito no próprio app (uma imagem JPEG por página), para onde não há
// "imprimir para PDF" sem diálogo (Android). As páginas entram uma de cada vez,
// já comprimidas, para muitas páginas não estourarem a memória.
import { canvasBytes } from './export.js';

const enc = new TextEncoder();

export function pdfBuilder(quality = 0.92) {
  const chunks = [];
  const offsets = [];
  let size = 0;
  let pages = 0;
  const push = (data) => { const b = typeof data === 'string' ? enc.encode(data) : data; chunks.push(b); size += b.length; };
  const obj = (n, parts) => { offsets[n] = size; push(`${n} 0 obj\n`); for (const part of [].concat(parts)) push(part); push('\nendobj\n'); };
  push('%PDF-1.4\n%âãÏÓ\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  return {
    // wmm × hmm: tamanho da página em milímetros (padrão: a imagem a 300 dpi).
    async addPage(canvas, wmm, hmm) {
      const W = ((wmm || (canvas.width / 300) * 25.4) / 25.4) * 72;
      const H = ((hmm || (canvas.height / 300) * 25.4) / 25.4) * 72;
      const jpg = await canvasBytes(canvas, 'image/jpeg', quality);
      const p = 3 + pages * 3;
      obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(2)} ${H.toFixed(2)}] /Resources << /XObject << /Im0 ${p + 1} 0 R >> >> /Contents ${p + 2} 0 R >>`);
      obj(p + 1, [`<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, jpg, '\nendstream']);
      const content = `q ${W.toFixed(2)} 0 0 ${H.toFixed(2)} 0 0 cm /Im0 Do Q`;
      obj(p + 2, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      pages++;
    },
    finish() {
      const kids = Array.from({ length: pages }, (_, i) => `${3 + i * 3} 0 R`).join(' ');
      obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
      const total = 3 + pages * 3;
      const xref = size;
      push(`xref\n0 ${total}\n0000000000 65535 f \n`);
      for (let i = 1; i < total; i++) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
      push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
      const out = new Uint8Array(size);
      let o = 0;
      for (const c of chunks) { out.set(c, o); o += c.length; }
      return out;
    },
  };
}

export async function pdfFromCanvases(list, quality) {
  const pdf = pdfBuilder(quality);
  for (const { canvas, wmm, hmm } of list) await pdf.addPage(canvas, wmm, hmm);
  return pdf.finish();
}
