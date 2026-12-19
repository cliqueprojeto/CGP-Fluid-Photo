// O executor substitui o caminho do vídeo de teste para cada plataforma.
(async () => {
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const until = async (fn, msg) => {
    // O relógio do emulador pode saltar durante a primeira inicialização.
    for (let attempt = 0; attempt < 240; attempt++) {
      if (fn()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    check(fn(), msg);
  };
  await until(() => window.__prisma && document.querySelectorAll('button').length >= 5, 'A galeria não carregou');
  check(document.body.textContent.includes('GCP-Fluid'), 'Identificação da galeria ausente');
  const { openMovie, newCollage, openPanel, setTool } = window.__prisma;
  const { addSticker } = await import('./js/panels.js');
  const { stickerImage } = await import('./js/objects.js');
  const { makeOverlay } = await import('./js/movie-fx.js');
  const pixel = (cv, x, y) => cv.getContext('2d').getImageData(x, y, 1, 1).data;
  const d = await newCollage([], { n: 1 });
  openPanel('draw');
  setTool('pen');
  d.objects.push({ type: 'pen', points: [[20, 60], [160, 60]], color: '#0000ff', width: 15 });
  openPanel('stickers');
  const src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="lime"/></svg>');
  stickerImage(src);
  let refreshed = false;
  stickerImage(src, () => { refreshed = true; });
  addSticker(src, 1, [400, 400]);
  await until(() => refreshed, 'A figurinha em cache não atualizou');
  const img = d.render();
  const pen = pixel(img, 80, 60), sticker = pixel(img, 400, 400);
  check(pen[2] > 220 && pen[0] < 40, 'Traço azul ausente');
  check(sticker[1] > 220 && sticker[0] < 40, 'Figurinha verde ausente');

  const s = await openMovie([{ path: '__VIDEO__', name: 'red.mp4' }]);
  const cv = s.canvas;
  const sample = x => pixel(cv, cv.width * x, cv.height / 2);
  const diagnostics = () => {
    const v = [...s.vids.values()][0];
    return JSON.stringify({ time: s.t, playing: s.playing, error: v?.error?.message, ready: v?.readyState,
      videoTime: v?.currentTime, width: v?.videoWidth, protocol: v?.src.split(':')[0], pixel: sample(0.25).join(), center: sample(0.5).join() });
  };
  const fail = e => { throw new Error(e.message + ' ' + diagnostics()); };
  await until(() => sample(0.25)[0] > 200 && sample(0.25)[1] < 60, 'Prévia H.264 sem quadro vermelho').catch(fail);
  check(s.p.clips[0].sw === 320, 'Metadados do vídeo ausentes');
  s.root.querySelectorAll('.mv-lib-tab')[2].click();
  s.root.querySelector('.mv-iconst').click();
  const icon = s.p.overlays.find(o => o.kind === 'icon');
  check(icon && s.root.querySelector('.mv-el-cv'), 'Painel de elementos ou ícone ausente');
  icon.x = 0.78;
  s.p.overlays.push(makeOverlay('shape', { fill: true, color: '#00ff00', animIn: 'none' }));
  if (window.GCPAndroid) {
    // Toque real do emulador no controle do editor, sem depender das barras do sistema.
    const button = s.ui.playBtn;
    document.body.append(button);
    Object.assign(button.style, { position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
      width: '120px', height: '120px', zIndex: '2147483647' });
    document.addEventListener('pointerdown', e => console.warn('FLUID_DOWN ' + e.target.closest('button')?.className), { capture: true, once: true });
    button.addEventListener('click', () => console.warn('FLUID_CLICK'), { once: true });
    console.warn('FLUID_PLAY');
  } else s.ui.playBtn.click();
  await until(() => s.t > 0.1 && [...s.vids.values()][0]?.currentTime > 0.05 && sample(0.5)[1] > 210 && sample(0.5)[0] < 60, 'Reprodução ou elemento verde ausente').catch(fail);
  if (s.playing) s.ui.playBtn.click();
  check(sample(0.25)[0] > 200 && sample(0.25)[1] < 60, 'Vídeo preto durante a reprodução ' + diagnostics());
})();
