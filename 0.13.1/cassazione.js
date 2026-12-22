(() => {
  window.__pstCass = (window.__pstCass || 0) + 1;
  // Il portale della Cassazione sostituisce l’oggetto JSON del browser (JSON.stringify non è più una funzione):
  // se ne prende una copia intatta da un riquadro nascosto, con una versione minima di riserva.
  const JSON_ = (() => {
    const g = window.JSON;
    if (g && typeof g.stringify === 'function' && typeof g.parse === 'function') { try { if (g.stringify([1, 'a']) === '[1,"a"]') return g; } catch (e) {} }
    try {
      let f = document.getElementById('pstJsonPulito');
      if (!f) { f = document.createElement('iframe'); f.id = 'pstJsonPulito'; f.style.display = 'none'; (document.body || document.documentElement).appendChild(f); }
      const j = f.contentWindow && f.contentWindow.JSON;
      if (j && typeof j.stringify === 'function') return j;
    } catch (e) {}
    const str = (v, sp, liv) => {
      liv = liv || 0;
      const a = sp ? '\n' + ' '.repeat((liv + 1) * sp) : '', z = sp ? '\n' + ' '.repeat(liv * sp) : '';
      if (v === null || v === undefined || typeof v === 'function') return 'null';
      if (typeof v === 'number' || typeof v === 'boolean') return isFinite(v) || typeof v === 'boolean' ? String(v) : 'null';
      if (typeof v === 'string') return '"' + v.replace(/[\\"\u0000-\u001f]/g, c => ({ '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' }[c] || '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4))) + '"';
      if (Array.isArray(v)) return v.length ? '[' + a + v.map(x => str(x, sp, liv + 1)).join(',' + a) + z + ']' : '[]';
      const k = Object.keys(v).filter(x => v[x] !== undefined && typeof v[x] !== 'function');
      return k.length ? '{' + a + k.map(x => str(x) + ':' + (sp ? ' ' : '') + str(v[x], sp, liv + 1)).join(',' + a) + z + '}' : '{}';
    };
    return { stringify: (v, r, sp) => str(v, typeof sp === 'number' ? sp : 0, 0), parse: t => (g && typeof g.parse === 'function') ? g.parse(t) : (() => { throw new Error('JSON.parse non disponibile'); })() };
  })();
  // La libreria del portale aggiunge toJSON ad Array.prototype: anche il JSON intatto trasformerebbe gli elenchi in testo.
  // Durante la conversione si tolgono quei toJSON aggiunti e poi si rimettono.
  const JSON = {
    parse: (t, r) => JSON_.parse(t, r),
    stringify: (v, r, sp) => {
      const tolti = [];
      for (const P of [Array.prototype, Object.prototype, String.prototype, Number.prototype, Boolean.prototype]) {
        const d = Object.getOwnPropertyDescriptor(P, 'toJSON');
        if (d) { try { delete P.toJSON; tolti.push([P, d]); } catch (e) {} }
      }
      try { return JSON_.stringify(v, r, sp); } finally { tolti.forEach(([P, d]) => { try { Object.defineProperty(P, 'toJSON', d); } catch (e) {} }); }
    }
  };
  const BASE = 'https://servizipst.giustizia.it/PST/it/';
  const percorso = location.pathname;
  const ss = {
    get: k => { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) {} },
    del: k => { try { sessionStorage.removeItem(k); } catch (e) {} }
  };
  // le preferenze stanno in localStorage del portale (origine servizipst.giustizia.it)
  const leggi = k => new Promise(r => { try { const v = localStorage.getItem('pstExt_' + k); r(v == null ? undefined : JSON.parse(v)); } catch (e) { r(undefined); } });
  const scrivi = (k, v) => new Promise(r => { try { localStorage.setItem('pstExt_' + k, JSON.stringify(v)); } catch (e) {} r(); });
  // La pagina della Cassazione sostituisce anche il costruttore Event (libreria MooTools): gli eventi si creano con
  // document.createEvent, che la libreria non altera.
  const evento = (el, tipo) => {
    const mouse = /^(mouse|click)/.test(tipo);
    const e = document.createEvent(mouse ? 'MouseEvents' : 'HTMLEvents');
    if (mouse) e.initMouseEvent(tipo, true, true, window, 1, 0, 0, 0, 0, false, false, false, false, 0, null); else e.initEvent(tipo, true, true);
    el.dispatchEvent(e);
  };
  // Sulle pagine della Cassazione una libreria del portale sostituisce Array.prototype.find, che restituisce -1 se non trova nulla:
  // si usa una ricerca propria, che restituisce l’elemento oppure null.
  const primo = (l, f) => { for (let i = 0; i < l.length; i++) if (f(l[i], i)) return l[i]; return null; };
  // pagine del portale: penale pst_2_9_1_1 (notifiche) e pst_2_9_1_2 (ricorsi); civile pst_2_9_2_1, pst_2_9_2_2 e pst_2_9_2_3 (ultimi 105 giorni)
  const SEZ = { penale: '1', civile: '2' };
  const regDaIndirizzo = u => { const m = /pst_2_9_(\d)_\d\.wp/.exec(u || ''); return m ? (m[1] === '2' ? 'civile' : 'penale') : null; };
  const indirizzoValido = u => typeof u === 'string' && /pst_2_9_\d_2\.wp/.test(u);
  const att = ms => new Promise(r => setTimeout(r, ms));
  const trova = id => document.getElementById(id) || document.querySelector('select[name="' + id + '"]');
  const finche = async (cond, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (cond()) return true; await att(150); } return false; };
  const norm = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const pagina = () => location.pathname.split('/').pop() + (location.search ? '?' + [...new URLSearchParams(location.search).keys()].join('&') : '');

  // ---------- registro dei passaggi: resta in sessionStorage e si rivede a ogni caricamento ----------
  const LOG = 'pstCassLog';
  const registro = () => { try { return JSON.parse(ss.get(LOG) || '[]'); } catch (e) { return []; } };
  function log(t, x) {
    const l = registro();
    l.push({ ora: new Date().toLocaleTimeString('it-IT'), pag: pagina(), t, x: x || null });
    ss.set(LOG, JSON.stringify(l.slice(-60)));
  }
  // fotografia della pagina: solo elementi del modulo, voci delle tendine e messaggi del portale (nessun dato dei ricorsi)
  function fotografia() {
    const f = { pagina: pagina() };
    f.tendine = [...document.querySelectorAll('select')].map(s => ({
      id: s.id || s.name, scelta: s.selectedIndex >= 0 && s.options[s.selectedIndex] ? s.options[s.selectedIndex].textContent.trim() : '(nessuna)',
      indice: s.selectedIndex, alCambio: s.getAttribute('onchange') ? s.getAttribute('onchange').slice(0, 160) : '', voci: [...s.options].slice(0, 25).map(o => o.textContent.trim())
    }));
    f.pulsanti = [...document.querySelectorAll('input[type="submit"], input[type="button"], button')].map(b => (b.name || b.id || '') + '=' + (b.value || b.textContent || '').trim().slice(0, 40)).filter(x => x !== '=').slice(0, 20);
    f.moduli = [...document.forms].map(m => (m.getAttribute('method') || 'get') + ' ' + (m.getAttribute('action') || '').split('?')[0].split('/').pop() + (m.getAttribute('target') ? ' → riquadro ' + m.getAttribute('target') : '') + (m.getAttribute('onsubmit') ? ' · onsubmit: ' + m.getAttribute('onsubmit').slice(0, 120) : ''));
    f.riquadri = [...document.querySelectorAll('iframe, frame')].filter(x => x.id !== 'pstJsonPulito').map(x => (x.name || x.id || '?') + ' ' + (x.getAttribute('src') || '').split('?')[0]);
    f.pulsantiModulo = [...document.querySelectorAll('form input[type="submit"], form button')].map(b => (b.name || '') + (b.getAttribute('onclick') ? ' · onclick: ' + b.getAttribute('onclick').slice(0, 120) : ''));
    f.collegamenti = [...document.querySelectorAll('a[href*="pst_2_9"]')].map(a => { try { const u = new URL(a.href); return u.pathname.split('/').pop() + (u.search ? '?' + [...u.searchParams.keys()].join('&') : '') + ' «' + a.textContent.trim().slice(0, 30) + '»'; } catch (e) { return '?'; } }).slice(0, 15);
    f.messaggi = [...document.querySelectorAll('.portlet-msg-error, .portlet-msg-alert, .portlet-msg-info, .alert, .error, .errore, .errorMessage, .actionError, .actionMessage, [class*="messagg"], [class*="Error"], [role="alert"]')]
      .map(e => e.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).map(s => s.slice(0, 200)).slice(0, 5);
    f.titoli = [...document.querySelectorAll('h1, h2, h3, legend')].map(e => e.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 6);
    return f;
  }
  function testoDiagnostica() {
    const righe = ['PST assistente ' + (window.__pstVersione || '?') + ' · Cassazione · ' + new Date().toLocaleString('it-IT'), ''];
    for (const v of registro()) righe.push(v.ora + ' [' + v.pag + '] ' + v.t + (v.x ? '\n    ' + JSON.stringify(v.x) : ''));
    righe.push('', 'Pagina attuale: ' + JSON.stringify(fotografia()));
    return righe.join('\n');
  }
  async function copia(testo, bt) {
    let ok = false;
    try { await navigator.clipboard.writeText(testo); ok = true; } catch (e) {
      const ta = document.createElement('textarea'); ta.value = testo; ta.style.cssText = 'position:fixed;left:-9999px';
      document.documentElement.appendChild(ta); ta.select(); try { ok = document.execCommand('copy'); } catch (e2) {} ta.remove();
    }
    if (bt) bt.textContent = ok ? 'Copiata' : 'Copia non riuscita';
  }

  // riquadro: agganciato a <html>, si rimette al suo posto se il portale ricostruisce la pagina
  let banda = null, testoBanda = '', fisso = false;
  function disegnaBanda() {
    if (!banda) {
      banda = document.createElement('div'); banda.id = 'pstBanda';
      banda.style.cssText = 'position:fixed;left:8px;top:8px;z-index:2147483646;background:#fff6d6;border:1px solid #d9c36b;padding:6px 10px;font:12px sans-serif;max-width:70%;max-height:60vh;overflow:auto;box-shadow:0 2px 10px rgba(0,0,0,.25);color:#222';
      setInterval(() => { if (banda && !banda.isConnected) document.documentElement.appendChild(banda); }, 400);
    }
    banda.innerHTML = '';
    const t = document.createElement('div'); t.style.fontWeight = '600'; t.textContent = 'PST assistente · ' + testoBanda; banda.appendChild(t);
    const l = registro().slice(-8);
    if (l.length) {
      const d = document.createElement('div'); d.style.cssText = 'margin-top:4px;color:#555;white-space:pre-wrap;font:11px monospace';
      d.textContent = l.map(v => v.ora + ' [' + v.pag.split('?')[0] + '] ' + v.t).join('\n'); banda.appendChild(d);
    }
    const az = document.createElement('div'); az.style.cssText = 'margin-top:5px;display:flex;gap:6px;flex-wrap:wrap';
    const b1 = document.createElement('button'); b1.type = 'button'; b1.textContent = 'Copia diagnostica'; b1.addEventListener('click', () => copia(testoDiagnostica(), b1));
    az.appendChild(b1);
    if (fisso) {
      const b2 = document.createElement('button'); b2.type = 'button'; b2.textContent = 'Chiudi';
      b2.addEventListener('click', () => { ss.del('pstCassEsito'); banda.remove(); banda = null; });
      az.appendChild(b2);
    }
    banda.appendChild(az);
    if (!banda.isConnected) document.documentElement.appendChild(banda);
    return banda;
  }
  function mostra(t) { testoBanda = t; return disegnaBanda(); }
  // fine della procedura automatica: il messaggio resta finché non si chiude, anche dopo un ricaricamento
  function ferma(t, x) {
    log('FERMO: ' + t, x || fotografia());
    ss.del('pstCassAuto'); ss.del('pstCassPassi'); ss.del('pstCassConfermato');
    ss.set('pstCassEsito', t);
    fisso = true; mostra(t);
  }

  // ---------- indirizzo diretto della scheda “Ricorsi” (ufficio, registro e ruolo già scelti) ----------
  const conParametri = h => ['ufficioRicerca', 'registroRicerca', 'ruoloRicerca'].every(n => new RegExp('[?&]' + n + '=[^&]+').test(h));
  const linkRicorsi = () => [...document.querySelectorAll('a[href*="pst_2_9_"]')].map(a => a.href).filter(u => /pst_2_9_\d_2\.wp/.test(u));
  async function impara() {
    let url = primo(linkRicorsi(), conParametri);
    if (!url && /pst_2_9_\d_2\.wp$/.test(percorso) && conParametri(location.search)) url = location.href;
    if (!url) {
      const v = n => { const e = document.querySelector('[name="' + n + '"]'); return e && e.value; };
      const sz = (/pst_2_9_(\d)_/.exec(percorso) || [])[1];
      if (v('ufficioRicerca') && v('registroRicerca') && v('ruoloRicerca') && sz) {
        url = BASE + 'pst_2_9_' + sz + '_2.wp?ufficioRicerca=' + encodeURIComponent(v('ufficioRicerca')) +
          '&registroRicerca=' + encodeURIComponent(v('registroRicerca')) + '&ruoloRicerca=' + encodeURIComponent(v('ruoloRicerca'));
      }
    }
    if (indirizzoValido(url)) {
      // a quale registro appartiene l’indirizzo: dal valore di registroRicerca confrontato con le voci registrate
      let reg = regDaIndirizzo(url) || REG;
      if (!regDaIndirizzo(url)) try {
        const val = new URL(url).searchParams.get('registroRicerca'), voci = (await leggi('cassVoci')) || {};
        const testo = Object.keys(voci.registro || {}).filter(t => voci.registro[t] === val)[0];
        if (testo) reg = /civil/.test(testo) ? 'civile' : /penal/.test(testo) ? 'penale' : reg;
      } catch (e) {}
      await scrivi('cassUrl_' + reg, url);
      if (reg === 'penale') await scrivi('cassUrl', url);
    }
    return url;
  }
  // valori delle voci di ufficio, registro e ruolo (testo → valore): bastano per comporre l’indirizzo diretto di ogni registro
  async function registraVoci() {
    const voci = (await leggi('cassVoci')) || {};
    let cambiato = false;
    for (const [id, k] of [['ufficioRicerca', 'ufficio'], ['registroRicerca', 'registro'], ['ruoloRicerca', 'ruolo']]) {
      const sel = trova(id); if (!sel) continue;
      for (const o of [...sel.options]) {
        const t = norm(o.textContent);
        if (!o.value || /^(seleziona|scegli)/.test(t)) continue;
        voci[k] = voci[k] || {};
        if (voci[k][t] !== o.value) { voci[k][t] = o.value; cambiato = true; }
      }
    }
    if (cambiato) await scrivi('cassVoci', voci);
  }

  // ---------- pagina di scelta ufficio / registro / ruolo ----------
  const scelto = id => { const s = trova(id); return s && s.selectedIndex >= 0 && s.options[s.selectedIndex] ? norm(s.options[s.selectedIndex].textContent) : ''; };
  // si cerca la voce con un confronto che ignora maiuscole e spazi; prima la corrispondenza esatta, poi quella parziale
  const opzione = (id, esatta, parziale) => {
    const s = trova(id); if (!s) return null;
    const o = [...s.options];
    return primo(o, x => norm(x.textContent) === esatta) || primo(o, x => parziale.test(norm(x.textContent)) && x.value) || null;
  };
  const REG = ss.get('pstCassReg') === 'civile' ? 'civile' : 'penale';
  const VOCI = {
    ufficioRicerca: ['corte suprema di cassazione', /^corte (suprema )?di cassazione/],
    registroRicerca: REG === 'civile' ? ['cassazione civile', /civil/] : ['cassazione penale', /penal/],
    ruoloRicerca: ['avvocato', /^avvocat/]
  };
  const giusto = id => { const v = VOCI[id], t = scelto(id); return t === v[0] || (v[1].test(t) && t !== '' && !/^-|selez|scegli/.test(t)); };
  const metti = id => {
    const sel = trova(id), o = opzione(id, VOCI[id][0], VOCI[id][1]);
    if (!sel || !o) return false;
    sel.value = o.value;
    return true;
  };
  const cambia = id => { const s = trova(id); evento(s, 'input'); evento(s, 'change'); };
  let uscita = false;
  window.addEventListener('pagehide', () => { uscita = true; });
  window.addEventListener('beforeunload', () => { uscita = true; });

  // cambio della tendina con gli eventi che genera la mano dell’utente; si attende che la pagina si aggiorni da sé
  // (compare la voce attesa nella tendina successiva) o che si ricarichi. Restituisce true se la pagina ha reagito sul posto.
  async function reagisce(id, pronto) {
    const s = trova(id);
    const firma = () => [...document.querySelectorAll('select')].map(x => x.id + ':' + x.options.length + ':' + x.selectedIndex).join('|');
    const f0 = firma();
    try { s.focus(); } catch (e) {}
    for (const t of ['mousedown', 'mouseup', 'click', 'input', 'change']) evento(s, t);
    try { s.blur(); } catch (e) {}
    const ok = await finche(() => uscita || pronto() || firma() !== f0, 6000);
    if (uscita) return false;
    if (ok && (pronto() || firma() !== f0)) { await att(500); await registraVoci(); log('la pagina si è aggiornata sul posto'); return true; }
    return false;
  }

  // Ogni passo è un invio del modulo del portale con lo stesso pulsante che il portale usa (“aggiorna”, “scegliRegistroInit”, “scegliRegistro”).
  // Se il portale aggiorna la pagina senza ricaricarla, lo script resta in esecuzione e prosegue da sé con il passo successivo.
  async function automatico() {
    const n = Number(ss.get('pstCassPassi') || 0) + 1, tot = Number(ss.get('pstCassTot') || 0) + 1;
    ss.set('pstCassPassi', String(n)); ss.set('pstCassTot', String(tot));
    if (n > 8 || tot > 14) { ferma('interrotto dopo ' + (n > 8 ? n - 1 : tot - 1) + ' caricamenti: completa a mano la scelta e premi “Copia diagnostica”'); return; }

    // il portale, dopo la conferma, può mostrare le schede Notifiche/Ricorsi sullo stesso indirizzo: se c’è il collegamento ai ricorsi si va lì
    const vaiRicorsi = () => {
      const l = linkRicorsi(), u = primo(l, conParametri) || l[0];
      if (!u) return false;
      log('collegamento ai ricorsi presente: lo apro'); mostra('apro i ricorsi');
      ss.del('pstCassPassi'); location.href = u; return true;
    };
    if (vaiRicorsi()) return;

    if (!(await finche(() => trova('ufficioRicerca') && trova('registroRicerca') && trova('ruoloRicerca'), 6000))) {
      if (vaiRicorsi()) return;
      const nt = [...document.querySelectorAll('a[href*="pst_2_9_"]')].map(a => a.href).filter(u => /pst_2_9_\d_1\.wp/.test(u))[0];
      if (nt) { log('collegamento alle notifiche presente: lo apro'); location.href = nt; return; }
      // il pulsante del modulo porta a questa pagina vuota (…?actionPath…&currentFrame…): da qui in poi solo cambi di tendina
      if (/actionPath|currentFrame/.test(location.search)) ss.set('pstCassSoloEventi', '1');
      if (!ss.get('pstCassRiparti')) { ss.set('pstCassRiparti', '1'); ss.del('pstCassPassi'); log('pagina senza i campi di scelta: riparto da capo' + (ss.get('pstCassSoloEventi') ? ' e userò solo il cambio delle tendine' : ''), fotografia()); mostra('pagina senza scelta: riparto da capo'); location.href = BASE + 'pst_2_9.wp'; return; }
      ferma('campi di scelta non trovati dopo una ripartenza'); return;
    }
    ss.del('pstCassRiparti');

    // la conferma ha riportato alla stessa pagina con tutto già scelto: il portale non è andato avanti
    if (ss.get('pstCassConfermato') && giusto('ufficioRicerca') && giusto('registroRicerca') && giusto('ruoloRicerca')) {
      const c = Number(ss.get('pstCassConfermato'));
      if (c >= 2) { ferma('dopo la conferma il portale torna alla pagina di scelta', fotografia()); return; }
    }

    for (let giro = 0; giro < 8 && !uscita; giro++) {
      const form = trova('ufficioRicerca') && trova('ufficioRicerca').form;
      const premi = nome => { const bt = (form || document).querySelector('input[name="' + nome + '"], button[name="' + nome + '"]'); if (bt) { bt.click(); return true; } return false; };
      let passo;
      if (!giusto('ufficioRicerca')) {
        passo = 'passo 1: scelgo l’ufficio';
        if (!metti('ufficioRicerca')) { ferma('voce “Corte Suprema di Cassazione” non trovata', fotografia()); return; }
        log(passo + ' → ' + scelto('ufficioRicerca')); mostra(passo);
        if (await reagisce('ufficioRicerca', () => opzione('registroRicerca', VOCI.registroRicerca[0], VOCI.registroRicerca[1]))) continue;
        if (uscita) return;
        if (ss.get('pstCassSoloEventi') || !premi('action:aggiorna')) { log('la pagina non ha reagito al cambio dell’ufficio', fotografia()); }
      } else if (!giusto('registroRicerca')) {
        passo = 'passo 2: scelgo il registro';
        if (!metti('registroRicerca')) {
          // le voci del registro possono arrivare con un attimo di ritardo
          if (await finche(() => opzione('registroRicerca', VOCI.registroRicerca[0], VOCI.registroRicerca[1]), 3000)) continue;
          ferma('voce “Cassazione Penale” non trovata', fotografia()); return;
        }
        log(passo + ' → ' + scelto('registroRicerca')); mostra(passo);
        if (await reagisce('registroRicerca', () => opzione('ruoloRicerca', VOCI.ruoloRicerca[0], VOCI.ruoloRicerca[1]))) continue;
        if (uscita) return;
        if (ss.get('pstCassSoloEventi') || !premi('action:scegliRegistroInit')) { log('la pagina non ha reagito al cambio del registro', fotografia()); }
      } else if (!giusto('ruoloRicerca')) {
        passo = 'passo 3: scelgo il ruolo';
        if (!metti('ruoloRicerca')) {
          if (await finche(() => opzione('ruoloRicerca', VOCI.ruoloRicerca[0], VOCI.ruoloRicerca[1]), 3000)) continue;
          ferma('voce “Avvocato” non trovata', fotografia()); return;
        }
        log(passo + ' → ' + scelto('ruoloRicerca')); mostra(passo);
        cambia('ruoloRicerca');
        await att(400);
        continue;
      } else {
        passo = 'passo 4: confermo';
        ss.set('pstCassConfermato', String(Number(ss.get('pstCassConfermato') || 0) + 1));
        log(passo, { ufficio: scelto('ufficioRicerca'), registro: scelto('registroRicerca'), ruolo: scelto('ruoloRicerca') }); mostra(passo);
        if (!premi('action:scegliRegistro')) {
          const b = trova('submit') || (form && form.querySelector('input[type="submit"], button[type="submit"]'));
          if (b) b.click(); else { ferma('pulsante di conferma non trovato', fotografia()); return; }
        }
      }
      // si attende il ricaricamento; se non arriva, il portale ha aggiornato la pagina sul posto e si rivaluta
      const prima = [scelto('ufficioRicerca'), scelto('registroRicerca'), scelto('ruoloRicerca'), document.querySelectorAll('select option').length].join('|');
      await att(4000);
      if (uscita) return;
      if (vaiRicorsi()) return;
      const dopo = [scelto('ufficioRicerca'), scelto('registroRicerca'), scelto('ruoloRicerca'), document.querySelectorAll('select option').length].join('|');
      log('nessun ricaricamento dopo “' + passo + '”' + (prima === dopo ? ', pagina invariata' : ', pagina aggiornata sul posto'), prima === dopo ? fotografia() : null);
      if (prima === dopo && /passo 4/.test(passo)) { ferma('la conferma non ha avuto effetto', fotografia()); return; }
    }
    if (!uscita) ferma('la scelta non si è completata', fotografia());
  }

  async function paginaScelta() {
    setInterval(() => { registraVoci(); }, 1000);
    if (ss.get('pstCassAuto') === '1') { log('script avviato, scelta automatica attiva' + (window.top !== window ? ' (in un riquadro interno)' : '')); return automatico(); }
    const esito = ss.get('pstCassEsito');
    if (esito) { fisso = true; mostra(esito); return; }
    let u = await leggi('cassUrl');
    if (!indirizzoValido(u)) u = null;
    const b = mostra('scelta automatica non attiva: usa il pulsante “Cassazione penale: ricorsi” della barra');
    if (u) {
      const a = document.createElement('a'); a.href = u; a.textContent = 'vai ai ricorsi'; a.style.cssText = 'display:inline-block;margin-top:4px';
      b.insertBefore(a, b.lastChild);
    }
  }

  // ---------- scheda Notifiche: passa ai ricorsi ----------
  async function paginaNotifiche() {
    await impara();
    if (ss.get('pstCassAuto') !== '1') return;
    const l = linkRicorsi(), u = primo(l, conParametri) || l[0];
    if (u) { log('notifiche: apro i ricorsi'); ss.del('pstCassAuto'); ss.del('pstCassPassi'); location.href = u; return; }
    ferma('collegamento “Ricorsi” non trovato nella pagina delle notifiche', fotografia());
  }

  // ---------- scheda Ricorsi ----------
  const criteriDaForm = f => {
    const o = {};
    f.querySelectorAll('input[type="text"], select').forEach(e => { if (e.name) o[e.name] = e.value; });
    return o;
  };

  function ordinamento(t) {
    const intest = [...t.tHead.rows[0].cells];
    const corpo = t.tBodies[0];
    const chiave = testo => {
      const s = testo.trim();
      let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if (m) return Number(m[3] + m[2] + m[1]);
      m = s.match(/^(\d+)\/(\d{4})$/);
      if (m) return Number(m[2]) * 1e7 + Number(m[1]);
      return s.toLowerCase();
    };
    const applica = async (i, dir, salva) => {
      const righe = [...corpo.rows];
      righe.sort((a, b) => {
        const x = chiave(a.cells[i].textContent), y = chiave(b.cells[i].textContent);
        return (x < y ? -1 : x > y ? 1 : 0) * dir;
      });
      righe.forEach(r => corpo.appendChild(r));
      intest.forEach((h, k) => { h.dataset.ord = k === i ? (dir > 0 ? ' ▲' : ' ▼') : ''; h.textContent = h.textContent.replace(/ [▲▼]$/, '') + (h.dataset.ord || ''); });
      if (salva) await scrivi('cassOrdinamento', { i, dir });
    };
    intest.forEach((h, i) => {
      h.style.cursor = 'pointer';
      h.addEventListener('click', async () => {
        const o = (await leggi('cassOrdinamento')) || {};
        applica(i, o.i === i ? -o.dir : 1, true);
      });
    });
    leggi('cassOrdinamento').then(o => { if (o && o.i < intest.length) applica(o.i, o.dir, false); });
  }

  function barraRisultati(t) {
    const righe = () => [...t.tBodies[0].rows];
    const barra = document.createElement('div');
    barra.style.cssText = 'margin:8px 0;display:flex;gap:8px;align-items:center;flex-wrap:wrap';
    const filtro = document.createElement('input');
    filtro.type = 'search';
    filtro.placeholder = 'Filtra l’elenco (testo in qualsiasi colonna)';
    filtro.style.cssText = 'padding:3px 6px;min-width:280px';
    const conta = document.createElement('span');
    const csv = document.createElement('button');
    csv.type = 'button';
    csv.textContent = 'Esporta CSV';
    const nuova = document.createElement('button');
    nuova.type = 'button';
    nuova.textContent = 'Modifica la ricerca';
    barra.append(filtro, conta, csv, nuova);
    t.parentNode.insertBefore(barra, t);

    const aggiorna = () => {
      const q = filtro.value.trim().toLowerCase();
      let v = 0;
      righe().forEach(r => { const ok = !q || r.textContent.toLowerCase().indexOf(q) >= 0; r.style.display = ok ? '' : 'none'; if (ok) v++; });
      conta.textContent = v + ' di ' + righe().length + ' ricorsi';
    };
    filtro.addEventListener('input', aggiorna);
    aggiorna();

    csv.addEventListener('click', () => {
      const celle = r => [...r.cells].map(c => '"' + c.textContent.trim().replace(/"/g, '""') + '"').join(';');
      const testo = [celle(t.tHead.rows[0])].concat(righe().filter(r => r.style.display !== 'none').map(celle)).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + testo], { type: 'text/csv;charset=utf-8' }));
      a.download = 'ricorsi_cassazione_' + new Date().toISOString().slice(0, 10) + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
    });

    const campi = document.getElementById('campiRicerca');
    if (campi) {
      campi.style.display = 'none';
      nuova.addEventListener('click', () => { campi.style.display = campi.style.display === 'none' ? '' : 'none'; });
    } else nuova.remove();
  }

  async function paginaRicorsi() {
    const eraAuto = ss.get('pstCassAuto') === '1';
    ss.del('pstCassAuto'); ss.del('pstCassPassi'); ss.del('pstCassRiparti'); ss.del('pstCassConfermato'); ss.del('pstCassTot'); ss.del('pstCassEsito');
    if (eraAuto) log('arrivato ai ricorsi');
    await impara();
    const campi = document.getElementById('campiRicerca');
    // pulsante di ricerca del registro aperto (penale: action:searchRicorsiCASSPE; per il civile si accetta qualsiasi action:searchRicorsi…)
    const SEL_CERCA = 'input[name^="action:search"]:not([name^="action:searchInit"]), button[name^="action:search"]:not([name^="action:searchInit"])';
    // la pagina ha più moduli (tre nel civile): il pulsante si cerca in tutta la pagina e il modulo è il suo
    const pulsante = (campi && campi.querySelector(SEL_CERCA)) || document.querySelector(SEL_CERCA);
    const form = (pulsante && pulsante.form) || (campi && campi.querySelector('form'));
    const chiaveCriteri = 'cassCriteri' + (regDaIndirizzo(location.pathname) === 'civile' ? '_CASSCI' : '');
    if (form) {
      form.addEventListener('submit', () => { scrivi(chiaveCriteri, criteriDaForm(form)); }, true);
      if (pulsante) pulsante.addEventListener('click', () => { scrivi(chiaveCriteri, criteriDaForm(form)); }, true);
    }

    // registro della pagina, dal nome del pulsante di ricerca (…CASSPE penale, …CASSCI civile)
    const regPagina = regDaIndirizzo(location.pathname) || (pulsante && /CASSCI$/.test(pulsante.name) ? 'civile' : 'penale');
    // errore del servizio di ricerca: se la pagina è stata aperta con l’indirizzo diretto, la sessione del portale può essere
    // ancora impostata su un altro registro. Si passa una volta dalla scelta completa (“Consulta”), che la imposta.
    const errWs = (() => {
      const m = /[^.\n]{0,120}web\s*-?\s*service[^.\n]{0,160}/i.exec((document.body && document.body.innerText) || '');
      return m ? m[0].replace(/\s+/g, ' ').trim() : '';
    })();
    if (errWs) {
      log('il portale segnala: ' + errWs);
      if (ss.get('pstCassDiretto') && !ss.get('pstCassViaScelta_' + regPagina)) {
        ss.set('pstCassViaScelta_' + regPagina, '1'); ss.del('pstCassDiretto');
        ss.set('pstCassAuto', '1'); ss.set('pstCassReg', regPagina);
        log('accesso diretto non accettato dal servizio di ricerca: rifaccio la scelta con “Consulta”');
        mostra('rifaccio la scelta del registro ' + regPagina);
        location.href = BASE + 'pst_2_9.wp';
        return;
      }
      fisso = true; mostra('errore del servizio di ricerca del portale: ' + errWs.slice(0, 120));
      return;
    }

    const t = document.getElementById('resultTable');
    if (t && t.tBodies[0] && t.tBodies[0].rows.length && !t.tBodies[0].querySelector('tr.empty')) {
      ordinamento(t);
      barraRisultati(t);
      try { pannelloRicorsi(t, regPagina); } catch (e) { log('pannello dei ricorsi non disponibile: ' + e.message); }
      return;
    }
    if (t && t.tBodies[0] && t.tBodies[0].querySelector('tr.empty')) { log('il portale non ha trovato ricorsi con questi criteri'); return; }
    if (!form) { if (eraAuto) ferma('pagina dei ricorsi senza modulo di ricerca né elenco', fotografia()); return; }
    // nessun elenco: ripristina gli ultimi criteri e avvia la ricerca
    const criteri = (await leggi(chiaveCriteri)) || {};
    for (const [nome, val] of Object.entries(criteri)) {
      const e = form.elements[nome];
      if (e && val && 'value' in e) e.value = val;
    }
    // una sola ricerca automatica ogni 10 secondi per registro, per non ripeterla in ciclo se il portale non restituisce ricorsi
    const kCerca = 'cassCerca_' + (pulsante ? pulsante.name : '');
    const ultima = Number(ss.get(kCerca) || 0);
    if (!pulsante) { log('pulsante di ricerca non trovato', fotografia()); return; }
    if (Date.now() - ultima > 10000) {
      ss.set(kCerca, String(Date.now()));
      // si attende che la pagina abbia finito di caricarsi e che i suoi script abbiano preparato il modulo
      if (document.readyState !== 'complete') await new Promise(r => window.addEventListener('load', r, { once: true }));
      await att(1500);
      log('avvio la ricerca (' + pulsante.name + ')' + (ss.get('pstCassDiretto') ? ', pagina aperta con l’indirizzo diretto' : ''));
      pulsante.click();
    }
  }


  // =====================================================================================================
  // Pannello dei ricorsi: elenco ordinabile e filtrabile, con i dati delle quattro schede della finestra
  // “Info Ricorso” (Provvedimento, Parti/Difensori, Udienze/Esito, Restituzione Atti) letti dal portale.
  // Le schede sono pagine del server (casspe_inforicorso.wp…): si leggono con richieste dello stesso browser.
  // =====================================================================================================
  const testoDi = e => (e ? e.textContent : '').replace(/\s+/g, ' ').trim();
  const dataIso = t => { const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(t || ''); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; };
  const oggiIso = () => new Date().toISOString().slice(0, 10);
  const el = (tag, css, testo) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (testo != null) e.textContent = testo; return e; };
  const btn = (testo, fn) => { const b = el('button', 'cursor:pointer;margin-right:6px', testo); b.type = 'button'; b.addEventListener('click', fn); return b; };

  // pagina scaricata: si decodifica con la codifica dichiarata dal server (il portale può usare ISO-8859-1)
  async function scaricaPagina(url) {
    const r = await fetch(url, { credentials: 'include', cache: 'no-store' });
    if (!r.ok) throw new Error('risposta ' + r.status);
    const buf = await r.arrayBuffer();
    let cs = (/charset=([\w-]+)/i.exec(r.headers.get('content-type') || '') || [])[1];
    if (!cs) { const t = new TextDecoder('latin1').decode(buf.slice(0, 2048)); cs = (/charset=["']?([\w-]+)/i.exec(t) || [])[1] || 'utf-8'; }
    let html; try { html = new TextDecoder(cs).decode(buf); } catch (e) { html = new TextDecoder('utf-8').decode(buf); }
    return { html, url: r.url || url };
  }
  // contenuto di una scheda: titoli h3, tabelle “campo: valore”, tabelle con intestazioni, testi (dispositivo)
  function analizzaScheda(html, base) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const ass = h => { try { return new URL(h, base).href; } catch (e) { return h; } };
    const schede = [...doc.querySelectorAll('#mainPopup .tabs li a, .tabs li a')].map(a => ({ nome: testoDi(a), href: ass(a.getAttribute('href') || ''), corrente: !!(a.closest('li') && a.closest('li').classList.contains('current')) }));
    const cont = doc.getElementById('popupContent') || doc.body;
    const sezioni = []; let titolo = '';
    const tabella = t => {
      if (t.classList.contains('serviziTable') || t.querySelector('thead th')) {
        const intest = [...t.querySelectorAll('thead th')].map(testoDi);
        const righe = [...t.querySelectorAll('tbody tr')].filter(r => !r.classList.contains('empty')).map(r => [...r.cells].map(testoDi));
        const vuota = t.querySelector('.noElementFound');
        sezioni.push({ tipo: 'tabella', titolo, intest, righe, nota: vuota ? testoDi(vuota) : '' });
        return;
      }
      const campi = [...t.querySelectorAll('tr')].filter(r => r.querySelector('th') && r.querySelector('td')).map(r => [testoDi(r.querySelector('th')), testoDi(r.querySelector('td'))]);
      if (campi.length) { sezioni.push({ tipo: 'campi', titolo, campi }); return; }
      const t2 = testoDi(t); if (t2) sezioni.push({ tipo: 'testo', titolo, testo: t2 });
    };
    // si visitano in ordine titoli, tabelle e paragrafi (il dispositivo è in un paragrafo “la Corte suddetta:” seguito dal testo)
    const giu = n => {
      for (const c of n.children) {
        if (/^H[1-4]$/.test(c.tagName)) titolo = testoDi(c);
        else if (c.tagName === 'TABLE') tabella(c);
        else if (c.tagName === 'P' && /corte suddetta/i.test(testoDi(c))) { titolo = testoDi(c).replace(/:$/, ''); }
        else if (c.tagName === 'TD' && testoDi(c)) sezioni.push({ tipo: 'testo', titolo, testo: testoDi(c) });
        else giu(c);
      }
    };
    giu(cont);
    return { intestazione: testoDi(doc.querySelector('#mainPopup h3')), schede, sezioni };
  }
  const campo = (info, re) => {
    for (const nome of Object.keys((info && info.schede) || {})) for (const s of info.schede[nome].sezioni || []) {
      if (s.tipo === 'campi') for (const [k, v] of s.campi) if (re.test(k)) return v;
    }
    return '';
  };
  const sezioneDi = (info, nomeScheda, re) => ((((info || {}).schede || {})[nomeScheda] || {}).sezioni || []).filter(s => re.test(s.titolo || ''));

  // lettura di un ricorso: la prima pagina (scheda Provvedimento) e poi le altre schede, una dopo l’altra
  async function leggiRicorso(r) {
    const p = await scaricaPagina(r.href);
    const a = analizzaScheda(p.html, p.url);
    const info = { ora: new Date().toISOString(), schede: {} };
    const nome0 = (a.schede.filter(s => s.corrente)[0] || a.schede[0] || { nome: 'Provvedimento' }).nome;
    info.schede[nome0] = { sezioni: a.sezioni };
    for (const s of a.schede) {
      if (s.nome === nome0 || !s.href) continue;
      await att(250);
      const q = await scaricaPagina(s.href);
      info.schede[s.nome] = { sezioni: analizzaScheda(q.html, q.url).sezioni };
    }
    info.ordine = a.schede.length ? a.schede.map(s => s.nome) : [nome0];
    return info;
  }

  // ---------- colonne ridimensionabili ----------
  // Si trascina il bordo destro di un’intestazione; le larghezze restano salvate. Doppio clic sul bordo: larghezze automatiche.
  function colonneRidimensionabili(tab, ids, leggiW, scriviW, ridisegna) {
    if (!document.getElementById('pstStileRidim')) {
      const st = document.createElement('style'); st.id = 'pstStileRidim';
      st.textContent = 'table.pstRidim{table-layout:fixed}table.pstRidim>thead>tr>th{box-sizing:border-box}' +
        'table.pstRidim>thead>tr>th,table.pstRidim>tbody>tr>td{overflow:hidden;text-overflow:ellipsis;overflow-wrap:anywhere}' +
        '.pstManiglia{position:absolute;top:0;right:0;width:7px;height:100%;cursor:col-resize;z-index:3;user-select:none}' +
        '.pstManiglia:hover,.pstManiglia.attiva{background:rgba(20,68,204,.35)}' +
        '.pstAvvolto{overflow-x:auto;max-width:100%}.pstAvvolto>table td{overflow-wrap:anywhere}';
      (document.head || document.documentElement).appendChild(st);
    }
    const th = tab.tHead && tab.tHead.rows[0] ? [].slice.call(tab.tHead.rows[0].cells) : [];
    if (tab.__larg0 == null) tab.__larg0 = tab.style.width || '';   // larghezza originale della tabella, per il ritorno alle larghezze automatiche
    // tutte le colonne hanno la larghezza fissata tranne l’ultima a destra, che occupa lo spazio che resta:
    // cambiando una colonna le altre non si muovono
    const ultima = th.length - 1;
    const applica = mappa => {
      if (!Object.keys(mappa).length) { tab.classList.remove('pstRidim'); th.forEach(c => { c.style.width = ''; }); tab.style.width = tab.__larg0; tab.style.minWidth = ''; return; }
      tab.classList.add('pstRidim');
      let somma = 0;
      th.forEach((c, i) => { const w = i < ultima ? mappa[ids[i]] : 0; if (w > 0) { c.style.width = w + 'px'; somma += w; } else c.style.width = ''; });
      tab.style.width = '100%'; tab.style.minWidth = (somma + 120) + 'px';
    };
    applica(leggiW() || {});
    th.forEach((c, i) => {
      [].slice.call(c.querySelectorAll('.pstManiglia')).forEach(x => x.remove());
      if (!ids[i] || i === ultima) return;
      // riferimento per la maniglia: la tabella può non essere ancora nella pagina, quindi si guarda lo stile scritto sull’intestazione
      if (!/sticky|absolute|fixed|relative/.test(c.style.position)) c.style.position = 'relative';
      const m = document.createElement('div'); m.className = 'pstManiglia';
      m.title = 'Trascina per allargare o stringere la colonna · doppio clic: larghezze automatiche';
      m.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); });
      m.addEventListener('dblclick', e => { e.stopPropagation(); e.preventDefault(); scriviW(null); applica({}); if (ridisegna) ridisegna(); });
      m.addEventListener('mousedown', e => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        // al primo trascinamento si fissano le larghezze attuali di tutte le colonne, poi cambia solo quella trascinata
        const mappa = {};
        th.forEach((x, j) => { if (ids[j] && j < ultima) mappa[ids[j]] = Math.round(x.getBoundingClientRect().width); });
        applica(mappa);
        const x0 = e.clientX, w0 = mappa[ids[i]];
        m.classList.add('attiva');
        const muovi = ev => { mappa[ids[i]] = Math.max(36, Math.round(w0 + ev.clientX - x0)); applica(mappa); };
        const blocca = ev => { ev.stopPropagation(); ev.preventDefault(); };
        const fine = () => {
          document.removeEventListener('mousemove', muovi, true); document.removeEventListener('mouseup', fine, true);
          m.classList.remove('attiva'); scriviW(mappa);
          // il clic che segue il rilascio non deve cambiare l’ordinamento
          document.addEventListener('click', blocca, true); setTimeout(() => document.removeEventListener('click', blocca, true), 0);
        };
        document.addEventListener('mousemove', muovi, true); document.addEventListener('mouseup', fine, true);
      });
      c.appendChild(m);
    });
  }
  function pannelloRicorsi(t, reg) {
    const intest = [...t.tHead.rows[0].cells].map(c => testoDi(c).replace(/ [▲▼]$/, ''));
    const righeOrig = [...t.tBodies[0].rows].filter(r => !r.classList.contains('empty') && r.cells.length >= intest.length);
    if (!righeOrig.length) return;
    const K = 'cassRicorsi_' + reg;
    const iNum = intest.findIndex(h => /^numero/i.test(h));
    const elenco = righeOrig.map(r => {
      const a = r.cells[Math.max(iNum, 0)].querySelector('a');
      const o = {}; intest.forEach((h, i) => { o[h] = testoDi(r.cells[i]); });
      return { chiave: o[intest[Math.max(iNum, 0)]], href: a ? a.href : '', lista: o };
    });
    let mem = {}, visti = {}, aperto = false, vista = { tipo: 'elenco' }, inCorso = false;
    let ord = { c: 'udienza', d: 1 }, filtro = '';
    const salva = () => scrivi(K, mem);

    const box = el('div', 'position:fixed;inset:0;z-index:2147483645;background:#fff;display:none;flex-direction:column;font:13px sans-serif;color:#1d2433');
    const testa = el('div', 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 10px;border-bottom:1px solid #ccd');
    const corpo = el('div', 'flex:1;overflow:auto;padding:8px 10px');
    const msg = el('span', 'color:#a33');
    box.append(testa, corpo); document.body.appendChild(box);

    const L = r => mem[r.chiave] || {};
    const valL = (r, re) => { const k = Object.keys(r.lista).filter(h => re.test(h))[0]; return k ? r.lista[k] : ''; };
    const COL = [
      ['numero', 'Ricorso', r => { const m = /(\d+)\/(\d{4})/.exec(r.chiave); return m ? Number(m[2]) * 1e7 + Number(m[1]) : 0; }],
      ['iscr', reg === 'civile' ? 'Deposito' : 'Iscrizione', r => dataIso(valL(r, /^data (iscrizione|deposito)/i))],
      ['ricorrente', 'Ricorrente', r => valL(r, /ricorrente/i).toLowerCase()],
      ['sezione', 'Sezione', r => valL(r, /sezione/i).toLowerCase()],
      ['udienza', 'Udienza', r => dataIso(valL(r, /data udienza/i)) || '9999'],
      ['stato', 'Stato ed esito', r => campo(L(r).info, /stato del ricorso/i).toLowerCase()],
      ['impugnato', 'Provvedimento impugnato', r => (valL(r, /autorit/i) + ' ' + valL(r, /luogo/i)).toLowerCase()],
      ['parti', 'Parti e difensori', r => '']
    ];
    if (reg === 'civile') COL.splice(4, 0, ['materia', 'Materia', r => valL(r, /materia/i).toLowerCase()]);

    function cella(r, c) {
      const d = el('td', 'padding:4px 6px;vertical-align:top;border-top:1px solid #e3e3ea');
      const info = L(r).info;
      const riga = (t, css) => d.appendChild(el('div', css || '', t));
      switch (c[0]) {
        case 'numero': {
          const a = el('a', 'color:#14c;font-weight:600;cursor:pointer;white-space:nowrap', r.chiave); a.href = '#';
          a.addEventListener('click', e => { e.preventDefault(); apriScheda(r); });
          d.appendChild(a);
          if (!visti[r.chiave]) d.appendChild(el('div', 'color:#1d7a3a;font-size:11px;font-weight:600', 'nuovo'));
          break;
        }
        case 'iscr': d.style.whiteSpace = 'nowrap'; riga(valL(r, /^data (iscrizione|deposito)/i)); break;
        case 'ricorrente': riga(valL(r, /ricorrente/i)); break;
        case 'sezione': riga(valL(r, /sezione/i)); break;
        case 'materia': riga(valL(r, /materia/i)); break;
        case 'udienza': {
          const du = valL(r, /data udienza/i), iso = dataIso(du);
          d.style.whiteSpace = 'nowrap';
          if (du) {
            const giorni = (new Date(iso) - new Date(oggiIso())) / 864e5;
            riga(du, giorni >= 0 && giorni < 7 ? 'color:#b3261e;font-weight:700' : giorni >= 0 ? 'font-weight:600' : 'color:#667');
          }
          const tu = valL(r, /tipo udienza/i); if (tu) riga(tu, 'color:#556;font-size:12px;white-space:normal');
          break;
        }
        case 'stato': {
          if (!info) { riga('da leggere', 'color:#aab'); break; }
          const st = campo(info, /stato del ricorso/i), tp = campo(info, /tipo provvedimento/i), rg = campo(info, /racc/i), dd = sezioneDi(info, 'Udienze/Esito', /udienza/i).length ? campo({ schede: { x: info.schede['Udienze/Esito'] } }, /data deposito/i) : '';
          if (st) riga(st, 'font-weight:600');
          if (tp) riga(tp + (rg ? ' n. ' + rg : '') + (dd ? ' dep. ' + dd : ''), 'font-size:12px');
          const disp = ((info.schede['Udienze/Esito'] || {}).sezioni || []).filter(s => s.tipo === 'testo').map(s => s.testo).join(' ');
          if (disp) { const x = riga(disp.length > 140 ? disp.slice(0, 140) + '…' : disp, 'font-size:12px;color:#334;margin-top:2px'); x.title = disp; }
          break;
        }
        case 'impugnato': {
          const pi = info ? sezioneDi(info, 'Provvedimento', /impugnato/i)[0] : null;
          const v = k => pi ? ((pi.campi || []).filter(c2 => k.test(c2[0]))[0] || [])[1] || '' : '';
          riga([valL(r, /autorit/i), valL(r, /luogo/i)].filter(Boolean).join(' · '));
          if (pi) riga([v(/^tipo/i), v(/^numero/i) && 'n. ' + v(/^numero/i), v(/data/i) && 'del ' + v(/data/i)].filter(Boolean).join(' '), 'font-size:12px;color:#445');
          break;
        }
        case 'parti': {
          const tb = info ? ((info.schede['Parti/Difensori'] || {}).sezioni || []).filter(s => s.tipo === 'tabella')[0] : null;
          if (!tb) { if (info) riga('—', 'color:#aab'); break; }
          tb.righe.forEach((rr, i) => { const x = riga(rr[0], 'font-weight:600' + (i ? ';margin-top:6px' : '')); if (rr[1]) riga('difensore: ' + rr[1], 'font-size:12px;color:#445'); });
          break;
        }
      }
      return d;
    }

    function disegnaElenco() {
      testa.innerHTML = '';
      const f = el('input', 'padding:3px 6px;min-width:240px'); f.type = 'search'; f.placeholder = 'Cerca in tutte le colonne'; f.value = filtro;
      f.addEventListener('input', () => { filtro = f.value; disegnaCorpo(); });
      testa.append(el('strong', '', 'Ricorsi in Cassazione · ' + reg), f,
        btn(inCorso ? 'Interrompi' : 'Leggi i dettagli', leggiTutti),
        btn('Segna tutti come visti', () => { elenco.forEach(r => { visti[r.chiave] = 1; }); scrivi(K + '_visti', visti); disegnaCorpo(); }),
        btn('Esporta CSV', csv), btn('Chiudi', chiudi), msg);
      disegnaCorpo();
    }
    function righeVisibili() {
      const q = filtro.trim().toLowerCase();
      const col = COL.filter(c => c[0] === ord.c)[0] || COL[0];
      return elenco.filter(r => !q || (Object.values(r.lista).join(' ') + ' ' + JSON.stringify(L(r).info || '')).toLowerCase().indexOf(q) >= 0)
        .sort((a, b) => { const x = col[2](a), y = col[2](b); return (x < y ? -1 : x > y ? 1 : 0) * ord.d; });
    }
    function disegnaCorpo() {
      if (vista.tipo !== 'elenco') return;
      corpo.innerHTML = '';
      const v = righeVisibili();
      const letti = elenco.filter(r => L(r).info).length;
      corpo.appendChild(el('div', 'color:#667;font-size:12px;margin-bottom:6px', v.length + ' di ' + elenco.length + ' ricorsi · dettagli letti: ' + letti + ' · clic sul numero per la scheda, sulle intestazioni per ordinare'));
      const tab = el('table', 'border-collapse:collapse;width:100%');
      const th = tab.createTHead().insertRow();
      for (const c of COL) {
        const h = el('th', 'text-align:left;padding:4px 6px;border-bottom:2px solid #889;position:sticky;top:0;background:#fff;cursor:pointer;white-space:nowrap', c[1] + (ord.c === c[0] ? (ord.d > 0 ? ' ▲' : ' ▼') : ''));
        h.addEventListener('click', () => { ord = { c: c[0], d: ord.c === c[0] ? -ord.d : 1 }; scrivi('cassOrdPannello', ord); disegnaCorpo(); });
        th.appendChild(h);
      }
      // larghezze delle colonne salvate per registro (penale e civile hanno colonne diverse)
      const KW = 'pstExt_cassLarghezze_' + reg;
      try { colonneRidimensionabili(tab, COL.map(c => c[0]),
        () => { try { const x = localStorage.getItem(KW); return x ? JSON.parse(x) : null; } catch (e) { return null; } },
        w => { try { if (w) localStorage.setItem(KW, JSON.stringify(w)); else localStorage.removeItem(KW); } catch (e) {} },
        disegnaCorpo); } catch (e) { log('colonne ridimensionabili non disponibili: ' + (e && e.stack || e)); }
      const tb = tab.createTBody();
      v.forEach((r, i) => { const tr = tb.insertRow(); if (i % 2) tr.style.background = '#f6f7fb'; COL.forEach(c => tr.appendChild(cella(r, c))); });
      corpo.appendChild(tab);
    }

    function disegnaSezioni(dest, sezioni) {
      if (!sezioni || !sezioni.length) { dest.appendChild(el('div', 'color:#667', 'Nessun dato.')); return; }
      for (const s of sezioni) {
        if (s.titolo) dest.appendChild(el('div', 'font-weight:700;margin:12px 0 4px', s.titolo));
        if (s.tipo === 'campi') {
          // legenda e valore vicini: la colonna delle legende è larga quanto la legenda più lunga, fino a 240 px (oltre va a capo)
          const g = el('div', 'display:grid;grid-template-columns:fit-content(240px) minmax(0,1fr);gap:3px 10px;align-items:baseline');
          s.campi.forEach(([k, v]) => { g.appendChild(el('div', 'color:#556;font-weight:600', k)); g.appendChild(el('div', 'overflow-wrap:anywhere', v)); });
          dest.appendChild(g);
        } else if (s.tipo === 'tabella') {
          if (!s.righe.length) { dest.appendChild(el('div', 'color:#667', s.nota || 'Nessun elemento.')); continue; }
          const t2 = el('table', 'border-collapse:collapse;width:100%');
          const h = t2.createTHead().insertRow(); s.intest.forEach(x => h.appendChild(el('th', 'text-align:left;padding:3px 10px 3px 0;border-bottom:1px solid #99a', x)));
          const b = t2.createTBody(); s.righe.forEach(rr => { const tr = b.insertRow(); rr.forEach(x => tr.appendChild(el('td', 'padding:3px 10px 3px 0;border-bottom:1px solid #e3e3ea;vertical-align:top', x))); });
          const avv = el('div'); avv.className = 'pstAvvolto'; avv.appendChild(t2); dest.appendChild(avv);
          // larghezze salvate per scheda e titolo della tabella, comuni a tutti i ricorsi
          const tipoT = (vista.sch || '') + ' · ' + (s.titolo || '');
          const KS = 'pstExt_cassLargSchede';
          const tutteL = () => { try { const x = localStorage.getItem(KS); return x ? JSON.parse(x) : {}; } catch (e) { return {}; } };
          try {
            colonneRidimensionabili(t2, s.intest.slice(), () => tutteL()[tipoT] || null, w => {
              const o = tutteL(); if (w) o[tipoT] = Object.assign({}, o[tipoT] || {}, w); else delete o[tipoT];
              try { localStorage.setItem(KS, JSON.stringify(o)); } catch (e) {}
            });
          } catch (e) { log('colonne ridimensionabili non disponibili nella scheda: ' + (e && e.stack || e)); }
        } else dest.appendChild(el('div', 'white-space:pre-wrap;max-width:900px', s.testo));
      }
    }
    async function apriScheda(r, sch) {
      vista = { tipo: 'scheda', chiave: r.chiave, sch: sch || 'Provvedimento' };
      testa.innerHTML = '';
      testa.append(btn('← Elenco', () => { vista = { tipo: 'elenco' }; disegnaElenco(); }), el('strong', '', 'Ricorso ' + r.chiave + ' · ' + reg),
        btn('Rileggi', async () => { await leggiUno(r); apriScheda(r, vista.sch); }),
        btn('Apri la finestra originale', () => window.open(r.href, 'pstInfoRicorso', 'width=900,height=700,scrollbars=yes')), btn('Chiudi', chiudi), msg);
      visti[r.chiave] = 1; scrivi(K + '_visti', visti);
      corpo.innerHTML = '';
      if (!L(r).info) { corpo.appendChild(el('div', 'color:#556', 'Lettura delle schede dal portale…')); await leggiUno(r); if (vista.chiave !== r.chiave) return; }
      const info = L(r).info;
      corpo.innerHTML = '';
      const dati = el('div', 'margin-bottom:10px;color:#334');
      Object.keys(r.lista).forEach(k => { if (r.lista[k]) dati.appendChild(el('span', 'margin-right:16px', k + ': ' + r.lista[k])); });
      corpo.appendChild(dati);
      if (!info) { corpo.appendChild(el('div', 'color:#a33', 'Schede non lette: ' + (L(r).errore || 'errore sconosciuto'))); return; }
      const nomi = info.ordine || Object.keys(info.schede);
      const tabs = el('div', 'display:flex;gap:4px;border-bottom:1px solid #ccd;margin-bottom:8px');
      nomi.forEach(n => { const b = btn(n, () => apriScheda(r, n)); b.style.cssText += ';border:1px solid #ccd;border-bottom:none;padding:5px 12px;background:' + (n === vista.sch ? '#e8ecf7;font-weight:700' : '#fff'); tabs.appendChild(b); });
      corpo.appendChild(tabs);
      const dest = el('div'); corpo.appendChild(dest);
      disegnaSezioni(dest, (info.schede[vista.sch] || info.schede[nomi[0]] || {}).sezioni);
      corpo.appendChild(el('div', 'color:#889;font-size:11px;margin-top:14px', 'Letto il ' + new Date(info.ora).toLocaleString('it-IT')));
    }
    async function leggiUno(r) {
      if (!r.href) return;
      try { mem[r.chiave] = { info: await leggiRicorso(r) }; msg.textContent = ''; }
      catch (e) { mem[r.chiave] = Object.assign({}, mem[r.chiave], { errore: e.message }); msg.textContent = 'Ricorso ' + r.chiave + ': ' + e.message; }
      await salva();
    }
    async function leggiTutti() {
      if (inCorso) { inCorso = false; return; }
      inCorso = true; disegnaElenco();
      let n = 0;
      for (const r of elenco) {
        if (!inCorso) break;
        msg.style.color = '#556'; msg.textContent = 'Lettura ' + (++n) + ' di ' + elenco.length + '…';
        await leggiUno(r); disegnaCorpo(); await att(300);
      }
      const fermato = !inCorso; inCorso = false;
      msg.textContent = (fermato ? 'Interrotto. ' : '') + 'Dettagli letti: ' + elenco.filter(r => L(r).info).length + ' di ' + elenco.length;
      disegnaElenco();
    }
    function csv() {
      const e = x => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"';
      const extra = ['Stato del ricorso', 'Tipo provvedimento', 'Numero racc. generale', 'Esito', 'Provvedimento impugnato', 'Parti e difensori'];
      const righe = [intest.concat(extra).map(e).join(';')].concat(righeVisibili().map(r => {
        const info = L(r).info;
        const disp = info ? ((info.schede['Udienze/Esito'] || {}).sezioni || []).filter(s => s.tipo === 'testo').map(s => s.testo).join(' ') : '';
        const pi = info ? sezioneDi(info, 'Provvedimento', /impugnato/i)[0] : null;
        const pt = info ? ((info.schede['Parti/Difensori'] || {}).sezioni || []).filter(s => s.tipo === 'tabella')[0] : null;
        return intest.map(h => e(r.lista[h])).concat([campo(info, /stato del ricorso/i), campo(info, /tipo provvedimento/i), campo(info, /racc/i), disp,
          pi ? pi.campi.map(c2 => c2[0] + ': ' + c2[1]).join('; ') : '', pt ? pt.righe.map(x => x[0] + (x[1] ? ' (difensore: ' + x[1] + ')' : '')).join('\n') : ''].map(e)).join(';');
      }));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + righe.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      a.download = 'ricorsi_cassazione_' + reg + '_' + new Date().toISOString().slice(0, 10) + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
    }
    // stato del pannello per la diagnostica: visibilità, dimensioni, righe disegnate, elemento in primo piano al centro dello schermo
    function statoPannello(quando) {
      try {
        const r = box.getBoundingClientRect(), cs = getComputedStyle(box);
        const c = document.elementFromPoint ? document.elementFromPoint(Math.round(innerWidth / 2), Math.round(innerHeight / 2)) : null;
        const desc = e => e ? e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.split(/\s+/).slice(0, 2).join('.') : '') : 'nessuno';
        log('pannello ' + quando + ': display ' + cs.display + ', ' + Math.round(r.width) + '×' + Math.round(r.height) + ' px, z-index ' + cs.zIndex + ', righe disegnate ' + corpo.querySelectorAll('tbody tr').length +
          ' di ' + elenco.length + ', vista ' + vista.tipo + ', nel documento ' + document.documentElement.contains(box) + ', al centro: ' + desc(c) + (c && box.contains(c) ? ' (dentro il pannello)' : ' (fuori dal pannello)'));
      } catch (e) { log('stato del pannello non leggibile: ' + e.message); }
    }
    function apri() {
      try {
        aperto = true; box.style.display = 'flex'; scrivi('cassPannello', true);
        const p = vista.tipo === 'elenco' ? disegnaElenco() : apriScheda(elenco.filter(r => r.chiave === vista.chiave)[0] || elenco[0], vista.sch);
        if (p && p.catch) p.catch(errore);
        setTimeout(() => statoPannello('aperto'), 300);
      } catch (e) { errore(e); }
    }
    function chiudi() { log('pannello chiuso'); aperto = false; box.style.display = 'none'; scrivi('cassPannello', false); }

    // pulsante per riaprire il pannello, accanto alla barra sopra la tabella originale
    const riapri = btn('Vista elenco', apri); riapri.style.cssText += ';font-weight:600';
    t.parentNode.insertBefore(riapri, t);
    log('elenco dei ricorsi (' + reg + '): ' + elenco.length + ' righe, pannello preparato');
    Promise.all([leggi(K), leggi(K + '_visti'), leggi('cassOrdPannello'), leggi('cassPannello')]).then(([m, v, o, ap]) => {
      log('preferenze lette: ricorsi con dettagli in memoria ' + Object.keys(m || {}).length);
      mem = m || {}; visti = v || {}; if (o && o.c) ord = o;
      // prima volta: i ricorsi già presenti non sono “nuovi”
      if (!v) { elenco.forEach(r => { visti[r.chiave] = 1; }); scrivi(K + '_visti', visti); }
      // l’elenco si apre sempre all’arrivo dei risultati, anche se l’ultima volta il pannello era stato chiuso
      apri();
    }).catch(errore);
  }

  // un errore dello script si mostra in un riquadro semplice, così non passa inosservato
  const errore = e => {
    try { log('ERRORE dello script: ' + (e && e.message || e) + (e && e.stack ? ' · ' + String(e.stack).split('\n').slice(0, 4).join(' | ') : '')); } catch (e2) {}
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:8px;top:8px;z-index:2147483647;background:#fde;border:1px solid #c66;padding:6px 10px;font:12px sans-serif;color:#222';
    d.textContent = 'PST assistente · errore nello script della Cassazione: ' + (e && e.message || e) + ' · usa “Diagnostica Cassazione” nella barra';
    (document.body || document.documentElement).appendChild(d);
  };
  try {
    const p = /pst_2_9\.wp$/.test(percorso) ? paginaScelta() : /pst_2_9_\d_1\.wp$/.test(percorso) ? paginaNotifiche() : /pst_2_9_\d_2\.wp$/.test(percorso) ? paginaRicorsi() : null;
    if (p && p.catch) p.catch(errore);
  } catch (e) { errore(e); }
})();
