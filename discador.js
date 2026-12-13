// Coach-SDR 2.0 Premium · Discador paralelo (piloto) via ramal SIP sobre WebSocket seguro (ex.: Nvoip).
// Dispara N chamadas, detecta quem atendeu e conecta só a primeira pessoa ao SDR; as outras são encerradas.
// Credenciais do ramal ficam só neste aparelho (localStorage); nunca vão para o servidor do Coach.
// JsSIP 3.14.2 (MIT) em lib/jssip.min.js.

const CFG_K = 'coach:dial:cfg', CONT_K = 'coach:dial:cont';
const PADRAO = { wss: 'wss://app.nvoip.com.br:7443', dominio: 'app.nvoip.com.br', ramal: '', senha: '', linhas: 3, teto: 900, toque: 25, amd: true, prefixo: '' };
const LIM_ANATEL = 1000; // por número/dia (MP 1.396/2026), junto com 85% de chamadas curtas
const cfg = () => ({ ...PADRAO, ...JSON.parse(localStorage.getItem(CFG_K) || '{}') });
const hoje = () => new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
function cont() { const c = JSON.parse(localStorage.getItem(CONT_K) || '{}'); return c.dia === hoje() ? c : { dia: hoje(), total: 0, curtas: 0, humanos: 0, abandonos: 0 }; }
const salvaCont = c => localStorage.setItem(CONT_K, JSON.stringify(c));

let jsLoad = null;
function carregaJsSIP() {
  if (window.JsSIP) return Promise.resolve(window.JsSIP);
  return jsLoad ||= new Promise((ok, err) => { const s = document.createElement('script'); s.src = 'lib/jssip.min.js'; s.onload = () => ok(window.JsSIP); s.onerror = () => err(new Error('Não carreguei a biblioteca SIP')); document.head.appendChild(s); });
}

// Número brasileiro para discagem: só dígitos, com DDD; prefixo opcional da operadora.
export function numDiscagem(tel, prefixo = '') {
  let d = String(tel || '').replace(/\D/g, '');
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
  if (d.startsWith('0')) d = d.replace(/^0+/, '');
  if (d.length < 10 || d.length > 11) return null;
  return prefixo + d;
}

// Detector simples de humano x caixa postal pela energia do áudio remoto (heurística, não é AMD de operadora).
// Humano: fala curta ("Alô?") seguida de silêncio. Caixa postal: fala contínua longa logo ao atender.
export function decideAMD(amostras, passoMs = 50) {
  // amostras: array de níveis RMS 0..1 desde o atendimento
  const LIM = 0.02; let fala = 0, maiorFala = 0, silencioPos = 0, houveFala = false;
  for (let i = 0; i < amostras.length; i++) {
    if (amostras[i] > LIM) { fala += passoMs; houveFala = true; silencioPos = 0; maiorFala = Math.max(maiorFala, fala); }
    else { if (houveFala) silencioPos += passoMs; fala = 0; }
    if (maiorFala >= 2200) return 'caixa_postal';
    if (houveFala && silencioPos >= 500 && maiorFala < 2200) return 'humano';
  }
  const t = amostras.length * passoMs;
  if (t >= 2500) return maiorFala >= 1800 ? 'caixa_postal' : 'humano';
  return null; // ainda decidindo
}

export function criarDiscador({ sb, proximos, aoMudar, toast, aoRegistrar }) {
  const st = { ua: null, registrado: false, rodando: false, linhas: [], emConversa: null, mic: null, fila: [], log: [], erro: '' };
  const muda = () => aoMudar && aoMudar(st);

  async function registrar() {
    const c = cfg();
    if (!c.ramal || !c.senha) throw new Error('Preencha ramal e senha SIP.');
    const JsSIP = await carregaJsSIP();
    if (st.ua) { try { st.ua.stop(); } catch { } }
    const sock = new JsSIP.WebSocketInterface(c.wss);
    st.ua = new JsSIP.UA({ sockets: [sock], uri: `sip:${c.ramal}@${c.dominio}`, authorization_user: c.ramal, password: c.senha, register: true, session_timers: false, user_agent: 'Coach-SDR 2.0' });
    return new Promise((ok, err) => {
      const t = setTimeout(() => err(new Error('Sem resposta do servidor SIP em 15 s.')), 15000);
      st.ua.on('registered', () => { clearTimeout(t); st.registrado = true; st.erro = ''; muda(); ok(); });
      st.ua.on('registrationFailed', e => { clearTimeout(t); st.registrado = false; st.erro = 'Registro recusado: ' + (e.cause || 'erro'); muda(); err(new Error(st.erro)); });
      st.ua.on('disconnected', () => { st.registrado = false; muda(); });
      st.ua.start();
    });
  }

  async function garantirMic() {
    if (st.mic && st.mic.getAudioTracks().some(t => t.readyState === 'live')) return st.mic;
    st.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
    return st.mic;
  }

  function registrarTentativa(l, resultado) {
    const c = cont(); c.total++;
    if (l.cancelada && !l.atendeuEm) { c.curtas++; salvaCont(c); st.fila.unshift(l.lead); return; } // tocou e foi encerrada porque outro atendeu: conta para a Anatel, volta para a fila

    const curta = resultado !== 'humano' || (l.fimEm && l.atendeuEm && l.fimEm - l.atendeuEm <= 6000);
    if (curta) c.curtas++; if (resultado === 'humano') c.humanos++; if (l.abandono) c.abandonos++;
    salvaCont(c);
    st.log.unshift({ nome: l.lead.c.nome || l.num, resultado, abandono: !!l.abandono, quando: new Date() }); st.log = st.log.slice(0, 40);
    const reg = { contato_id: l.lead.c.id || null, quando: new Date(l.inicio).toISOString(), canal: 'telefone', origem: l.lead.c.origem || null, segmento: l.lead.c.segmento || null, resultado, conversa_util: false };
    aoRegistrar && aoRegistrar(reg);
    sb.from('tentativas').insert(reg).then(({ error }) => { if (error) toast('Não salvei a tentativa: ' + error.message); });
  }

  function fimLinha(l, resultado) {
    if (l.fim) return; l.fim = true; l.fimEm = Date.now(); l.resultado = resultado;
    clearTimeout(l.tToque); clearInterval(l.tAMD);
    try { l.ctx && l.ctx.close(); } catch { }
    if (l.audio) { l.audio.srcObject = null; l.audio.remove(); }
    l.trilha && l.trilha.stop();
    registrarTentativa(l, resultado);
    if (st.emConversa === l) st.emConversa = null;
    st.linhas = st.linhas.filter(x => x !== l);
    muda(); setTimeout(encher, 300);
  }

  function conectar(l) {
    if (st.emConversa) { // outra pessoa já está com o SDR: abandono inevitável
      l.abandono = true; try { l.sessao.terminate(); } catch { } return;
    }
    st.emConversa = l; l.estado = 'conectado'; l.trilha.enabled = true; l.audio.muted = false;
    try { const a = new AudioContext(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; g.gain.value = 0.08; o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + 0.15); } catch { } // bipe curto: alguém atendeu
    // passa só quem atendeu: encerra todas as outras linhas
    for (const o of [...st.linhas]) if (o !== l && !o.fim && o.estado !== 'analisando') { // quem já atendeu termina a análise: caixa postal desliga; humano vira abandono inevitável
      o.cancelada = true; try { o.sessao.terminate(); } catch { } }
    muda();
  }

  function monitorar(l, stream) {
    l.audio = document.createElement('audio'); l.audio.autoplay = true; l.audio.muted = true; l.audio.srcObject = stream; document.body.appendChild(l.audio);
    const c = cfg();
    if (!c.amd) return conectar(l);
    try {
      l.ctx = new AudioContext(); l.ctx.resume && l.ctx.resume(); const src = l.ctx.createMediaStreamSource(stream), an = l.ctx.createAnalyser(); an.fftSize = 512; src.connect(an);
      const buf = new Float32Array(an.fftSize), am = [];
      l.tAMD = setInterval(() => {
        an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; am.push(Math.sqrt(s / buf.length));
        const d = decideAMD(am);
        if (d) { clearInterval(l.tAMD); if (d === 'humano') conectar(l); else { l.amd = 'caixa_postal'; try { l.sessao.terminate(); } catch { } } }
      }, 50);
    } catch { conectar(l); }
  }

  function discar(lead) { // síncrono: a linha entra em st.linhas antes do próximo giro do laço de encher()
    const c = cfg(), num = numDiscagem(lead.c.telefone, c.prefixo);
    if (!num) return false;
    const mic = st.mic; if (!mic) throw new Error('Microfone não liberado.');
    const trilha = mic.getAudioTracks()[0].clone(); trilha.enabled = false; // SDR fica mudo até a conexão
    const l = { lead, num, inicio: Date.now(), estado: 'tocando', trilha };
    st.linhas.push(l); muda();
    const sessao = st.ua.call(`sip:${num}@${c.dominio}`, {
      mediaStream: new MediaStream([trilha]),
      pcConfig: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] },
      rtcOfferConstraints: { offerToReceiveAudio: true, offerToReceiveVideo: false },
      eventHandlers: {
        confirmed: () => { l.atendeuEm = Date.now(); l.estado = 'analisando'; clearTimeout(l.tToque); muda(); },
        ended: () => fimLinha(l, l.amd === 'caixa_postal' ? 'caixa_postal' : (l.atendeuEm ? 'humano' : 'sem_resposta')),
        failed: e => {
          const code = e.message && e.message.status_code, cz = e.cause || '';
          const r = l.amd === 'caixa_postal' ? 'caixa_postal' : code === 486 || cz === 'Busy' ? 'ocupado' : [404, 484, 604].includes(code) || /not found|address incomplete/i.test(cz) ? 'invalido' : 'sem_resposta';
          fimLinha(l, r);
        }
      }
    });
    l.sessao = sessao;
    sessao.connection && sessao.connection.addEventListener('track', ev => { if (!l.monit) { l.monit = true; l.remoto = ev.streams[0] || new MediaStream([ev.track]); } });
    sessao.on('confirmed', () => monitorar(l, l.remoto || new MediaStream(sessao.connection.getReceivers().map(r => r.track).filter(Boolean))));
    l.tToque = setTimeout(() => { if (!l.atendeuEm) { try { sessao.terminate(); } catch { } } }, c.toque * 1000);
    return true;
  }

  function encher() {
    if (!st.rodando) return;
    const c = cfg(), k = cont();
    if (k.total >= Math.min(c.teto, LIM_ANATEL - 1)) { parar(`Teto diário de ${c.teto} discagens atingido neste número.`); return; }
    if (st.emConversa) return; // não abre linhas novas enquanto o SDR conversa
    while (st.linhas.length < Math.min(20, Math.max(1, c.linhas)) && cont().total + st.linhas.length < c.teto) {
      const lead = st.fila.shift();
      if (!lead) { if (!st.linhas.length) parar('Fila do dia terminou.'); return; }
      if (st.linhas.some(x => x.lead.c.id === lead.c.id)) continue;
      try { discar(lead); } catch (e) { st.erro = e.message; muda(); parar(); return; }
    }
  }

  async function iniciar() {
    if (!st.registrado) await registrar();
    await garantirMic();
    st.fila = proximos(); if (!st.fila.length) throw new Error('Nenhum lead liberado na fila agora (horário, opt-out ou limites).');
    st.rodando = true; st.erro = ''; muda(); encher();
  }
  function parar(motivo) {
    st.rodando = false;
    for (const l of [...st.linhas]) if (l !== st.emConversa) { l.cancelada = true; try { l.sessao.terminate(); } catch { } }
    if (motivo) toast(motivo); muda();
  }
  function desligar() { const l = st.emConversa; if (l) { try { l.sessao.terminate(); } catch { } } }
  function sair() { parar(); try { st.ua && st.ua.stop(); } catch { } st.registrado = false; st.mic && st.mic.getTracks().forEach(t => t.stop()); st.mic = null; muda(); }

  return { st, registrar, iniciar, parar, desligar, sair, cfg, cont, salvarCfg: v => localStorage.setItem(CFG_K, JSON.stringify({ ...cfg(), ...v })) };
}
