// Prepara uma gravação (áudio OU vídeo) no navegador antes de enviar: lê só a trilha de áudio,
// converte para mono e reamostra para WAV 16 kHz (até ~24 min) ou 8 kHz (ligações mais longas).
// Assim um vídeo de 100 MB vira um áudio leve, que cabe no Storage e é aceito pelo Gemini (inline ou File API).
export const MAX_MB = 100;
export const MAX_MIN = 50;               // ~48 MB em WAV 8 kHz (cabe no limite padrão de 50 MB do Storage)
const MIN_16K = 24;                       // até aqui fica em 16 kHz (~46 MB)
const EXT_OK = /\.(mp3|m4a|mp4|mpeg|mpga|wav|webm|ogg|oga|opus|flac|aac|mov|mkv|3gp|amr|wma|avi)$/i;
const DIRETO_OK = /^(mp3|mpeg|mpga|wav|ogg|flac|aac|aiff)$/; // formatos de áudio que o Gemini aceita direto

export class ErroAudio extends Error {}

export function validarArquivo(f) {
  if (!f) throw new ErroAudio('Nenhum arquivo escolhido.');
  const tipoOk = /^(audio|video)\//.test(f.type || '') || EXT_OK.test(f.name || '');
  if (!tipoOk) throw new ErroAudio(`“${f.name}” não parece um áudio ou vídeo. Envie MP3, M4A, WAV, WEBM, OGG ou MP4.`);
  if (f.size > MAX_MB * 1024 * 1024) throw new ErroAudio(`O arquivo tem ${Math.round(f.size / 1048576)} MB. O limite é ${MAX_MB} MB: corte a gravação ou exporte só o áudio (MP3/M4A).`);
  if (!f.size) throw new ErroAudio('O arquivo está vazio.');
}

function duracaoPorMetadado(f) {
  return new Promise(res => {
    const el = document.createElement(/^video\//.test(f.type) ? 'video' : 'audio'), url = URL.createObjectURL(f);
    const fim = v => { clearTimeout(t); URL.revokeObjectURL(url); el.removeAttribute('src'); res(v); };
    const t = setTimeout(() => fim(null), 8000);
    el.preload = 'metadata'; el.muted = true;
    el.onloadedmetadata = () => fim(isFinite(el.duration) && el.duration > 0 ? el.duration : null);
    el.onerror = () => fim(null); el.src = url;
  });
}

export function wavDe(amostras, taxa) { // Float32 mono → WAV PCM 16 bits
  const n = amostras.length, b = new ArrayBuffer(44 + n * 2), dv = new DataView(b), w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, taxa, true); dv.setUint32(28, taxa * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0, o = 44; i < n; i++, o += 2) { const s = Math.max(-1, Math.min(1, amostras[i])); dv.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([b], { type: 'audio/wav' });
}

function mono(buf) {
  if (buf.numberOfChannels === 1) return buf.getChannelData(0);
  const out = new Float32Array(buf.length), k = buf.numberOfChannels;
  for (let c = 0; c < k; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) out[i] += d[i] / k; }
  return out;
}
const metade = a => { const o = new Float32Array(a.length >> 1); for (let i = 0; i < o.length; i++) o[i] = (a[2 * i] + a[2 * i + 1]) / 2; return o; };

/** Devolve { blob, ext, mime, duracao, convertido } pronto para subir. */
export async function prepararAudio(f) {
  validarArquivo(f);
  const meta = await duracaoPorMetadado(f);
  if (meta && meta > MAX_MIN * 60) throw new ErroAudio(`A gravação tem ${Math.round(meta / 60)} min. Por enquanto o limite é ${MAX_MIN} min por arquivo: corte em partes e envie cada uma.`);
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  let taxa = meta && meta > MIN_16K * 60 ? 8000 : 16000;
  try {
    if (!Ctx) throw new Error('sem Web Audio');
    const bytes = await f.arrayBuffer();
    const buf = await new Ctx(1, 1, taxa).decodeAudioData(bytes);
    let a = mono(buf), dur = buf.duration;
    if (!buf.length || dur < 1) throw new ErroAudio('Não encontrei áudio neste arquivo (o vídeo está sem som?).');
    if (dur > MAX_MIN * 60) throw new ErroAudio(`A gravação tem ${Math.round(dur / 60)} min. Por enquanto o limite é ${MAX_MIN} min por arquivo: corte em partes e envie cada uma.`);
    if (taxa === 16000 && dur > MIN_16K * 60) { a = metade(a); taxa = 8000; }
    return { blob: wavDe(a, taxa), ext: 'wav', mime: 'audio/wav', duracao: Math.round(dur), convertido: true };
  } catch (e) {
    if (e instanceof ErroAudio) throw e;
    // O navegador não decodificou (codec sem suporte): manda o arquivo original se a transcrição aceitar direto.
    const ext = ((f.name || '').split('.').pop() || '').toLowerCase();
    if (/^audio\//.test(f.type) && DIRETO_OK.test(ext) && f.size <= 45 * 1024 * 1024)
      return { blob: f, ext, mime: f.type || 'audio/' + ext, duracao: meta ? Math.round(meta) : 0, convertido: false };
    throw new ErroAudio('Não consegui extrair o áudio deste arquivo neste navegador. Abra no Chrome atualizado ou converta para MP3/M4A e envie de novo.');
  }
}
