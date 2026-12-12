// Processo auxiliar da IA local: roda o ONNX Runtime nativo fora do processo
// principal do Electron (lá dentro o binário derruba o app). Iniciado pelo
// main.js com ELECTRON_RUN_AS_NODE=1 e conversa por mensagens.
const os = require('node:os');
const path = require('node:path');
const ort = require(path.join(__dirname, 'node_modules', 'onnxruntime-node'));

const sessions = new Map();

async function session(file) {
  if (!sessions.has(file)) {
    sessions.set(file, ort.InferenceSession.create(file, {
      executionProviders: ['cpu'],
      graphOptimizationLevel: 'all',
      // Metade dos núcleos (o processo principal diz quantos): o resto do sistema segue fluido.
      intraOpNumThreads: Number(process.env.FLUID_THREADS) || Math.max(2, Math.floor(os.cpus().length / 2)),
      interOpNumThreads: 1,
    }));
  }
  try { return await sessions.get(file); } catch (err) { sessions.delete(file); throw err; }
}

process.on('message', async (msg) => {
  if (msg.type === 'release') {
    for (const s of sessions.values()) (await s.catch(() => null))?.release?.();
    sessions.clear();
    process.send({ id: msg.id, ok: true });
    return;
  }
  if (msg.type !== 'run') return;
  try {
    const s = await session(msg.file);
    const names = s.inputNames;
    const inputs = {};
    // Os nomes de entrada variam entre exportações do mesmo modelo: a máscara vai
    // para a entrada que tem "mask" no nome e a imagem para a outra.
    for (const [name, f] of Object.entries(msg.feeds)) {
      const target = names.includes(name) ? name : names.find((n) => /mask/i.test(n) === /mask/i.test(name)) || name;
      inputs[target] = new ort.Tensor(f.type || 'float32', f.data, f.dims);
    }
    const out = await s.run(inputs);
    const outputs = {};
    for (const [name, tns] of Object.entries(out)) outputs[name] = { data: new Float32Array(tns.data), dims: tns.dims };
    process.send({ id: msg.id, ok: true, outputs });
  } catch (err) {
    process.send({ id: msg.id, ok: false, error: err.message });
  }
});
// Se o app fechar (ou for encerrado à força), este processo sai junto: nunca fica
// sozinho consumindo a CPU.
process.on('disconnect', () => process.exit(0));
process.send({ type: 'ready' });
