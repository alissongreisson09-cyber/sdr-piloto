// Coach-SDR 2.0 · ponte com o Copiloto (extensão do Chrome / app de PC).
// O Copiloto de verdade roda FORA desta página (na extensão ou no app de PC). Aqui só perguntamos
// se a extensão está presente, sem pedir microfone e sem fingir estado.
//
// Protocolo proposto (a extensão atual ainda NÃO implementa — pendente):
//   página  → window.postMessage({ fonte: 'coach-sdr-web', tipo: 'ping' })
//   extensão → window.postMessage({ fonte: 'coach-sdr-ext', tipo: 'pong', versao, ativo })
//   página  → { fonte: 'coach-sdr-web', tipo: 'abrir' }   (pede para a extensão abrir o painel do Copiloto)
// Um content script também pode marcar <html data-coach-sdr-ext="3.0.0">.
let estado = { verificado: false, detectada: false, versao: null, ativo: false, em: 0 };
const ouvintes = new Set();
export const estadoCopiloto = () => estado;
export const aoMudarCopiloto = f => { ouvintes.add(f); return () => ouvintes.delete(f); };
const avisa = () => ouvintes.forEach(f => { try { f(estado); } catch { } });

window.addEventListener('message', e => {
  if (e.source !== window || !e.data || e.data.fonte !== 'coach-sdr-ext') return;
  if (e.data.tipo === 'pong' || e.data.tipo === 'estado') { estado = { verificado: true, detectada: true, versao: e.data.versao || null, ativo: !!e.data.ativo, em: Date.now() }; avisa(); }
});

export function detectarCopiloto(espera = 700) {
  return new Promise(ok => {
    const marca = document.documentElement.dataset.coachSdrExt;
    if (marca) { estado = { verificado: true, detectada: true, versao: marca, ativo: estado.ativo, em: Date.now() }; avisa(); return ok(estado); }
    const antes = estado.detectada && Date.now() - estado.em < 30000;
    window.postMessage({ fonte: 'coach-sdr-web', tipo: 'ping' }, location.origin === 'null' ? '*' : location.origin);
    setTimeout(() => { if (!antes && Date.now() - estado.em > espera) estado = { ...estado, verificado: true, detectada: false, ativo: false }; avisa(); ok(estado); }, espera);
  });
}
/** Pede à extensão para abrir o Copiloto. Só faz sentido se ela respondeu ao ping. */
export function pedirAbrirCopiloto() {
  if (!estado.detectada) return false;
  window.postMessage({ fonte: 'coach-sdr-web', tipo: 'abrir' }, location.origin === 'null' ? '*' : location.origin);
  return true;
}
export const textoCopiloto = s => !s.verificado ? 'Verificando…' : s.ativo ? 'Copiloto ativo' : s.detectada ? 'Extensão detectada · Copiloto desligado' : 'Extensão não detectada nesta página';

// Downloads que já existem (mesmos do Painel/site)
export const DOWNLOADS = {
  extensao: 'Coach-SDR-2.0-Premium-Extensao-3.0.0.zip', // bucket "downloads" (link assinado, precisa estar logado)
  windows: 'https://github.com/alissongreisson09-cyber/sdr-piloto/releases/download/app-v1.0.0/Coach-SDR-Windows.zip',
  macArm: 'https://github.com/alissongreisson09-cyber/sdr-piloto/releases/download/app-v1.0.0/Coach-SDR-Mac-AppleSilicon.zip',
  macIntel: 'https://github.com/alissongreisson09-cyber/sdr-piloto/releases/download/app-v1.0.0/Coach-SDR-Mac-Intel.zip'
};

// Microfone: só CONSULTA a permissão (Permissions API); nunca chama getUserMedia aqui.
export async function estadoMicrofone() {
  try { const p = await navigator.permissions.query({ name: 'microphone' }); return p.state; } catch { return 'desconhecido'; }
}
