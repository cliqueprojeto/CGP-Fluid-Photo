// Mensagens de erro para quem usa o app: no idioma escolhido, em palavras
// simples, sem termos técnicos. Cada erro ganha um código curto (GFP-…) que
// aparece na mensagem; o texto técnico vai para o registro (errors.log) e para
// "Copiar detalhes", para o desenvolvedor achar a causa.
import { t } from './i18n.js';

// Ordem importa: a primeira regra que casar vale.
export const ERROR_RULES = [
  { code: 'AI-101', key: 'err_ai_no_image', re: /image input modality|modality is not enabled|does not support (images?|vision)|images? (is|are) not supported|vision is not supported|support image input|no endpoints found that support image|image_url.{0,40}not supported|unsupported.{0,20}image input|model does not accept images/i },
  { code: 'AI-102', key: 'err_ai_no_tools', re: /does not support tools?|tools? (use |calling )?(is |are )?not supported|function calling (is )?not (supported|enabled)|no endpoints found that support tool/i },
  { code: 'AI-201', key: 'err_ai_key', re: /api[ _-]?key not valid|invalid[ _-](api|x-api)[ _-]?key|incorrect api key|API_KEY_INVALID|invalid_api_key|unauthori[sz]ed|\b401\b|authentication (failed|error)/i },
  { code: 'FS-501', key: 'err_fs_perm', re: /EACCES|EPERM|EROFS|read-only file system|permission denied.{0,30}(open|write|mkdir|rename)/i },
  { code: 'FS-502', key: 'err_fs_missing', re: /ENOENT|no such file/i },
  { code: 'FS-503', key: 'err_fs_space', re: /ENOSPC|no space left/i },
  { code: 'AI-202', key: 'err_ai_forbidden', re: /PERMISSION_DENIED|permission denied|\b403\b|forbidden|billing|access denied|not available in your (country|region)|location is not supported/i },
  { code: 'AI-203', key: 'err_ai_quota', re: /quota|rate.?limit|too many requests|\b429\b|RESOURCE_EXHAUSTED|insufficient_quota|insufficient (credit|balance)|out of credits/i },
  { code: 'AI-204', key: 'err_ai_model', re: /model.{0,60}(not found|does not exist|is not supported|deprecated|decommissioned|unknown|no longer available)|no such model|NOT_FOUND|\b404\b/i },
  { code: 'AI-205', key: 'err_ai_blocked', re: /\bsafety\b|blocked|content policy|moderation|PROHIBITED_CONTENT|RECITATION|IMAGE_SAFETY/i },
  { code: 'AI-206', key: 'err_ai_empty', re: /no image (was )?returned|empty response|no candidates|did not return (an )?image|returned no image/i },
  { code: 'AI-301', key: 'err_ai_server', re: /\b50[0-4]\b|overloaded|UNAVAILABLE|\bINTERNAL\b|internal (server )?error|server error|bad gateway|service unavailable/i },
  { code: 'NET-401', key: 'err_timeout', re: /timed? ?out|timeout|ETIMEDOUT|DEADLINE_EXCEEDED/i },
  { code: 'NET-402', key: 'err_network', re: /failed to fetch|network ?error|ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|getaddrinfo|net::ERR|socket hang up|fetch failed/i },
  { code: 'IMG-601', key: 'err_img_decode', re: /cannot be decoded|could not decode|decode(Error| failed)|EncodingError|unsupported image|invalid image/i },
  { code: 'MEM-701', key: 'err_memory', re: /out of memory|allocation failed|array buffer allocation|Invalid array length|Maximum call stack/i },
];
// Texto de programa (não dá para mostrar a quem usa): vira uma frase genérica.
const TECH = /TypeError|ReferenceError|RangeError|SyntaxError|is not a function|Cannot read|Cannot set|undefined|\bnull\b|Unexpected token|\[object |\bat \w+ \(|JSON|\{"|^\s*\{|errno|ERR_[A-Z_]+|HTTP \d{3}/;

// Tira chaves e tokens que possam vir dentro de uma mensagem técnica.
export function scrub(s) {
  return String(s ?? '')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, 'AIza…')
    .replace(/\b(sk|rk|pk|xai|gsk|or)-[A-Za-z0-9_-]{12,}/g, '$1-…')
    .replace(/([?&](key|api_key|token|access_token)=)[^&\s"]+/gi, '$1…')
    .replace(/(authorization|x-api-key|x-goog-api-key)["']?\s*[:=]\s*["']?[^\s"',}]+/gi, '$1: …')
    .replace(/\/home\/[^/\s]+/g, '~');
}
function hash4(s) {
  let h = 2166136261;
  for (const ch of String(s).replace(/\d+/g, '#')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 0xffff).toString(16).toUpperCase().padStart(4, '0');
}
const rawOf = (err) => String(err?.message ?? err ?? '');
let appVersion = '';
export function setErrorInfo({ version = '' } = {}) { appVersion = version; }

// { code, text, raw }: text já no idioma do app e sem termos técnicos.
export function describeError(err, context = '') {
  const raw = scrub(rawOf(err));
  if (err?.code && /^GFP-/.test(err.code)) return { code: err.code, text: err.userText || raw, raw, context };
  for (const r of ERROR_RULES) if (r.re.test(raw)) return { code: `GFP-${r.code}`, text: t(r.key), raw, context };
  if (!raw.trim() || TECH.test(raw)) return { code: `GFP-APP-${hash4(raw || context)}`, text: t('err_generic'), raw, context };
  // Mensagem do próprio app (já traduzida): fica como está, com um código estável.
  return { code: `GFP-APP-${hash4(raw)}`, text: raw, raw, context };
}

// Texto curto para mostrar numa linha (ex.: conversa do assistente).
export function errorLine(err, context = '') {
  const e = describeError(err, context);
  return `${e.text} (${t('err_code')}: ${e.code})`;
}

// Bloco para "Copiar detalhes": versão, código, contexto e texto técnico.
export function errorDetails(e, err) {
  const lines = [
    `GCP-Fluid Photo ${appVersion}`.trim(),
    `${t('err_code')}: ${e.code}`,
    e.context ? `${t('err_where')}: ${e.context}` : '',
    `${t('err_message')}: ${e.raw}`,
    err?.stack ? scrub(String(err.stack).split('\n').slice(0, 8).join('\n')) : '',
    `${new Date().toISOString()} · ${navigator.platform || ''}`,
  ];
  return lines.filter(Boolean).join('\n');
}

// Registra o erro (sem chaves) no arquivo de erros do perfil.
export function logError(e, err) {
  try { window.prisma?.logError?.({ code: e.code, context: e.context, message: e.raw, stack: err?.stack ? scrub(String(err.stack).split('\n').slice(0, 12).join('\n')) : '' }); } catch { /* sem registro, segue */ }
}
