(() => {
  if (window.top !== window || window.__pstBarra) return;
  window.__pstBarra = true;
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
  const BASE = 'https://servizipst.giustizia.it/PST/';
  const ss = {
    get: k => { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) {} },
    del: k => { try { sessionStorage.removeItem(k); } catch (e) {} }
  };

  // la scelta di ufficio, registro e ruolo si rifà a ogni accesso: la esegue lo script nella pagina di scelta
  // Cassazione: indirizzo diretto dell’elenco ricorsi del registro scelto. Se non è ancora noto lo si compone con i valori delle voci
  // registrati in una scelta precedente; in mancanza (o se il portale non lo accetta) si fa la scelta automatica.
  function vaiCassazione(reg) {
    reg = reg === 'civile' ? 'civile' : 'penale';
    ss.set('pstCassAuto', '1'); ss.set('pstCassReg', reg);
    ['pstCassPassi', 'pstCassRiparti', 'pstCassTot', 'pstCassConfermato', 'pstCassEsito', 'pstCassLog'].forEach(ss.del);
    const leggiLS = k => { try { return JSON.parse(localStorage.getItem('pstExt_' + k)); } catch (e) { return null; } };
    // penale: pagina pst_2_9_1_2; civile: pst_2_9_2_2. Un indirizzo con la pagina dell’altro registro (come quello salvato dalla 0.9.16) si scarta.
    const PAG = { penale: 'pst_2_9_1_2.wp', civile: 'pst_2_9_2_2.wp' };
    const valido = u => typeof u === 'string' && u.indexOf(PAG[reg] + '?') >= 0 && /registroRicerca=/.test(u);
    let u = leggiLS('cassUrl_' + reg);
    if (!valido(u) && reg === 'penale') u = leggiLS('cassUrl');
    if (!valido(u)) {
      const voci = leggiLS('cassVoci') || {}, reg2 = voci.registro || {};
      const val = reg2[Object.keys(reg2).filter(t => reg === 'civile' ? /civil/.test(t) : /penal/.test(t))[0]];
      const altro = leggiLS('cassUrl_' + (reg === 'civile' ? 'penale' : 'civile')) || leggiLS('cassUrl');
      if (val && typeof altro === 'string' && /pst_2_9_\d_2\.wp\?/.test(altro)) {
        try { const x = new URL(altro); x.searchParams.set('registroRicerca', val); x.pathname = x.pathname.replace(/pst_2_9_\d_2\.wp$/, PAG[reg]); u = x.href; } catch (e) { u = null; }
      } else if (val && voci.ufficio && voci.ruolo) {
        const uf = voci.ufficio[Object.keys(voci.ufficio).filter(t => /cassazione/.test(t))[0]], ru = voci.ruolo[Object.keys(voci.ruolo).filter(t => /^avvocat/.test(t))[0]];
        if (uf && ru) u = BASE + 'it/' + PAG[reg] + '?ufficioRicerca=' + encodeURIComponent(uf) + '&registroRicerca=' + encodeURIComponent(val) + '&ruoloRicerca=' + encodeURIComponent(ru);
      }
    }
    if (valido(u)) ss.set('pstCassDiretto', reg); else ss.del('pstCassDiretto');
    location.href = valido(u) ? u : BASE + 'it/pst_2_9.wp';
  }


  // Il PDP è un’applicazione a pagina unica: si entra dalla home e poi si usa il suo menu.
  function cliccaMenuPdp(fine) {
    let n = 0;
    const t = setInterval(() => {
      const a = document.querySelector('a[href$="' + fine + '"]');
      if (a) { clearInterval(t); a.click(); }
      else if (++n > 80) clearInterval(t);
    }, 250);
  }
  function vaiPdp(fine) {
    if (location.pathname.indexOf('/PST/PAVVP/') === 0) { cliccaMenuPdp(fine); return; }
    ss.set('pstPdpDopo', fine);
    location.href = BASE + 'PAVVP/home';
  }
  // “PDP: procedimenti” e “PDP: depositi” aprono le pagine dell’estensione: subito se il PDP è già aperto,
  // altrimenti dopo l’ingresso dalla home (pdp.js legge pstPdpApri all’avvio)
  function apriPdp(v) {
    if (location.pathname.indexOf('/PST/PAVVP/') === 0) { window.dispatchEvent(new CustomEvent('pstPdpApri', { detail: v })); return; }
    ss.set('pstPdpApri', v);
    location.href = BASE + 'PAVVP/home';
  }
  if (location.pathname === '/PST/PAVVP/home' && ss.get('pstPdpDopo')) {
    const fine = ss.get('pstPdpDopo');
    ss.del('pstPdpDopo');
    cliccaMenuPdp(fine);
  }

  try { localStorage.removeItem('pstRete'); } catch (e) {}   // indicatore del vecchio strumento di registrazione, tolto nella 0.10.0
  const voci = [
    ['Cassazione penale', () => vaiCassazione('penale')],
    ['Cassazione civile', () => vaiCassazione('civile')],
    ['PDP: procedimenti', () => apriPdp('elenco')],
    ['PDP: depositi', () => apriPdp('depositi')]
  ];

  // Diagnostica della Cassazione: indipendente da cassazione.js, così funziona anche se quello script non parte
  function diagnosticaCassazione() {
    const chiavi = n => { try { return [...new URLSearchParams(n).keys()].join('&'); } catch (e) { return ''; } };
    const rel = u => { try { const x = new URL(u, location.href); return x.host + x.pathname + (x.search ? '?' + chiavi(x.search) : ''); } catch (e) { return String(u).slice(0, 80); } };
    let log = []; try { log = JSON.parse(ss.get('pstCassLog') || '[]'); } catch (e) {}
    const stato = {}; for (const k of ['pstCassAuto', 'pstCassPassi', 'pstCassTot', 'pstCassRiparti', 'pstCassConfermato', 'pstCassEsito']) stato[k] = ss.get(k);
    let url = null; try { url = JSON.parse(localStorage.getItem('pstExt_cassUrl')); } catch (e) {}
    const foto = {
      pagina: rel(location.href), titolo: document.title,
      scriptCassazione: window.__pstCass ? 'attivo (' + window.__pstCass + ')' : 'NON attivo in questa pagina',
      riquadroGiallo: document.getElementById('pstBanda') ? 'presente' : 'assente',
      riquadriInterni: [...document.querySelectorAll('iframe, frame')].map(f => rel(f.getAttribute('src') || '(senza indirizzo)')),
      tendine: [...document.querySelectorAll('select')].map(s => (s.id || s.name) + ' = «' + (s.options[s.selectedIndex] ? s.options[s.selectedIndex].textContent.trim() : '') + '» su ' + s.options.length + ' voci: ' + [...s.options].slice(0, 12).map(o => o.textContent.trim()).join(' / ')),
      pulsanti: [...document.querySelectorAll('input[type="submit"], input[type="button"], button')].filter(b => !bar.contains(b)).map(b => (b.name || b.id || '') + '=' + (b.value || b.textContent || '').trim().slice(0, 40)).slice(0, 20),
      moduli: [...document.forms].map(m => (m.method || 'get') + ' ' + rel(m.getAttribute('action') || '')),
      collegamenti: [...document.querySelectorAll('a[href*="pst_2_9"]')].map(a => rel(a.href) + ' «' + a.textContent.trim().slice(0, 30) + '»').slice(0, 15),
      messaggi: [...document.querySelectorAll('.portlet-msg-error, .portlet-msg-alert, .portlet-msg-info, .alert, .error, .errore, .errorMessage, .actionError, .actionMessage, [role="alert"]')].map(e => e.textContent.replace(/\s+/g, ' ').trim().slice(0, 200)).filter(Boolean).slice(0, 5),
      memoria: stato, indirizzoRicorsiImparato: url ? rel(url) : null
    };
    const testo = 'PST assistente v' + (window.__pstVersione || '?') + ' · diagnostica Cassazione · ' + new Date().toLocaleString('it-IT') + '\n\n' +
      (log.length ? log.map(v => v.ora + ' [' + v.pag + '] ' + v.t + (v.x ? '\n    ' + JSON.stringify(v.x) : '')).join('\n') : '(registro dei passaggi vuoto)') +
      '\n\n' + JSON.stringify(foto, null, 1);
    let p = document.getElementById('pstDiagCass'); if (p && p.parentNode) p.parentNode.removeChild(p);
    p = document.createElement('div'); p.id = 'pstDiagCass';
    p.style.cssText = 'position:fixed;left:8px;right:8px;bottom:44px;max-height:60vh;z-index:2147483647;background:#fffbe6;border:1px solid #d9c36b;box-shadow:0 3px 14px rgba(0,0,0,.3);padding:8px;font:12px sans-serif;display:flex;flex-direction:column;gap:6px';
    const ta = document.createElement('textarea'); ta.value = testo; ta.readOnly = true; ta.style.cssText = 'width:100%;height:40vh;font:11px monospace';
    const az = document.createElement('div'); az.style.cssText = 'display:flex;gap:6px';
    const c = document.createElement('button'); c.type = 'button'; c.textContent = 'Copia negli appunti';
    c.addEventListener('click', async () => { let ok = false; try { await navigator.clipboard.writeText(testo); ok = true; } catch (e) { ta.select(); try { ok = document.execCommand('copy'); } catch (e2) {} } c.textContent = ok ? 'Copiata' : 'Seleziona il testo e copialo a mano'; });
    const d = document.createElement('button'); d.type = 'button'; d.textContent = 'Scarica come file';
    d.addEventListener('click', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([testo], { type: 'text/plain;charset=utf-8' })); a.download = 'diagnostica_cassazione_' + Date.now() + '.txt'; (document.body || document.documentElement).appendChild(a); a.click(); a.parentNode.removeChild(a); });
    const x = document.createElement('button'); x.type = 'button'; x.textContent = 'Chiudi'; x.addEventListener('click', () => p.parentNode && p.parentNode.removeChild(p));
    az.appendChild(c); az.appendChild(d); az.appendChild(x); p.appendChild(az); p.appendChild(ta);
    (document.body || document.documentElement).appendChild(p);
  }
  // il pulsante “Diagnostica Cassazione” è stato tolto nella 0.11.2; la funzione resta per un eventuale ripristino

  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;left:50%;bottom:6px;transform:translateX(-50%);z-index:2147483646;' +
    'display:flex;gap:4px;padding:3px 6px;background:rgba(30,40,60,.85);border-radius:6px;font:12px sans-serif';
  for (const [testo, fn] of voci) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = testo;
    b.style.cssText = 'font:12px sans-serif;padding:3px 8px;cursor:pointer;border:0;border-radius:4px;background:#e8eef7';
    // un errore si legge sul pulsante stesso, invece di non vedere nulla
    b.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); try { const r = fn(); if (r && r.catch) r.catch(e => { b.textContent = testo + ' · errore: ' + (e && e.message || e); }); } catch (e) { b.textContent = testo + ' · errore: ' + (e && e.message || e); } });
    bar.appendChild(b);
  }
  const ver = document.createElement('span');
  ver.textContent = 'v' + (window.__pstVersione || '?');
  ver.title = 'Versione degli script dell’estensione PST assistente';
  ver.style.cssText = 'color:#c9d3e6;align-self:center;padding:0 4px;font:11px sans-serif';
  bar.appendChild(ver);
  // versione di prova, copyright e informativa privacy
  const info = document.createElement('span');
  info.style.cssText = 'color:#c9d3e6;align-self:center;padding:0 4px;font:11px sans-serif';
  info.title = 'Versione di prova, non collegata al Ministero della Giustizia';
  const link = (testo, url) => { const a = document.createElement('a'); a.textContent = testo; a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.style.cssText = 'color:#c9d3e6;text-decoration:underline'; return a; };
  info.append('prova · © 2026 ', link('studiosilvestro.it', 'https://studiosilvestro.it'), ' · ', link('privacy', 'https://github.com/giasone70/pst-assistente-rilasci/blob/main/PRIVACY.md'));
  bar.appendChild(info);
  document.body.appendChild(bar);
})();
