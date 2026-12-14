// Mini player destacado: janela própria, sempre visível, que pode ir para qualquer monitor.
// Só mostra o estado do player principal e envia comandos; o áudio continua na janela do app.
import { ICONS } from './icons.js';

const $ = (id) => document.getElementById(id);
const svg = (name) => `<svg viewBox="0 0 24 24">${ICONS[name] || ''}</svg>`;
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const send = (cmd, value) => window.prisma?.mini?.cmd({ cmd, value });

$('prev').innerHTML = svg('skipBack');
$('next').innerHTML = svg('skipForward');
$('play').innerHTML = svg('play');
$('expand').innerHTML = svg('maximize');
$('back').innerHTML = svg('x');
$('prev').onclick = () => send('prev');
$('next').onclick = () => send('next');
$('play').onclick = () => send('toggle');
$('expand').onclick = () => send('expand');
$('back').onclick = () => send('back');
const seek = $('seek');
let dragging = false;
seek.addEventListener('pointerdown', () => { dragging = true; });
seek.addEventListener('change', () => { dragging = false; send('seek', +seek.value / 1000); });

let lastCover = null;
window.prisma?.mini?.onState((st) => {
  if (!st || st.empty) { $('title').textContent = '—'; $('artist').textContent = ''; return; }
  $('title').textContent = st.title || '';
  $('artist').textContent = st.artist || '';
  document.title = st.title || 'GCP-Fluid Mídia';
  $('play').innerHTML = svg(st.paused ? 'play' : 'pause');
  if (st.labels) {
    $('play').title = st.paused ? st.labels.play : st.labels.pause;
    $('prev').title = st.labels.prev; $('next').title = st.labels.next;
    $('back').title = st.labels.back; $('expand').title = st.labels.expand;
  }
  if (st.cover !== lastCover) {
    lastCover = st.cover;
    $('cover').src = st.cover || '';
    $('cover').style.visibility = st.cover ? 'visible' : 'hidden';
    $('bg').style.backgroundImage = st.cover ? `url("${st.cover.replace(/"/g, '%22')}")` : '';
  }
  $('time').textContent = fmt(st.cur);
  $('dur').textContent = fmt(st.dur);
  if (!dragging && st.dur) seek.value = Math.round((st.cur / st.dur) * 1000);
});
send('ready');
