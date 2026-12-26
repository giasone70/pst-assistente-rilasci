// Elenco locale dei procedimenti del PDP: raccoglie le risposte che l’applicazione già riceve
// e le mostra in un pannello ricercabile, raggiungibile anche dal dettaglio di un procedimento.
(() => {
  if (window.__pstPdp) return;
  window.__pstPdp = true;
  const API = '/PST/PAVVP/consultazioni/_ws/api/fascicoli/autorizzati';
  const PERC = '/PST/PAVVP/consultazioni/';
  const RX_LISTA = /\/_ws\/api\/fascicoli\/[a-z-]*(autorizzati|definiti)[a-z-]*$/i;
  const arch = s => ({
    get: k => { try { return JSON.parse(s.getItem(k)); } catch (e) { return null; } },
    set: (k, v) => { try { s.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del: k => { try { s.removeItem(k); } catch (e) {} }
  });
  const LS = arch(localStorage);     // solo preferenze e modelli di richiesta, senza dati dei procedimenti
  const SS = arch(sessionStorage);   // elenco dei procedimenti: scompare alla chiusura della scheda

  let pannello = null, aperto = false, btnApri = null;
  // l’elenco sta anche in memoria: il portale potrebbe svuotare sessionStorage
  const MEM = window.__pstPdpMem = window.__pstPdpMem || { el: null };
  MEM.sez = MEM.sez || SS.get('pstPdpSez') || {};   // sezioni lette dal portale: { idProcedimento: { stato: {ora, voci}, depositi: {...} } }
  let vista = SS.get('pstPdpVista') || { tipo: 'elenco' };
  if (vista.sez === 'stato') vista.sez = 'udienze';
  let caricando = '';
  const D = { nomResp: 0, nomOk: 0, nomSt: 0, nomi: '', agg: '', xhr: 0, lista: 0, risposte: 0, elementi: 0, errore: '', det: '' };
  // elenco, nomi e anagrafiche restano nel browser anche dopo la chiusura della scheda (prima stavano in sessionStorage e andavano persi)
  for (const k of ['pstPdpElenco', 'pstPdpNomi', 'pstPdpSogg']) {
    const v = SS.get(k);
    if (v && k !== 'pstPdpElenco') { const o = LS.get(k) || {}; for (const id of Object.keys(v)) o[id] = Object.assign({}, o[id] || {}, v[id]); LS.set(k, o); }
    else if (v && !LS.get(k)) LS.set(k, v);
    SS.del(k);
  }
  const leggiElenco = () => MEM.el || LS.get('pstPdpElenco');
  if (LS.get('pstPdpUdVer') !== 2) { LS.del('pstPdpUdienze'); SS.del('pstPdpSez'); MEM.sez = {}; LS.set('pstPdpUdVer', 2); }
  setTimeout(() => {
    try {
      const n = LS.get('pstPdpNomi') || {}; let tolti = 0;
      for (const id of Object.keys(n)) {
        const mag = magistratiDi(id); if (!mag.size) continue;
        for (const k of Object.keys(n[id])) {
          const v = (n[id][k] || []).filter(x => !mag.has(chiaveNome(x)));
          if (v.length !== (n[id][k] || []).length) { tolti++; if (v.length) n[id][k] = v; else delete n[id][k]; }
        }
      }
      if (tolti) LS.set('pstPdpNomi', n);
    } catch (e) {}
  }, 0);
  const scriviElenco = el => { MEM.el = el; LS.set('pstPdpElenco', el); D.elementi = Object.keys(el.items || {}).length; };

  // ---------- raccolta dei dati ----------
  // a quale elenco del portale appartiene una risposta: la pagina da cui parte la richiesta, altrimenti il tipo indicato nella richiesta
  function listaDi(u, req) {
    if (/definit/i.test(location.pathname)) return 'definiti';
    if (/procedimenti-autorizzati/i.test(location.pathname)) return 'attivi';
    let t = ''; try { t = JSON.stringify((req && req.filter && req.filter.autorizzatiType) || '') + ' ' + percorso(u); } catch (e) {}
    return /definit/i.test(t) && !/non[_ -]?definit/i.test(t) ? 'definiti' : 'attivi';
  }
  // numero complessivo di procedimenti dichiarato dal portale nella risposta (il nome del campo non è noto: si provano i più comuni)
  const RX_TOT = /^(total|totale|count|totalcount|totalelements|totalitems|totalrecords|totalrows|totalresults|numerototale|numeroelementi|recordstotal|totalsize)$/i;
  function totaleDi(r) {
    const res = r && r.result;
    for (const o of [res, res && res.paging, res && res.page, res && res.pagination, r && r.paging, r]) {
      if (!o || typeof o !== 'object' || Array.isArray(o)) continue;
      for (const k of Object.keys(o)) { const v = o[k]; if (RX_TOT.test(k) && (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)))) return Number(v); }
    }
    return null;
  }
  // durante la lettura completa di un elenco si contano le righe ricevute e quelle con un identificativo già visto:
  // righe identiche indicano pagine del portale sovrapposte, righe diverse un procedimento che il portale mostra su più righe
  // le righe si conservano per numero di pagina: una pagina riletta sostituisce la precedente; se cambiano le righe per pagina si riparte
  const nuovoPasso = lista => ({ lista, ids: {}, pagine: {}, dim: null, n: 0 });
  function annotaPagina(ps, items, pg) {
    if (pg && pg.dim && ps.dim && pg.dim !== ps.dim) { ps.pagine = {}; ps.ids = {}; }
    if (pg && pg.dim) ps.dim = pg.dim;
    ps.pagine[pg && pg.n != null ? 'p' + pg.n : 'x' + (ps.n++)] = items;
    ps.ids = {}; for (const k of Object.keys(ps.pagine)) for (const it of ps.pagine[k]) if (it && it.identificativo) ps.ids[it.identificativo] = 1;
  }
  function statistiche(ps) {
    const st = { righe: 0, uguali: 0, diverse: 0, campi: {} }, prima = {}, varianti = {};
    for (const k of Object.keys(ps.pagine)) for (const it of ps.pagine[k]) {
      if (!it || !it.identificativo) continue;
      const id = it.identificativo, j = JSON.stringify(it);
      st.righe++;
      if (!prima[id]) { prima[id] = it; varianti[id] = [j]; continue; }
      if (varianti[id].indexOf(j) >= 0) { st.uguali++; continue; }
      st.diverse++; varianti[id].push(j);
      for (const c of Object.keys(Object.assign({}, prima[id], it))) if (JSON.stringify(prima[id][c]) !== JSON.stringify(it[c])) st.campi[c] = 1;
    }
    return st;
  }
  // totale indicato dall’applicazione sotto la tabella (“Totale: 54”); in mancanza, la barra delle pagine (“1 - 10 di 54”)
  function totalePaginatore() {
    const w = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const m = /^\s*Totale\s*:?\s*(\d+)\s*$/i.exec(n.nodeValue);
      if (m && !(pannello && pannello.contains(n))) return Number(m[1]);
    }
    const c = document.querySelector('p-paginator .ui-paginator-current, p-paginator .p-paginator-current');
    const m = c && /(\d+)\D*$/.exec(c.textContent.trim());
    return m ? Number(m[1]) : null;
  }
  // il totale si attribuisce all’elenco della risposta solo se la pagina mostra ancora quell’elenco e proprio quelle righe
  function annotaTotale(lista, pagina) {
    if (!/procedimenti-autorizzati/i.test(location.pathname) || listaCorrente() !== lista || MEM.pagina !== pagina) return;
    if (righeLista().length !== pagina.length) return;
    const t = totalePaginatore(), el = leggiElenco(); if (t == null || !el) return;
    if ((el.totali || {})[lista] === t) return;
    (el.totali = el.totali || {})[lista] = t; scriviElenco(el);
    if (aperto && !caricando) disegna();
  }
  // porta la tendina “righe per pagina” dell’applicazione al valore più alto: meno pagine da scorrere
  // e nessuna riga ripetuta o persa fra una pagina e l’altra
  async function righePerPaginaMassime() {
    if (MEM.tendina) return null;
    MEM.tendina = true;
    try { return await righePerPaginaMassimeInt(); } finally { MEM.tendina = false; }
  }
  async function righePerPaginaMassimeInt() {
    const dd = document.querySelector('p-paginator p-dropdown, p-paginator .ui-dropdown, p-paginator .p-dropdown');
    if (!dd) return null;
    const lab = dd.querySelector('.ui-dropdown-label, .p-dropdown-label');
    const ora = lab ? Number(lab.textContent.trim()) : NaN;
    (dd.querySelector('.ui-dropdown-trigger, .p-dropdown-trigger, .ui-dropdown, .p-dropdown') || dd).click();
    const voci = await finche(() => { const v = Array.from(document.querySelectorAll('li.ui-dropdown-item, li.p-dropdown-item, p-dropdownitem li')); return v.length ? v : null; }, 3000);
    if (!voci) return null;
    let max = null, nmax = -1;
    for (const v of voci) { const n = Number(v.textContent.trim()); if (n > nmax) { nmax = n; max = v; } }
    if (nmax > 0) LS.set('pstPdpMaxRighe', nmax);
    if (!max || nmax <= ora) { document.body.click(); return ora || null; }
    const f0 = righeLista().map(r => r.textContent).join('|');
    max.click();
    await finche(() => righeLista().map(r => r.textContent).join('|') !== f0, 8000);
    await attendi(500);
    return nmax;
  }
  function memorizza(items, sostituisci, lista, totale, pg) {
    MEM.pagina = items.map(it => it && it.identificativo);   // la tabella dell’applicazione mostra le righe in questo stesso ordine
    const el = leggiElenco() || { items: {} };
    if (sostituisci && items.length) { el.items = {}; el.liste = {}; }
    lista = lista || listaCorrente();
    el.liste = el.liste || {};
    const appart = el.liste[lista] = el.liste[lista] || {};
    if (totale != null) (el.totali = el.totali || {})[lista] = totale;
    for (const it of items) if (it && it.identificativo) {
      el.items[it.identificativo] = it; appart[it.identificativo] = 1;
      if (MEM.visti) MEM.visti[it.identificativo] = it;
    }
    if (MEM.passo && MEM.passo.lista === lista) annotaPagina(MEM.passo, items, pg);
    el.aggiornato = new Date().toISOString();
    scriviElenco(el);
    const pag = MEM.pagina; setTimeout(() => annotaTotale(lista, pag), 800);
    D.elementi = Object.keys(el.items).length;
    if (aperto) disegna();
  }
  // intestazioni: si copiano quelle che l’applicazione ha davvero usato (il portale rifiuta con 405 le richieste diverse)
  const SALTA = /^(cookie|authorization|content-length|host|origin|referer|user-agent|connection)$/i;
  const fetch0 = window.fetch;
  const esadecimale = n => { let r = ''; while (r.length < n) r += Math.floor(Math.random() * 16).toString(16); return r; };
  const filtra = h => { const o = {}; for (const k of Object.keys(h || {})) if (!SALTA.test(k)) o[k] = h[k]; return o; };
  function intestazioniOrdinate(h, conCorpo) {
    // si parte dalle intestazioni che l’applicazione sta usando (autorizzazione compresa), poi quelle indicate
    const app = {}; for (const k of Object.keys(MEM.hdApp || {})) if (!/^(content-length|content-type)$/i.test(k)) app[k] = MEM.hdApp[k];
    h = Object.assign(app, h || {});
    const ck = {}; String(document.cookie || '').split(/;\s*/).forEach(c => { const i = c.indexOf('='); if (i > 0) ck[c.slice(0, i)] = decodeURIComponent(c.slice(i + 1)); });
    const ckX = Object.keys(ck).filter(k => /xsrf|csrf/i.test(k))[0];
    for (const k of Object.keys(h)) if (/xsrf|csrf/i.test(k) && ckX) h[k] = ck[ckX];
    if (ckX && !Object.keys(h).some(k => /xsrf|csrf/i.test(k))) h['X-XSRF-TOKEN'] = ck[ckX];
    const base = { 'Accept': 'application/json, text/plain, */*', 'Cache-Control': 'no-cache', 'traceparent': '00-' + esadecimale(32) + '-' + esadecimale(16) + '-01' };
    if (conCorpo) base['Content-Type'] = 'application/json';
    const out = [];
    const visti = {};
    for (const k of Object.keys(h || {})) { out.push([k, h[k]]); visti[k.toLowerCase()] = 1; }
    for (const k of Object.keys(base)) if (!visti[k.toLowerCase()]) out.push([k, base[k]]);
    return out.map(([k, v]) => {
      if (/^traceparent$/i.test(k)) v = (/^(\w\w)-/.exec(String(v)) || [0, '00'])[1] + '-' + esadecimale(32) + '-' + esadecimale(16) + '-' + (/-(\w\w)$/.exec(String(v)) || [0, '01'])[1];
      return [k, v];
    });
  }
  function applica(x, h, conCorpo) {
    for (const [k, v] of intestazioniOrdinate(h, conCorpo)) { try { x.setRequestHeader(k, v); } catch (e) {} }
  }
  // invio con più modalità: il portale rifiuta (405) le richieste proprie anche se identiche, si provano più strade
  async function invia(metodo, url, h, corpo) {
    const esiti = [];
    const xhr = () => new Promise(ok => {
      const x = new XMLHttpRequest();
      x.open(metodo, url);
      x.__proprio = true;
      try { if (/^https?:/i.test(url) && new URL(url).origin !== location.origin) x.withCredentials = true; } catch (e) {}
      applica(x, h, corpo != null);
      x.onload = () => ok({ stato: x.status, testo: x.responseText || '', tipo: x.getResponseHeader('Content-Type') || '?', allow: x.getResponseHeader('Allow') || '-' });
      x.onerror = () => ok({ stato: 0, testo: '', tipo: '?', allow: '-' });
      x.send(corpo == null ? null : corpo);
    });
    const fch = async () => {
      const hd = {}; for (const [k, v] of intestazioniOrdinate(h, corpo != null)) hd[k] = v;
      const r = await fetch0.call(window, url, { method: metodo, headers: hd, body: corpo == null ? undefined : corpo, credentials: 'include', cache: 'no-store' });
      return { stato: r.status, testo: await r.text(), tipo: r.headers.get('Content-Type') || '?', allow: r.headers.get('Allow') || '-' };
    };
    let ult = null;
    for (const [nome, f] of [['xhr', xhr], ['fetch', fch]]) {
      try { ult = await f(); } catch (e) { ult = { stato: 0, testo: String(e && e.message || e), tipo: '?', allow: '-' }; }
      esiti.push(nome + ' ' + ult.stato);
      if (ult.stato === 200) break;
    }
    ult.esiti = esiti.join(', ');
    return ult;
  }
  function salvaModello(req, intest, u, lista) {
    const f = req.filter || {};
    const pulito = JSON.parse(JSON.stringify(req));
    // filtri svuotati mantenendo il tipo di ogni campo (testo → '', elenco → [], numero → null): un {} al posto di un testo il portale lo rifiuta (400)
    const svuota = v => v == null ? v : Array.isArray(v) ? [] : typeof v === 'object' ? Object.keys(v).reduce((o, k) => { o[k] = svuota(v[k]); return o; }, {}) : typeof v === 'string' ? '' : typeof v === 'boolean' ? v : null;
    pulito.filter = {};
    for (const k of Object.keys(f)) pulito.filter[k] = k === 'autorizzatiType' ? f[k] : svuota(f[k]);
    const tipo = String(f.autorizzatiType && f.autorizzatiType.autorizzatiTypeEnumValue);
    const mod = LS.get('pstPdpModelli') || {};
    const pagina = Number(req.paging && req.paging.page) || 0;
    let url = null; try { const q = new URL(u, document.baseURI); url = q.pathname + q.search; } catch (e) {}
    // la richiesta dell’applicazione senza filtri dell’utente si conserva a parte ed è quella preferita per la lettura diretta
    const vuoto = filtriVuoti(f) ? JSON.parse(JSON.stringify(req)) : (mod[tipo] && mod[tipo].bodyVuoto) || null;
    mod[tipo] = { lista: lista || listaCorrente(), url, raw: String(u), bodyVuoto: vuoto, bodyOrig: JSON.parse(JSON.stringify(req)), orig: origineDi(u), ps: Number(req.paging && req.paging.pageSize) || 0, body: pulito, intest: filtra(intest), minPage: mod[tipo] ? Math.min(mod[tipo].minPage, pagina) : pagina };
    LS.set('pstPdpModelli', mod);
  }

  // l’applicazione usa indirizzi relativi (“_ws/api/...”): si confronta sempre il percorso risolto
  const origineDi = u => { try { return new URL(u, document.baseURI).origin; } catch (e) { return ''; } };
  const percorso = u => { try { return new URL(u, document.baseURI).pathname; } catch (e) { return String(u).split('?')[0]; } };

  // ---------- nomi e cognomi per esteso ----------
  const NOMI = LS;
  function trovaNomi(v, out, ch) {
    if (!v || typeof v !== 'object') return out;
    if (Array.isArray(v)) { v.forEach(e => trovaNomi(e, out, ch)); return out; }
    if (ch === 'magistrato') return out;
    const k = {};
    for (const n of Object.keys(v)) k[n.toLowerCase()] = v[n];
    const t = n => (typeof k[n] === 'string' ? k[n].trim() : '');
    let nome = (t('cognome') || t('nome')) ? (t('cognome') + ' ' + t('nome')).trim() : (t('denominazione') || t('ragionesociale') || t('nominativo'));
    if (nome && ch !== 'user') out.push(nome);
    for (const n of Object.keys(v)) trovaNomi(v[n], out, n.toLowerCase());
    return [...new Set(out)];
  }
  const contiene = (testo, valore) => {
    if (!valore || !testo) return false;
    if (/^\d+$/.test(valore)) return new RegExp('(^|[/=?&"\':,])' + valore + '($|[/&"\',}])').test(testo);
    return testo.indexOf(valore) >= 0;
  };
  // nomi dei magistrati di un procedimento (dall’elenco): non possono essere il nome di una parte
  const chiaveNome = t => String(t || '').toLowerCase().replace(/[^a-zà-ÿ ]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
  function magistratiDi(id) {
    const el = leggiElenco(), it = el && el.items[id];
    const out = new Set();
    for (const i of (it && it.iscrizioniRegistro) || []) {
      const m = i.magistrato || {};
      [m.nominativo, [m.nome, m.cognome].filter(Boolean).join(' ')].forEach(x => { const k = chiaveNome(x); if (k) out.add(k); });
    }
    return out;
  }
  function salvaNomi(id, chiave, nomi) {
    const mag = magistratiDi(id);
    nomi = (nomi || []).filter(x => !mag.has(chiaveNome(x)));
    if (!nomi.length) return;
    const n = NOMI.get('pstPdpNomi') || {};
    (n[id] = n[id] || {})[chiave] = nomi;
    NOMI.set('pstPdpNomi', n);
  }
  // quando l’utente apre nell’applicazione la finestra delle iniziali, si impara quale chiamata restituisce i nomi
  function salvaSogg(id, chiave, item) {
    const n = LS.get('pstPdpSogg') || {};
    (n[id] = n[id] || {})[chiave] = item;
    LS.set('pstPdpSogg', n);
  }
  function nomeDi(o) {
    const t = k => (typeof o[k] === 'string' ? o[k].trim() : '');
    return (t('cognome') || t('nome')) ? (t('cognome') + ' ' + t('nome')).trim() : (t('denominazione') || t('ragioneSociale') || '');
  }
  function apprendiElenco(u, corpo, risposta) {
    const el = leggiElenco(); if (!el || !risposta || typeof risposta !== 'object') return 0;
    const ogg = [];
    // si escludono magistrati, uffici e difensori: hanno nome e cognome ma non sono parti
    const NON_PARTE = /magistrat|giudic|pubblic|^pm$|^pm[A-Z_]|relator|president|cancellier|ufficio|avvocat|difensor|legal/i;
    const giu = v => { if (Array.isArray(v)) v.forEach(giu); else if (v && typeof v === 'object') { if (nomeDi(v)) ogg.push(v); Object.keys(v).forEach(k => { if (v[k] && typeof v[k] === 'object' && !NON_PARTE.test(k)) giu(v[k]); }); } };
    giu(risposta);
    if (!ogg.length) return 0;
    const idx = {};
    for (const it of Object.values(el.items)) for (const sg of it.inizialiSoggetti || []) {
      if (sg.identificativo) idx['i' + sg.identificativo] = [it.identificativo, sg.identificativo];
      if (sg.idRegeWeb != null) idx['r' + sg.idRegeWeb] = [it.identificativo, sg.identificativo];
    }
    let n = 0; const senza = [];
    for (const o of ogg) {
      let m = null;
      for (const k of Object.keys(o)) { const v = o[k]; if (v == null || typeof v === 'object') continue; m = m || idx['i' + v] || idx['r' + v]; }
      if (m) { salvaNomi(m[0], m[1], [nomeDi(o)]); n++; } else senza.push(o);
    }
    // senza identificativo: se l’indirizzo o la richiesta indicano il procedimento, si abbina per iniziali (ed eventualmente tipo di parte)
    if (senza.length) {
      let url = ''; try { const x = new URL(u, document.baseURI); url = x.pathname + x.search; } catch (e) {}
      const it = Object.values(el.items).find(x => contiene(url, x.identificativo) || contiene(corpo, x.identificativo));
      if (it) {
        const sigla = t => String(t || '').toUpperCase().replace(/[^A-Z]/g, '');
        const usati = new Set();
        for (const o of senza) {
          // per l’abbinamento per iniziali serve un oggetto che sia chiaramente una parte
          if (!['descrizioneTipoParte', 'tipoParte', 'codiceTipoParte', 'abbreviazione', 'codiceTipoPersona', 'descrizioneTipoPersona'].some(k => o[k])) continue;
          const c = String(o.cognome || '').trim(), nn = String(o.nome || '').trim(), d = String(o.denominazione || '').trim();
          const i0 = x => x ? x[0] : ''; const prove = [i0(c) + i0(nn), i0(nn) + i0(c), i0(d), (c + ' ' + nn).split(/\s+/).map(x => x[0]).join(''), d.split(/\s+/).map(x => x[0]).join('')].map(sigla).filter(Boolean);
          const parte = String(o.descrizioneTipoParte || o.tipoParte || '').toLowerCase();
          const cand = (it.inizialiSoggetti || []).filter(sg => !usati.has(sg.identificativo) && prove.indexOf(sigla(sg.abbreviazione)) >= 0);
          const sg = cand.length === 1 ? cand[0] : cand.find(x => parte && String(x.descrizioneTipoParte || '').toLowerCase() === parte);
          if (sg && (cand.length === 1 || cand.filter(x => String(x.descrizioneTipoParte || '').toLowerCase() === parte).length === 1)) { usati.add(sg.identificativo); salvaNomi(it.identificativo, sg.identificativo, [nomeDi(o)]); n++; }
        }
      }
    }
    if (n) { D.nomListe = (D.nomListe || 0) + n; if (aperto && !caricando) disegna(); }
    return n;
  }
  function apprendi(metodo, u, corpo, risposta, intest) {
    if (!/soggetti\/nominativo/.test(u)) { apprendiElenco(u, corpo, risposta); return; }   // le altre risposte: nomi solo se legati a un soggetto noto
    const nomi = trovaNomi(risposta, [], '');
    if (!nomi.length) { D.nomVuote = (D.nomVuote || 0) + 1; return; }
    D.nomOk++;
    const el = leggiElenco();
    if (!el) return;
    const x = new URL(u, document.baseURI);
    let url = x.pathname + x.search;
    let id = null, sogg = null;
    for (const it of Object.values(el.items)) {
      if (!id && (contiene(url, it.identificativo) || contiene(corpo, it.identificativo))) id = it.identificativo;
      for (const s of it.inizialiSoggetti || []) {
        for (const tipo of ['identificativo', 'idRegeWeb']) {
          const val = s[tipo] == null ? '' : String(s[tipo]);
          if (!sogg && val && (contiene(url, val) || contiene(corpo, val))) sogg = { tipo, val, idFasc: it.identificativo };
        }
      }
    }
    if (!id && !sogg) return;
    const sost = t => { let r = t; if (id) r = r.split(id).join('{id}'); if (sogg) r = r.split(sogg.val).join('{sid}'); return r; };
    url = sost(url);
    const urlOrig = url;
    const i = url.indexOf('/_ws/api/');
    if (i > 0 && url.indexOf(PERC) === 0) url = PERC.slice(0, -1) + url.slice(i);
    LS.set('pstPdpTemplNomi', { origine: origineDi(u), metodo, url, urlOrig, intest: filtra(intest), corpo: corpo ? sost(corpo) : null, usaSid: !!sogg, sidTipo: sogg ? sogg.tipo : null });
    const idF = id || (sogg && sogg.idFasc);
    if (idF) salvaNomi(idF, sogg ? sogg.val : '*', nomi);
    const item = risposta && risposta.result && risposta.result.item;
    if (idF && item && typeof item === 'object') salvaSogg(idF, sogg ? sogg.val : '*', item);
    if (aperto && !caricando) disegna();
  }

  const open0 = XMLHttpRequest.prototype.open, send0 = XMLHttpRequest.prototype.send;
  const head0 = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (n, v) { try { (this.__hd = this.__hd || {})[n] = v; } catch (e) {} return head0.apply(this, arguments); };
  XMLHttpRequest.prototype.open = function (m, u) { this.__pm = String(m); this.__pu = String(u); this.__hd = {}; return open0.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (b) {
    const x = this;
    D.xhr++;
    const perc = percorso(x.__pu || '');
    const lista = /^post$/i.test(x.__pm || '') && RX_LISTA.test(perc);
    const altra = !lista && !x.__proprio && perc.indexOf('/_ws/api/') >= 0 && !/\/(codificati|system)\//.test(perc);
    if (perc.indexOf('/_ws/api/') >= 0 && !x.__proprio) {
      D.host = origineDi(x.__pu) === location.origin ? 'stesso' : origineDi(x.__pu);
      // intestazioni dell’applicazione, compresa l’autorizzazione: solo in memoria, per la lettura diretta
      if (x.__hd && Object.keys(x.__hd).length) {
        const prec = MEM.hdApp || null;
        MEM.hdApp = Object.assign({}, x.__hd);
        const an = MEM.hdAnalisi = MEM.hdAnalisi || { nomi: {}, mutevoli: {}, n: 0 };
        an.n++;
        for (const k of Object.keys(x.__hd)) { an.nomi[k] = 1; if (prec && prec[k] != null && prec[k] !== x.__hd[k] && !/^traceparent$/i.test(k)) an.mutevoli[k] = 1; }
      }
    }
    if (/^post$/i.test(x.__pm || '')) D.post = perc.split('/').slice(-3).join('/');
    if (lista) { D.lista++; let rq = null; try { rq = JSON.parse(b); } catch (e) {} x.__lista = listaDi(x.__pu, rq); }
    // elenco generale dei depositi (pagina “consultazioni/depositi” dell’applicazione): si conservano i depositi e la richiesta
    if (!lista && !x.__proprio && perc.indexOf('/_ws/api/') >= 0 && RX_DEP_GEN.test(location.pathname) && !/\/(codificati|system)\//.test(perc)) {
      const corpo = typeof b === 'string' ? b : null, raw = String(x.__pu || '');
      let fatto = false;
      const fine = () => {
        if (fatto || x.readyState !== 4 || x.status !== 200) return; fatto = true;
        let r = null; try { r = x.responseType === 'json' ? x.response : JSON.parse(x.responseText); } catch (e) { return; }
        const items = r && r.result && r.result.items;
        if (!Array.isArray(items) || !items.length || !items.some(y => y && ('dataInvio' in y || 'descrizioneTipoAtto' in y || 'descrizioneStatoPratica' in y))) return;
        ricordaDepositiGenerali(items);
        let rq = null; try { rq = corpo ? JSON.parse(corpo) : null; } catch (e) {}
        const t = LS.get('pstPdpDiretto') || {};
        // si conserva la richiesta della prima pagina (o quella senza paginazione)
        if (!t.depgen || !rq || !rq.paging || Number(rq.paging.page) <= Number(((t.depgen.pag) || {}).page || 0)) {
          t.depgen = { ora: new Date().toISOString(), pag: rq && rq.paging ? { page: rq.paging.page } : null, richieste: [{ m: x.__pm, o: origineDi(raw), u: percorso(raw), raw, b: corpo }] };
          LS.set('pstPdpDiretto', t);
        }
      };
      x.addEventListener('loadend', fine); x.addEventListener('readystatechange', fine);
    }
    // durante la lettura di una sezione (Stato, Depositi) si conservano le risposte che l’applicazione riceve
    const cat = MEM.cat;
    if (cat && !lista && !x.__proprio && perc.indexOf('/_ws/api/') >= 0 && !/\/(codificati|system)\//.test(perc) && !/soggetti\/nominativo/.test(perc)) {
      let rq = null; try { rq = JSON.parse(b); } catch (e) {}
      let q = perc; try { const z = new URL(x.__pu, document.baseURI); q = z.pathname + z.search; } catch (e) {}
      const voce = { m: x.__pm, u: perc, q, raw: String(x.__pu || ''), o: origineDi(x.__pu), b: typeof b === 'string' ? b : null, req: rq, risp: null, stato: 0, fatto: false };
      cat.push(voce); cat.ultima = Date.now();
      const fine = () => {
        if (x.readyState !== 4 || voce.fatto) return;
        voce.fatto = true; voce.stato = x.status; cat.ultima = Date.now();
        try { voce.risp = x.responseType === 'json' ? x.response : JSON.parse(x.responseText); } catch (e) { voce.risp = null; }
      };
      x.addEventListener('loadend', fine); x.addEventListener('readystatechange', fine);
    }
    if (lista || altra) {
      let req = null;
      try { req = JSON.parse(b); } catch (e) {}
      let letto = false;
      const leggi = () => {
        try {
          if (letto || x.readyState !== 4) return;
          if (altra && !x.__cn && /soggetti\/nominativo/.test(perc)) { x.__cn = 1; D.nomResp++; D.nomSt = x.status; }
          if (x.status !== 200) return;
          letto = true;
          const r = x.responseType === 'json' ? x.response : JSON.parse(x.responseText);
          if (altra) { apprendi(x.__pm, x.__pu, typeof b === 'string' ? b : null, r, x.__hd); return; }
          const items = r && r.result && r.result.items;
          if (!Array.isArray(items)) { D.errore = 'risposta senza elenco'; return; }
          D.risposte++;
          try { D.chiavi = Object.keys(r.result).filter(k => k !== 'items').join(',') || '-'; } catch (e) {}
          if (req && req.paging && !x.__proprio) salvaModello(req, x.__hd, x.__pu, x.__lista);
          // le risposte alle richieste proprie (lettura diretta) le registra chi le ha fatte, con l’elenco giusto:
          // qui l’elenco si dedurrebbe dalla pagina aperta, che può essere quella dell’altro elenco
          if (x.__proprio) return;
          memorizza(items, !!x.__sostituisci, x.__lista, totaleDi(r), req && req.paging ? { n: req.paging.page, dim: req.paging.pageSize } : null);
        } catch (e) { D.errore = String(e && e.message || e); }
      };
      x.addEventListener('load', leggi);
      x.addEventListener('loadend', leggi);
      x.addEventListener('readystatechange', leggi);
    }
    return send0.apply(this, arguments);
  };

  if (fetch0) {
    window.fetch = function (i, o) {
      if (i && i.__proprio) return fetch0.apply(this, arguments);
      const p = fetch0.apply(this, arguments);
      try {
        const url = typeof i === 'string' ? i : (i && i.url) || '';
        const metodo = (o && o.method) || (i && i.method) || 'GET';
        if (/^post$/i.test(metodo) && RX_LISTA.test(percorso(url))) {
          D.lista++;
          let rq = null; try { rq = JSON.parse(o && o.body); } catch (e) {}
          const quale = listaDi(url, rq);
          p.then(r => r.clone().json().then(j => {
            const items = j && j.result && j.result.items;
            if (Array.isArray(items)) { D.risposte++; memorizza(items, false, quale, totaleDi(j)); }
          })).catch(() => {});
        }
      } catch (e) {}
      return p;
    };
  }

  async function richiedi(t, id, sid) {
    const sost = q => q.split('{id}').join(id).split('{sid}').join(sid || '');
    const r = await invia(t.metodo, (t.origine || '') + sost(t.url), t.intest, t.corpo == null ? null : sost(t.corpo));
    D.det = 'nomi ' + r.esiti + ' · ' + r.tipo + ' ' + r.testo.length + ' car. “' + r.testo.slice(0, 80).replace(/\s+/g, ' ') + '”' + (r.stato === 405 ? ' Allow=' + r.allow : '');
    if (r.stato !== 200) throw new Error('stato ' + r.stato);
    try { return JSON.parse(r.testo); } catch (e) { return null; }
  }
  async function caricaNomi(id, sogg) {
    const t = LS.get('pstPdpTemplNomi');
    if (!t) { messaggio('Per vedere i nomi: chiudi questo elenco, nell’elenco originale clicca una volta sulle iniziali di un soggetto (la finestra che si apre) e poi torna qui. L’estensione impara da sola quale richiesta usare.'); return false; }
    const val = t.usaSid ? (t.sidTipo === 'idRegeWeb' ? String(sogg.rid) : sogg.sid) : '';
    let r;
    const reale = Object.assign({}, t, { url: t.urlOrig || t.url });
    const varianti = [reale];
    if (t.url !== reale.url) varianti.push(t);
    let nomiTrovati = [], ultimo = null;
    for (const v of varianti) {
      try { r = await richiedi(v, id, val); nomiTrovati = trovaNomi(r, [], ''); if (nomiTrovati.length) break; ultimo = new Error('risposta senza nomi'); }
      catch (e) { ultimo = e; }
    }
    if (!nomiTrovati.length) { D.nomi = ultimo.message; throw ultimo; }
    r = r || {};
    const nomi = trovaNomi(r, [], '');
    D.nomi = nomi.length ? 'ok' : 'risposta senza nomi';
    if (!nomi.length) throw new Error('il portale non ha restituito nomi');
    salvaNomi(id, t.usaSid ? val : '*', nomi);
    return true;
  }

  function chiama(m, sostituisci) {
    const prova = async (url, ps) => {
      const body = JSON.parse(JSON.stringify(m.body));
      body.paging.page = m.minPage;
      if (ps) body.paging.pageSize = ps;
      const r = await invia('POST', url, m.intest, JSON.stringify(body));
      D.agg = 'stato ' + r.stato + ' ' + r.esiti + ' ps' + ps;
      D.det = 'elenco ' + r.esiti + ' Allow=' + r.allow + ' ' + r.tipo + ' “' + r.testo.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) + '”';
      diag();
      if (r.stato !== 200) throw new Error('stato ' + r.stato);
      const j = JSON.parse(r.testo);
      const items = j && j.result && j.result.items;
      if (!Array.isArray(items)) throw new Error('risposta senza elenco');
      D.risposte++; memorizza(items, sostituisci, m.lista || listaDi(url, body), totaleDi(j));
    };
    const urls = [m.url, API].filter((u, i, a) => u && a.indexOf(u) === i).map(u => (m.orig || '') + u);
    const dim = [m.ps || 0, 500].filter((p, i, a) => a.indexOf(p) === i);
    return (async () => {
      let ult;
      for (const u of urls) for (const p of dim) {
        try { return await prova(u, p); } catch (e) { ult = e; if (!/stato (405|400|404|413|422)/.test(e.message)) throw e; }
      }
      throw ult;
    })();
  }
  // l’elenco si rilegge facendo scorrere le pagine all’applicazione: la richiesta la fa lei, l’estensione ne salva la risposta
  let aggInCorso = false;
  let udInCorso = false;   // lettura in blocco delle udienze (ora dentro “Aggiorna”): resta come segnale di attività
  // “Interrompi” fa avanzare MEM.stop: le attese in corso finiscono subito e le letture in corso non registrano nulla
  MEM.stop = MEM.stop || 0;
  const attendi = ms => { const g = MEM.stop; return new Promise(ok => { const t0 = Date.now(); const f = () => { if (MEM.stop !== g || Date.now() - t0 >= ms) ok(); else setTimeout(f, Math.min(100, ms)); }; setTimeout(f, Math.min(100, ms)); }); };
  const finche = async (f, max, passo) => { const g = MEM.stop, t0 = Date.now(); while (Date.now() - t0 < (max || 4000) && MEM.stop === g) { try { const v = f(); if (v) return v; } catch (e) {} await attendi(passo || 100); } return null; };
  function interrompiTutto() { MEM.stop++; aggInCorso = false; inCorso = false; depInCorso = false; if (MEM.ctlStop) MEM.ctlStop(); }
  // fa scorrere le pagine dell’elenco originale, dalla prima all’ultima: le richieste le fa l’applicazione
  async function scorri(continua, avanza) {
    const firma = () => righeLista().map(r => r.textContent).join('|');
    const attivo = b => b && !b.classList.contains('ui-state-disabled');
    let pagina = 1, completo = false, motivo = '';
    try { await righePerPaginaMassime(); } catch (e) {}
    const primo = document.querySelector('p-paginator .ui-paginator-first');
    const succ = () => document.querySelector('p-paginator .ui-paginator-next');
    if (attivo(primo)) { const f0 = firma(); primo.click(); await finche(() => firma() !== f0, 4000); await attendi(300); }
    else if (attivo(succ())) {   // già sulla prima pagina: si va avanti e indietro per far rileggere anche quella
      const f0 = firma(); succ().click(); await finche(() => firma() !== f0, 6000); await attendi(300);
      const p2 = document.querySelector('p-paginator .ui-paginator-first'), f1 = firma();
      if (attivo(p2)) { p2.click(); await finche(() => firma() !== f1, 6000); await attendi(300); }
    }
    while (continua()) {
      if (avanza) avanza(pagina);
      const next = succ();
      if (!next || !attivo(next)) { completo = true; break; }
      const f1 = firma(); next.click();
      let ok = await finche(() => firma() !== f1, 8000);
      if (!ok) { const n2 = succ(); if (attivo(n2)) { n2.click(); ok = await finche(() => firma() !== f1, 8000); } }
      if (!ok) { motivo = 'la tabella non è cambiata dopo il clic sulla pagina ' + (pagina + 1); break; }
      await attendi(300); pagina++;
    }
    if (!completo && !motivo) motivo = 'interrotto';
    return { pagine: pagina, completo, motivo };
  }
  // dopo la lettura completa di un elenco, l’appartenenza dei procedimenti a quell’elenco si sostituisce con quella appena letta
  function fissaLista(lista, ids, ps) {
    const el = leggiElenco(); if (!el || !ids || !Object.keys(ids).length) return;
    el.liste = el.liste || {}; el.liste[lista] = Object.assign({}, ids);
    if (lista === 'definiti' && el.liste.attivi) for (const k of Object.keys(ids)) delete el.liste.attivi[k];
    if (lista === 'attivi' && el.liste.definiti) for (const k of Object.keys(ids)) if (el.liste.definiti[k]) delete el.liste.attivi[k];
    (el.letti = el.letti || {})[lista] = new Date().toISOString();
    el.righe = el.righe || {};
    if (ps && ps.pagine) { const st = statistiche(ps); if (st.righe) el.righe[lista] = { righe: st.righe, uguali: st.uguali, diverse: st.diverse, campi: Object.keys(st.campi), perPagina: ps.dim }; }
    // il “Totale” scritto sotto una tabella vale per l’elenco solo se la pagina aperta è proprio quell’elenco
    // (altre pagine dell’applicazione, come solleciti o depositi, hanno un proprio “Totale”)
    const tp = /procedimenti-autorizzati/i.test(location.pathname) && listaCorrente() === lista ? totalePaginatore() : null;
    if (tp != null) (el.totali = el.totali || {})[lista] = tp;
    else if (ps && ps.diretto) (el.totali = el.totali || {})[lista] = Object.keys(ids).length;
    scriviElenco(el);
  }
  // dopo la lettura completa di entrambi gli elenchi si tolgono dalla copia locale i procedimenti che non compaiono più in nessuno dei due
  function potaElenco() {
    const el = leggiElenco(); if (!el || !el.liste || !el.liste.attivi || !el.liste.definiti) return 0;
    let n = 0;
    for (const id of Object.keys(el.items)) if (!el.liste.attivi[id] && !el.liste.definiti[id]) { delete el.items[id]; n++; }
    if (n) scriviElenco(el);
    return n;
  }
  // ---------- lettura diretta ----------
  // Le richieste che l’applicazione fa per un elenco o per lo Stato di un procedimento si ripetono con le intestazioni che
  // l’applicazione sta usando, autorizzazione compresa (tenuta solo in memoria). Lo Stato si impara da una lettura normale:
  // indirizzo e corpo delle richieste, con {id} e {rw} al posto degli identificativi del fascicolo. Al primo rifiuto del portale
  // la lettura diretta si sospende fino al ricaricamento della pagina e si torna ad aprire le pagine dell’applicazione.
  const codiciDi = it => ({ id: String(it.identificativo || ''), rw: it.identificativoFascicoloRegeWeb != null ? String(it.identificativoFascicoloRegeWeb) : '' });
  // richieste imparate per sezione (Stato, Depositi): metodo, indirizzo come lo scrive l’applicazione, corpo, con {id} e {rw}
  function imparaSezione(sez, id, voci) {
    const el = leggiElenco(), it = el && el.items[id]; if (!it) return;
    const c = codiciDi(it);
    const sost = t => { let r = String(t); if (c.id) r = r.split(c.id).join('{id}'); if (c.rw.length >= 4) r = r.split(c.rw).join('{rw}'); return r; };
    const rich = [];
    for (const v of voci) {
      if (v.stato !== 200 || !v.q || !v.raw) continue;
      const u = sost(v.q), b = v.b == null ? null : sost(v.b), raw = sost(v.raw);
      if (raw.indexOf('{') < 0 && (b == null || b.indexOf('{') < 0)) continue;   // richieste che non riguardano il fascicolo
      // per i depositi la pagina si toglie dal confronto: le richieste delle pagine successive sono la stessa richiesta
      const chiave = b ? b.replace(/"page"\s*:\s*\d+/, '"page":0') : b;
      if (!rich.some(x => x.m === v.m && x.raw === raw && (x.b ? x.b.replace(/"page"\s*:\s*\d+/, '"page":0') : x.b) === chiave)) rich.push({ m: v.m, o: v.o || '', u, raw, b });
    }
    if (!rich.length) return;
    const t = LS.get('pstPdpDiretto') || {};
    t[sez] = { ora: new Date().toISOString(), richieste: rich };
    LS.set('pstPdpDiretto', t);
  }
  const NO = () => (MEM.direttoNo = MEM.direttoNo || {});
  function richiesteValide(sez) {
    const t = LS.get('pstPdpDiretto') || {}, x = t[sez];
    if (!x) return null;
    if (!x.richieste || x.richieste.some(r => !r.raw || /\/procedimenti-autorizzati\/[^/]+\/_ws\//.test(r.u))) { delete t[sez]; LS.set('pstPdpDiretto', t); return null; }
    return x;
  }
  const direttoPossibile = sez => !NO()[sez] && !!MEM.hdApp && !!richiesteValide(sez);
  function rifiutoDiretto(dove, r, url) {
    // inizio del testo della risposta: un filtro di sicurezza davanti al server di solito spiega lì perché ha respinto la richiesta
    const testo = r && r.testo ? ' · tipo ' + r.tipo + ' · testo “' + String(r.testo).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220) + '”' : '';
    if (MEM.direttoSi) delete MEM.direttoSi[dove];
    NO()[dove] = (r ? r.esiti + (r.stato === 405 ? ' Allow=' + r.allow : '') : 'risposta non leggibile') + (url ? ' su ' + String(url).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '{id}') : '') + testo;
    D.diretto = Object.keys(NO()).map(k => k + ' non accettata (' + NO()[k] + ')').join('; ') + ': per queste si aprono le pagine dell’applicazione';
    return null;
  }
  const direttoOk = sez => { MEM.direttoSi = MEM.direttoSi || {}; MEM.direttoSi[sez] = 1; delete NO()[sez]; D.diretto = Object.keys(MEM.direttoSi).map(k => k + ' attiva').concat(Object.keys(NO()).map(k => k + ' non accettata (' + NO()[k] + ')')).join('; '); };
  // sezione letta con richieste dirette; una richiesta con paginazione si ripete a pagine grandi fino all’ultima
  async function sezioneDiretta(sez, id) {
    if (!direttoPossibile(sez)) return null;
    const el = leggiElenco(), it = el && el.items[id]; if (!it) return null;
    const tp = richiesteValide(sez), c = codiciDi(it);
    if (tp.richieste.some(r => (r.raw + (r.b || '')).indexOf('{rw}') >= 0) && !c.rw) return null;
    const sost = t => t.split('{id}').join(c.id).split('{rw}').join(c.rw);
    const P = Number(LS.get('pstPdpMaxRighe')) || 50;
    const voci = [], gS = MEM.stop;
    let dimEff = null;
    for (const r of tp.richieste) {
      const url = sost(r.raw);
      let corpo = r.b == null ? null : sost(r.b), rq = null;
      try { rq = corpo == null ? null : JSON.parse(corpo); } catch (e) {}
      const pag = rq && rq.paging && typeof rq.paging === 'object';
      // la prima richiesta imparata è quella della prima pagina: il suo numero di pagina (0 o 1) è il punto di partenza
      const inizio = pag ? (Number(rq.paging.page) || 0) : 0;
      for (let n = 0; n < (pag ? 40 : 1); n++) {
        if (pag) { rq.paging.page = inizio + n; rq.paging.pageSize = P; corpo = JSON.stringify(rq); }
        const ris = await invia(r.m, url, {}, corpo);
        if (ris.stato !== 200) return rifiutoDiretto(sez, ris, url);
        let j = null; try { j = JSON.parse(ris.testo); } catch (e) { return rifiutoDiretto(sez, Object.assign({}, ris, { esiti: ris.esiti + ' (risposta non JSON)' }), url); }
        voci.push({ m: r.m, u: percorso(url), q: url, raw: url, o: r.o, b: corpo, req: rq ? JSON.parse(JSON.stringify(rq)) : null, risp: j, stato: 200 });
        const items = j && j.result && j.result.items;
        if (MEM.stop !== gS) return null;
        if (dimEff == null && Array.isArray(items)) dimEff = items.length;
        if (!pag || !Array.isArray(items) || !items.length || items.length < dimEff) break;
      }
    }
    direttoOk(sez);
    return voci;
  }
  // elenco intero con richieste dirette, a pagine grandi quanto il valore più alto della tendina dell’applicazione
  async function elencoDiretto(lista) {
    if (NO().elenco || !MEM.hdApp) return null;
    const m = Object.values(LS.get('pstPdpModelli') || {}).filter(x => x && x.lista === lista && x.url && x.body && x.body.paging)[0];
    if (!m) return null;
    const candidati = [m.bodyVuoto, m.bodyOrig && filtriVuoti(m.bodyOrig.filter) ? m.bodyOrig : null, m.body].filter(Boolean);
    let base = null;
    const P = Number(LS.get('pstPdpMaxRighe')) || m.ps || 10;
    let dimEff = null;
    const pagine = {};
    for (let n = 0, p = m.minPage || 0; n < 40; n++, p++) {
      const url = m.raw || ((m.orig || '') + m.url);
      let r = null;
      for (const c of base ? [base] : candidati) {
        const body = JSON.parse(JSON.stringify(c)); body.paging.page = p; body.paging.pageSize = P;
        r = await invia('POST', url, {}, JSON.stringify(body));
        if (r.stato === 200) { base = c; break; }
        if (r.stato !== 400) break;
      }
      if (!r || r.stato !== 200) return rifiutoDiretto('elenco', r, url);
      let j = null; try { j = JSON.parse(r.testo); } catch (e) { return rifiutoDiretto('elenco', Object.assign({}, r, { esiti: r.esiti + ' (risposta non JSON)' }), url); }
      const items = j && j.result && j.result.items; if (!Array.isArray(items)) return rifiutoDiretto('elenco', null, url);
      pagine[p] = items;
      // il portale può restituire pagine più piccole di quelle chieste: l’elenco finisce con una pagina più corta della prima
      if (dimEff == null) dimEff = items.length;
      if (!items.length || items.length < dimEff) break;
    }
    direttoOk('elenco');
    return { pagine, dim: P };
  }
  // filtri della richiesta senza valori (a parte il tipo di elenco): la richiesta riguarda l’elenco intero
  function filtriVuoti(f) {
    let pieno = false;
    const giu = v => { if (pieno || v == null) return; if (typeof v === 'object') Object.keys(v).forEach(k => giu(v[k])); else if (v !== '' && v !== false) pieno = true; };
    Object.keys(f || {}).forEach(k => { if (k !== 'autorizzatiType') giu(f[k]); });
    return !pieno;
  }
  // lettura completa di un elenco: diretta se possibile, altrimenti facendo scorrere le pagine all’applicazione
  async function leggiListaCompleta(lista, continua, avanza) {
    let r = null;
    const pd = await elencoDiretto(lista);
    if (pd) {
      const prec = MEM.pagina;
      MEM.passo = nuovoPasso(lista); MEM.visti = {};
      for (const k of Object.keys(pd.pagine)) memorizza(pd.pagine[k], false, lista, null, { n: Number(k), dim: pd.dim });
      MEM.pagina = prec;   // le righe visibili nell’applicazione restano quelle di prima
      r = { completo: true, pagine: Object.keys(pd.pagine).length, diretto: true };
      // lettura diretta completa (fino a una pagina più corta): il numero letto diventa il totale dell’elenco
      MEM.passo.diretto = true;
    }
    if (!r) {
      // la raccolta parte prima di aprire l’elenco, così si conserva anche la prima pagina che l’applicazione chiede da sé
      MEM.passo = nuovoPasso(lista); MEM.visti = {};
      if (!(await assicuraLista(lista))) { MEM.passo = null; MEM.visti = null; return { completo: false, motivo: 'elenco non raggiunto', pagine: 0, items: {} }; }
      r = await scorri(continua, avanza);
      // elenco di una sola pagina già aperto: l’applicazione non lo richiede di nuovo, si preme il suo “Aggiorna Elenco”
      if (!Object.keys(MEM.passo.pagine).length && continua()) {
        const ag = Array.from(document.querySelectorAll('button, a')).find(b => /aggiorna\s+elenco/i.test(b.textContent || '') && !(pannello && pannello.contains(b)));
        if (ag) { ag.click(); await finche(() => Object.keys(MEM.passo.pagine).length, 10000, 200); await attendi(300); }
      }
      // ultima risorsa: le righe visibili, se l’elenco ha una sola pagina e le righe corrispondono all’ultima risposta ricevuta
      const next = document.querySelector('p-paginator .ui-paginator-next, p-paginator .p-paginator-next');
      const unica = !next || next.classList.contains('ui-state-disabled') || next.classList.contains('p-disabled');
      if (!Object.keys(MEM.passo.pagine).length && unica && MEM.pagina && MEM.pagina.length === righeLista().length && listaCorrente() === lista) {
        const el = leggiElenco() || { items: {} };
        const its = MEM.pagina.map(id => el.items[id]).filter(Boolean);
        if (its.length === MEM.pagina.length) annotaPagina(MEM.passo, its, { n: 0 });
      }
      if (!Object.keys(MEM.passo.pagine).length) r = Object.assign({}, r, { completo: false, motivo: 'nessuna risposta dell’applicazione' });
    }
    const ps = MEM.passo, items = {};
    for (const k of Object.keys(ps.pagine)) for (const it of ps.pagine[k]) if (it && it.identificativo) items[it.identificativo] = it;
    r.items = items; r.righe = statistiche(ps).righe; r.dim = ps.dim;
    if (r.completo && continua()) fissaLista(lista, ps.ids, ps);
    MEM.passo = null; MEM.visti = null;
    return r;
  }
  const Maiusc = t => t.charAt(0).toUpperCase() + t.slice(1);
  const esitoLettura = (lista, r) => Maiusc(NOME_LISTA[lista]) + ': ' + Object.keys(r.items).length + (r.diretto ? ' con lettura diretta' : ' in ' + r.pagine + ' pagine') + ' (' + r.righe + ' righe ricevute' + (r.dim ? ', ' + r.dim + ' per pagina' : '') + ').';

  // ---------- aggiornamento completo ----------
  // Unica procedura per “Aggiorna”, “Controlla ora” e il controllo automatico: elenchi, udienze (Stato), depositi con i loro
  // esiti, nomi mancanti. Ogni lettura è diretta (richieste al server); le pagine dell’applicazione si aprono solo se la
  // lettura diretta non è disponibile e l’aggiornamento è stato chiesto a mano. “Interrompi” (interrompiTutto) ferma tutto
  // subito e una lettura interrotta non registra nulla, quindi non produce novità.
  async function aggiornamento(manuale, scrivi) {
    const g = MEM.stop, attivo = () => MEM.stop === g && aggInCorso;
    const esiti = [], completi = {}, ctl = String(Date.now()); MEM.ctl = ctl;
    const mostra = t => scrivi(esiti.concat(t ? [t] : []).join(' '));
    try {
      // 1. elenchi
      for (const lista of ['attivi', 'definiti']) {
        if (!attivo()) break;
        mostra('Leggo l’elenco dei ' + NOME_LISTA[lista] + '…');
        if (!manuale && !direttoPossibileElenco(lista)) { esiti.push(Maiusc(NOME_LISTA[lista]) + ': lettura diretta non disponibile, elenco non controllato (usa “Aggiorna”).'); continue; }
        const r = await leggiListaCompleta(lista, attivo, p => mostra('Elenco dei ' + NOME_LISTA[lista] + ': pagina ' + p + '…'));
        if (r.completo && attivo()) { completi[lista] = true; esiti.push(esitoLettura(lista, r) + ' ' + nvConfronta(lista, r.items, ctl).testo); }
        else if (attivo()) esiti.push(Maiusc(NOME_LISTA[lista]) + ': lettura non completa (' + r.motivo + '), nessun confronto.');
      }
      if (completi.attivi && completi.definiti && attivo()) { const n = potaElenco(); if (n) esiti.push('Tolti dalla copia locale ' + n + ' procedimenti non più presenti negli elenchi.'); }
      const el = leggiElenco() || { items: {} };
      const inCorsoIds = Object.values(el.items).filter(it => !(it.definito || it.archiviato) && !(((el.liste || {}).definiti || {})[it.identificativo])).map(it => it.identificativo);
      // 2. udienze: Stato dei procedimenti in corso, anche con lo Stato “non abilitato”
      if (attivo()) esiti.push(await perProcedimento('stato', inCorsoIds, 'Udienze', manuale, attivo, mostra));
      // 3. depositi: elenco generale, poi depositi dei procedimenti (anche definiti, se scelto nella pagina Depositi)
      if (attivo()) esiti.push(await depositiGenerali(manuale, attivo, mostra));
      if (attivo()) {
        const idsDep = LS.get('pstPdpDepDef') ? Object.keys(el.items) : inCorsoIds;
        esiti.push(await perProcedimento('depositi', idsDep, 'Depositi', manuale, attivo, mostra));
        const d = depLeggi(); d.ultimo = new Date().toISOString(); LS.set(DEP_K, d);
      }
      // 4. nomi completi che mancano ancora
      if (attivo()) esiti.push(await leggiNomiMancanti(mostra, manuale, attivo));
    } catch (e) { esiti.push('Errore: ' + e.message + '.'); }
    MEM.visti = null; MEM.passo = null; MEM.ctl = null;
    const interrotto = MEM.stop !== g;
    if (interrotto) esiti.push('Aggiornamento interrotto: le letture in corso non sono state registrate.');
    return { testo: esiti.filter(Boolean).join(' '), interrotto, completo: !interrotto && completi.attivi && completi.definiti };
  }
  function direttoPossibileElenco(lista) {
    if (NO().elenco || !MEM.hdApp) return false;
    return Object.values(LS.get('pstPdpModelli') || {}).some(x => x && x.lista === lista && x.url && x.body && x.body.paging);
  }
  // una sezione (Stato o Depositi) per ogni procedimento indicato
  async function perProcedimento(sez, ids, nome, manuale, attivo, mostra) {
    if (!ids.length) return '';
    if (!direttoPossibile(sez) && !manuale) return nome + ': lettura diretta non disponibile, non controllati (usa “Aggiorna”).';
    let ok = 0, ko = 0;
    for (let i = 0; i < ids.length && attivo(); i++) {
      mostra(nome + ': ' + (i + 1) + ' di ' + ids.length + (direttoPossibile(sez) ? '' : ' (aprendo le pagine dell’applicazione)') + (ko ? ', senza risposta ' + ko : '') + '…');
      try { (await leggiSezione(ids[i], sez, true)) ? ok++ : (attivo() && ko++); } catch (e) { ko++; }
    }
    return nome + ': letti per ' + ok + ' procedimenti' + (ko ? ', senza risposta ' + ko : '') + '.';
  }
  // elenco generale dei depositi: diretto; la prima volta, a mano, si apre la pagina dell’applicazione per impararne la richiesta
  async function depositiGenerali(manuale, attivo, mostra) {
    let n = null;
    if (direttoPossibile('depgen')) n = await elencoGeneraleDiretto();
    if (n == null && manuale && attivo() && !NO().depgen) {
      mostra('Depositi: apro una volta l’elenco generale dell’applicazione per impararne la richiesta…');
      const prima = location.pathname + location.search, d0 = depLeggi().oraGen;
      history.pushState({}, '', PERC + 'depositi'); window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      await finche(() => depLeggi().oraGen !== d0, 15000, 250);
      if (direttoPossibile('depgen') && attivo()) n = await elencoGeneraleDiretto();
      history.pushState({}, '', prima); window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      await attendi(500);
    }
    return n != null ? 'Elenco generale dei depositi: ' + n + '.' : (attivo() ? 'Elenco generale dei depositi non letto.' : '');
  }
  // “Aggiorna” nel pannello
  async function aggiorna() {
    if (aggInCorso) { interrompiTutto(); return; }
    if (occupato()) { messaggio('Attendi la fine dell’operazione in corso.'); return; }
    aggInCorso = true; MEM.stop++;
    const bt = pannello && pannello.querySelector('[data-a]'); if (bt) bt.textContent = 'Interrompi';
    const r = await aggiornamento(true, t => messaggio(t));
    aggInCorso = false; if (bt) bt.textContent = 'Aggiorna';
    registraControllo(r);
    messaggio(r.testo);
    disegna();
  }
  function registraControllo(r) {
    const s = nvLeggi(); s.ultimoEsito = r.testo; s.ultimoTentativo = new Date().toISOString();
    if (r.completo) s.ultimoControllo = s.ultimoTentativo;
    // interrotto dall’utente: il controllo automatico non riparte prima del prossimo intervallo
    if (r.interrotto) s.sospesoFino = new Date(Date.now() + NV_ORE * 36e5).toISOString();
    nvScrivi(s); nvBadge(); homeCard();
  }

  // ---------- interfaccia ----------
  const fmt = d => String(fmtDT(d) || '').slice(0, 10);
  const iso = d => { const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(d || ''); return m ? m[3] + m[2] + m[1] : String(d || ''); };
  const unici = a => [...new Set(a.filter(Boolean))];

  // ---------- reati contestati ----------
  // Il nome del campo non è noto con certezza: si cercano le chiavi che parlano di reati o imputazioni, in qualsiasi punto della risposta.
  const RX_REATI = /reat|imputaz|qualificaz|contestaz/i;
  const RX_NO_REATO = /^(id|identificativ|data|numero|totale|flag|is[A-Z]|has[A-Z]|codice)/;
  function fmtReato(o) {
    if (o == null) return '';
    if (typeof o !== 'object') return String(o).trim();
    const f = piatto(o, '', {});
    const ult = k => k.split('.').pop().replace(/\[[^\]]*\]/g, '');
    const pick = re => { for (const k of Object.keys(f)) if (re.test(ult(k))) return f[k]; return ''; };
    const art = pick(/^(articolo|numeroArticolo|art)$/i), co = pick(/^comma$/i), le = pick(/^lettera$/i);
    const fonte = pick(/^(descrizioneFonte|fonte|siglaFonte|descrizioneLegge|legge|descrizioneNorma|norma|descrizioneCodice|codiceFonte)$/i);
    const des = pick(/^(descrizione|descrizioneReato|titolo|titoloReato|descrizioneBreve|descrizioneEstesa|testo|reato)$/i);
    let t = [art && 'art. ' + art, co && 'co. ' + co, le && 'lett. ' + le, fonte].filter(Boolean).join(' ');
    if (des && des !== t) t = t ? t + ' – ' + des : des;
    if (!t) t = Object.keys(f).filter(k => !RX_NO_REATO.test(ult(k)) && !/^(true|false)$/.test(f[k])).map(k => f[k]).join(' ');
    return t.trim();
  }
  function reatiIn(v, escludi, out, prof) {
    out = out || []; prof = prof || 0;
    if (!v || typeof v !== 'object' || prof > 7) return out;
    if (Array.isArray(v)) { v.forEach(x => reatiIn(x, escludi, out, prof + 1)); return out; }
    for (const k of Object.keys(v)) {
      if (escludi && escludi.indexOf(k) >= 0) continue;
      const x = v[k];
      if (RX_REATI.test(k)) {
        if (Array.isArray(x)) x.forEach(e => { const t = fmtReato(e); if (t) out.push(t); });
        else if (x && typeof x === 'object') { const t = fmtReato(x); if (t) out.push(t); }
        else if (x != null && x !== '' && typeof x !== 'boolean' && !RX_NO_REATO.test(k)) out.push(String(x).trim());
      } else if (x && typeof x === 'object') reatiIn(x, escludi, out, prof + 1);
    }
    return [...new Set(out)];
  }
  // righe dell’elenco originale: selettore preciso e, in mancanza, qualsiasi riga di tabella PrimeNG con le iniziali dei soggetti
  const SEL_LISTA = 'app-procedimenti-view tbody.ui-table-tbody > tr.ui-selectable-row';
  const righeLista = () => {
    let r = Array.from(document.querySelectorAll(SEL_LISTA));
    if (!r.length) r = Array.from(document.querySelectorAll('tbody.ui-table-tbody > tr, tbody.p-datatable-tbody > tr')).filter(x => x.querySelector('app-soggetti-iniziali'));
    return r.filter(x => !pannello || !pannello.contains(x));
  };
  // a quale procedimento in memoria corrisponde una riga dell’elenco originale (numero/anno di registro e ufficio)
  function itemDiRiga(tr) {
    const el = leggiElenco(); if (!el) return null;
    const righe = righeLista(), i = righe.indexOf(tr);
    if (MEM.pagina && MEM.pagina.length === righe.length && i >= 0 && el.items[MEM.pagina[i]]) return el.items[MEM.pagina[i]];
    // in mancanza: numero e anno di registro nel testo della riga (si tolgono punti e spazi, il portale può scrivere 2.730/2025)
    const t = tr.textContent.replace(/[.\s ]/g, '');
    const prova = (i2, a, b) => new RegExp('(^|\\D)' + a + '/' + b + '(\\D|$)').test(t);
    const cand = Object.values(el.items).filter(it => (it.iscrizioniRegistro || []).some(x => x.numero != null && (prova(0, x.numero, x.anno) || prova(0, x.anno, x.numero))));
    if (cand.length < 2) return cand[0] || null;
    const t2 = tr.textContent.replace(/\s+/g, ' ');
    return cand.find(it => (it.iscrizioniRegistro || []).some(x => x.ufficio && x.ufficio.ufficio && t2.indexOf(x.ufficio.ufficio) >= 0)) || cand[0];
  }

  const rottaLista = lista => {
    if (lista === 'attivi') return PERC + 'procedimenti-autorizzati';
    const ld = document.querySelector('a[href*="definiti"]');
    try { if (ld) return new URL(ld.getAttribute('href'), document.baseURI).pathname; } catch (e) {}
    return PERC + 'procedimenti-autorizzati-definiti';
  };
  // porta l’applicazione sull’elenco richiesto (sotto il pannello) e attende che le righe siano quelle nuove
  // pagina dell’elenco vera e propria: la scheda di un procedimento (…/procedimenti-autorizzati/<id>/…) ha anche lei
  // tabelle con le iniziali dei soggetti, ma non è l’elenco
  const suElenco = lista => /\/procedimenti-autorizzati(-definiti)?\/?$/i.test(location.pathname) && listaCorrente() === lista;
  async function assicuraLista(lista) {
    if (suElenco(lista) && righeLista().length) return true;
    const firma0 = suElenco(lista) ? righeLista().map(r => r.textContent).join('|') : '';
    // se è aperta una finestra dell’applicazione (dialogo), si chiude prima di cambiare pagina
    document.querySelectorAll('.ui-dialog .ui-dialog-titlebar-close, .p-dialog .p-dialog-header-close').forEach(b => { if (!(pannello && pannello.contains(b))) try { b.click(); } catch (e) {} });
    history.pushState({}, '', rottaLista(lista));
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    let ok = await finche(() => suElenco(lista) && righeLista().length && righeLista().map(r => r.textContent).join('|') !== firma0, 12000, 250);
    // se il cambio di indirizzo non basta (l’applicazione resta sulla scheda), si passa dalla home e si usa il suo collegamento
    if (!ok) {
      history.pushState({}, '', PERC.replace(/consultazioni\/?$/, '') + 'home'); window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      await attendi(1200);
      const a = Array.from(document.querySelectorAll('a, button')).find(x => !(pannello && pannello.contains(x)) && (lista === 'attivi' ? /elenco dei procedimenti autorizzati/i : /definiti/i).test(x.textContent || ''));
      if (a) a.click(); else { history.pushState({}, '', rottaLista(lista)); window.dispatchEvent(new PopStateEvent('popstate', { state: {} })); }
      ok = await finche(() => suElenco(lista) && righeLista().length, 12000, 250);
    }
    await attendi(1000);
    return !!ok;
  }

  const isPM = i => !!i && (i.codiceUfficioRegistro === 'PM' || /^PM/i.test(String(i.ufficoRegistroAmbito || '')) || /^PM/i.test(String((i.ufficio || {}).codiceTipoUfficioAmbito || '')) || /procura/i.test(String((i.ufficio || {}).ufficio || '')));
  function riga(it, nomiTutti) {
    const isc = it.iscrizioniRegistro || [];
    const nomiR = (nomiTutti || {})[it.identificativo] || {};
    const sogg = (it.inizialiSoggetti || []).map(s => ({ sid: s.identificativo, rid: s.idRegeWeb, abbr: s.abbreviazione || '', parte: s.descrizioneTipoParte || '', }));
    const nomiDi = s => nomiR[s.sid] || nomiR[String(s.rid)] || [];
    const magDi = i => { const m = i.magistrato || {}; return m.nominativo || [m.nome, m.cognome].filter(Boolean).join(' '); };
    // una riga per iscrizione: numero, ufficio e magistrato restano allineati
    const linee = isc.map(i => ({ reg: ((i.codiceTipoRegistro || '') + ' ' + i.numero + '/' + i.anno).trim(), uff: (i.ufficio && i.ufficio.ufficio) || '', mag: magDi(i),
      lab: i.codiceUfficioRegistro || i.ufficoRegistroAmbito || '', pm: isPM(i) }));
    // iscrizione di riferimento per l’ordinamento: quella del PM se c’è, altrimenti la più vecchia (anno, poi numero)
    const anz = i => (Number(i.anno) || 9999) * 1e7 + (Number(i.numero) || 0);
    const primo = isc.filter(isPM).sort((a, b) => anz(a) - anz(b))[0] || isc.slice().sort((a, b) => anz(a) - anz(b))[0] || {};
    const nomiTesto = sogg.map(x => nomiDi(x).join(', ')).filter(Boolean).concat(nomiR['*'] || []);
    return {
      id: it.identificativo, linee,
      registro: linee.map(l => l.reg).join(' | '),
      chiave: (Number(primo.anno) || 0) * 1e7 + (Number(primo.numero) || 0), rif: primo,
      ufficio: unici(linee.map(l => l.uff)).join(' | '),
      magistrato: unici(linee.map(l => l.mag)).join(' | '),
      soggetti: sogg.map(x => x.abbr + (x.parte ? ' (' + x.parte + ')' : '') + (nomiDi(x).length ? ': ' + nomiDi(x).join(', ') : '')).join('; ') + (nomiR['*'] ? ' – ' + nomiR['*'].join(', ') : ''),
      nomiTesto,
      sogg, nomiR, nomiDi,
      nomina: fmt(it.dataNomina),
      chiusa: !!(it.archiviato || it.definito),
      stato: (it.archiviato ? 'Archiviato' : it.definito ? 'Definito' + (it.dataDefinizione ? ' ' + fmt(it.dataDefinizione) : '') : 'In corso') + (it.faulted ? ' ⚠' : ''),
      iter: it.descrizioneIter || ''
    };
  }
  // gruppo: “isc” una riga per iscrizione, “sog” una riga per soggetto, “proc” una cella sola per il procedimento
  const COLONNE = [
    ['registro', 'Registro', r => r.chiave, 'isc', r => r.linee.map(l => l.reg)],
    ['ufficio', 'Ufficio', r => r.ufficio.toLowerCase(), 'isc', r => r.linee.map(l => l.uff)],
    ['magistrato', 'Magistrato', r => r.magistrato.toLowerCase(), 'isc', r => r.linee.map(l => l.mag)],
    ['iniziali', 'Iniziali', r => r.sogg.map(x => x.abbr).join(' ').toLowerCase(), 'sog', r => r.sogg.map(x => x.abbr)],
    ['nome', 'Nome', r => (r.nomiTesto.join(' ') || '~').toLowerCase(), 'sog', r => r.sogg.map(x => r.nomiDi(x).join(', '))],
    ['ruolo', 'Ruolo', r => r.sogg.map(x => x.parte).join(' ').toLowerCase(), 'sog', r => r.sogg.map(x => x.parte)],
    ['nomina', 'Nomina', r => iso(r.nomina), 'proc', r => [r.nomina]],
    ['udienza', 'Prossima udienza', r => prossimaUdienza(r.id) || '~', 'proc', r => { const u = prossimaUdienza(r.id); if (!u) return ['']; const t = fmtDT(u).split(' '); return t[1] ? [t[0], 'ore ' + t[1]] : [t[0]]; }],
    ['stato', 'Stato', r => r.stato.toLowerCase(), 'proc', r => [r.stato]],
    ['iter', 'Iter', r => r.iter.toLowerCase(), 'proc', r => [r.iter]]
  ];

  function messaggio(t) { if (pannello) pannello.querySelectorAll('[data-m]').forEach(e => { e.textContent = t; }); }

  function vai(percorso) {
    chiudi();
    history.pushState({}, '', percorso);
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }

  function disegna() {
    if (caricando) return;
    try {
      disegnaInt();
      const lista = pannello && pannello.querySelector('[data-el]'), sc = pannello && pannello.querySelector('[data-sc]');
      if (vista.tipo === 'scheda') disegnaScheda();
      else if (vista.tipo === 'novita') disegnaNovita();
      else if (vista.tipo === 'depositi') disegnaDepositi();
      else if (vista.tipo === 'impostazioni') disegnaImpostazioni();
      else if (lista) { lista.style.display = ''; sc.style.display = 'none'; }
    } catch (e) { D.errore = 'disegno: ' + (e && e.message || e); diag(); }
  }
  function diag() {
    if (!pannello) return;
    pannello.querySelector('[data-d]').textContent = 'Diagnostica · chiamate viste: ' + D.xhr + ' · elenchi intercettati: ' + D.lista + ' · risposte lette: ' + D.risposte + ' · procedimenti in memoria: ' + D.elementi + ' · campi della risposta elenco: ' + (D.chiavi || '-') + ' · ultima POST: ' + (D.post || '-') + (D.errore ? ' · errore: ' + D.errore : '') + ' · richiesta salvata: ' + (LS.get('pstPdpModelli') ? 'sì' : 'no') + ' · aggiornamento: ' + (D.agg || '-') + ' · lettura diretta: ' + (D.diretto || (MEM.hdApp ? 'non ancora provata' : 'in attesa delle intestazioni dell’applicazione')) +
      (() => { const an = MEM.hdAnalisi; if (!an) return ''; const m = Object.keys(an.mutevoli); return ' · intestazioni dell’applicazione: ' + Object.keys(an.nomi).join(', ') + ' (su ' + an.n + ' richieste; cambiano a ogni richiesta: ' + (m.length ? m.join(', ') : 'nessuna') + ')'; })() +
      ' · nomi dei cookie leggibili: ' + (String(document.cookie || '').split(/;\s*/).map(c => c.split('=')[0]).filter(Boolean).join(', ') || 'nessuno') + ' · nomi: ' + (D.nomi || '-') + ' · indirizzo API: ' + (D.host || '-') + (D.det ? ' · dettaglio: ' + D.det : '') + ' · richiesta nomi: ' + (() => { const t = LS.get('pstPdpTemplNomi'); return t ? t.metodo + ' ' + t.url : 'non appresa'; })();
  }
  // ---------- colonne ridimensionabili ----------
  // Si trascina il bordo destro di un’intestazione; le larghezze restano salvate. Doppio clic sul bordo: larghezze automatiche.
  // ogni tabella che compare nella scheda si mette in un contenitore largo quanto la scheda, con scorrimento orizzontale proprio
  function avvolgiTabelle(radice) {
    [].slice.call(radice.querySelectorAll('table')).forEach(t => {
      if (!t.parentNode || (t.parentNode.classList && t.parentNode.classList.contains('pstAvvolto'))) return;
      const w = document.createElement('div'); w.className = 'pstAvvolto';
      t.parentNode.insertBefore(w, t); w.appendChild(t);
    });
  }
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
  // ripartizione fra i due elenchi del portale: in memoria, dichiarati dal portale, presenti in entrambi
  function conteggioListe(el, tutte) {
    if (!el) return '';
    const li = el.liste || {}, tot = el.totali || {}, a = li.attivi || {}, d = li.definiti || {};
    const nA = Object.keys(a).length, nD = Object.keys(d).length;
    if (!nA && !nD) return ' · elenchi di provenienza non ancora noti: premi “Aggiorna”';
    const parte = (n, t) => n + (t != null && t !== n ? ' (il portale ne indica ' + t + ')' : '');
    const entrambi = Object.keys(a).filter(id => d[id]).length;
    const ignoti = tutte.filter(r => !a[r.id] && !d[r.id]).length;
    let t = ' · in corso ' + parte(nA, tot.attivi) + ', definiti ' + parte(nD, tot.definiti);
    if (entrambi) t += ', di cui ' + entrambi + ' presenti in entrambi gli elenchi (contati una volta sola)';
    if (ignoti) t += ', ' + ignoti + ' di provenienza non nota';
    for (const l of ['attivi', 'definiti']) {
      const rg = (el.righe || {})[l]; if (!rg || rg.righe === Object.keys(li[l] || {}).length) continue;
      t += ' · ' + NOME_LISTA[l] + ': ' + rg.righe + ' righe ricevute dal portale';
      if (rg.uguali) t += ', ' + rg.uguali + ' ripetute identiche (pagine sovrapposte: alcuni procedimenti possono mancare)';
      if (rg.diverse) t += ', ' + rg.diverse + ' riferite a procedimenti già presenti con dati diversi (campi: ' + rg.campi.join(', ') + ')';
    }
    if ((tot.attivi != null && nA < tot.attivi) || (tot.definiti != null && nD < tot.definiti)) t += ' · lettura incompleta (il portale indica più procedimenti di quelli letti): premi “Aggiorna”';
    return t;
  }
  function disegnaInt() {
    if (!pannello) return;
    const el = leggiElenco();
    const nomiTutti = LS.get('pstPdpNomi') || {};
    const tutte = el ? Object.values(el.items).map(i => riga(i, nomiTutti)) : [];
    const q = (pannello.querySelector('[data-q]').value || '').trim().toLowerCase();
    const vediCorso = pannello.querySelector('[data-fc]').checked, vediDef = pannello.querySelector('[data-fd]').checked;
    SS.set('pstPdpFiltro', q);
    LS.set('pstPdpMostra', { corso: vediCorso, def: vediDef }); LS.del('pstPdpNascondi');
    const ord = LS.get('pstPdpOrd') || { c: 'nomina', d: -1 };
    const col = COLONNE.find(c => c[0] === ord.c) || COLONNE.find(c => c[0] === 'nomina');
    let v = tutte.filter(r => (r.chiusa ? vediDef : vediCorso) && (!q || [r.registro, r.linee.map(l => l.uff + ' ' + l.mag).join(' '), r.soggetti, r.nomiTesto.join(' '), r.nomina, r.stato, r.iter].join(' ').toLowerCase().includes(q)));
    v.sort((a, b) => { const x = col[2](a), y = col[2](b); return (x < y ? -1 : x > y ? 1 : 0) * ord.d; });
    pannello.querySelector('[data-c]').textContent = v.length + ' di ' + tutte.length + ' procedimenti' + conteggioListe(el, tutte) +
      (el && el.aggiornato ? ' · dati del ' + new Date(el.aggiornato).toLocaleString('it-IT') : '');
    diag();
    const ko = SS.get('pstPdpNomiKo') || [], boxKo = pannello.querySelector('[data-ko]');
    boxKo.innerHTML = '';
    if (ko.length) {
      const dt = h('details', 'margin-bottom:6px'); dt.appendChild(h('summary', 'cursor:pointer;color:#a60', 'Nomi non letti nell’ultima lettura: ' + ko.length + ' (procedimento · iniziali · motivo)'));
      ko.forEach(x => dt.appendChild(h('div', 'font-size:12px;color:#445;padding:1px 0 1px 14px', x)));
      boxKo.appendChild(dt);
    }
    const t = pannello.querySelector('table');
    t.innerHTML = '';
    const th = t.createTHead().insertRow();
    for (const c of COLONNE) {
      const hd = document.createElement('th');
      hd.textContent = c[1] + (ord.c === c[0] ? (ord.d > 0 ? ' ▲' : ' ▼') : '');
      hd.style.cssText = 'cursor:pointer;text-align:left;border-bottom:2px solid #889;padding:4px 6px;position:sticky;top:0;background:#fff;white-space:nowrap';
      hd.addEventListener('click', () => { LS.set('pstPdpOrd', { c: c[0], d: ord.c === c[0] ? -ord.d : 1 }); disegna(); });
      th.appendChild(hd);
    }
    th.appendChild(h('th', 'position:sticky;top:0;background:#fff;border-bottom:2px solid #889'));
    colonneRidimensionabili(t, COLONNE.map(c => c[0]).concat('_azioni'), () => LS.get('pstPdpLarghezze'), w => { if (w) LS.set('pstPdpLarghezze', w); else LS.del('pstPdpLarghezze'); }, disegna);
    const tb = t.createTBody();
    const TD = 'padding:3px 6px;vertical-align:top';
    v.forEach((r, gi) => {
      const k = Math.max(r.linee.length, r.sogg.length, 1);
      const sfondo = gi % 2 ? '#f6f7fb' : '#fff';
      for (let j = 0; j < k; j++) {
        const tr = tb.insertRow();
        tr.style.cssText = 'background:' + sfondo + (j === 0 ? ';border-top:1px solid #b9bfd0' : '') + (r.chiusa ? ';color:#666' : '');
        tr.addEventListener('dblclick', () => apriScheda(r.id, 'panoramica'));
        for (const c of COLONNE) {
          if (c[3] === 'proc' && j > 0) continue;
          const td = tr.insertCell(); td.style.cssText = TD;
          if (c[3] === 'proc') {
            td.rowSpan = k;
            td.textContent = c[4](r).filter(Boolean).join('\n');
            if (c[0] === 'udienza') {
              td.style.whiteSpace = 'pre-line';   // data e, a capo, l’ora
              const pu = prossimaUdienza(r.id);
              if (!pu) { td.textContent = r.chiusa ? '' : '—'; td.style.color = '#aab'; td.title = 'Udienze non ancora lette: usa “Aggiorna”'; }
              else if ((new Date(pu) - new Date()) / 864e5 < 7) { td.style.fontWeight = '600'; td.style.color = '#b3261e'; }
            }
            continue;
          }
          if (c[3] === 'isc') {
            const l = r.linee[j]; if (!l) continue;
            if (c[0] === 'registro') {
              const a = h('a', 'cursor:pointer;color:#14c;font-weight:600;text-decoration:none;white-space:nowrap', l.reg);
              a.href = '#'; a.title = 'Apri la scheda del procedimento';
              a.addEventListener('click', ev => { ev.preventDefault(); apriScheda(r.id, 'panoramica'); });
              td.appendChild(a);
            } else td.textContent = c[0] === 'ufficio' ? l.uff : l.mag;
            continue;
          }
          const sg = r.sogg[j];
          if (!sg) { if (c[0] === 'nome' && j === 0 && r.nomiR['*']) td.textContent = r.nomiR['*'].join(', '); continue; }
          if (c[0] === 'iniziali') {
            const a = h('a', 'cursor:pointer;color:#14c;text-decoration:underline dotted;white-space:nowrap', sg.abbr || '?');
            a.href = '#'; a.title = 'Clic per rileggere dal portale nome e cognome delle parti';
            a.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); un(r.id); });
            td.appendChild(a);
          } else if (c[0] === 'nome') {
            const nn = r.nomiDi(sg);
            if (nn.length) { td.textContent = nn.join(', '); td.style.fontWeight = '600'; td.style.color = '#111'; }
            else td.appendChild(h('span', 'color:#aab', 'non letto'));
          } else td.textContent = sg.parte;
        }
        if (j > 0) continue;
        const az = tr.insertCell(); az.rowSpan = k; az.style.cssText = TD + ';white-space:nowrap';
        for (const [testo, sez] of [['Scheda', 'panoramica'], ['Udienze', 'udienze'], ['Depositi', 'depositi']]) {
          const b = h('button', 'margin-right:4px;cursor:pointer', testo);
          b.addEventListener('click', () => apriScheda(r.id, sez));
          az.appendChild(b);
        }
      }
    });
    pannello.__righe = v;
  }

  // ---------- novità: fascicoli aggiunti, rimossi o modificati ----------
  // Si conserva, in questo browser, una copia di ciò che l’elenco riporta per ciascun procedimento (registro, iniziali, iter, date, stato).
  // Ad ogni lettura completa dell’elenco si confronta con la copia precedente. Le novità restano finché non si segnano come lette.
  const NV_ORE = 6;
  const nvLeggi = () => { const s = LS.get('pstPdpNovita') || {}; s.snap = s.snap || {}; s.base = s.base || {}; s.voci = s.voci || []; if (s.auto == null) s.auto = true; return s; };
  const nvScrivi = s => { LS.set('pstPdpNovita', s); nvBadge(); };
  const nvNonLette = () => nvLeggi().voci.filter(v => !v.letto);
  const listaCorrente = () => /definit/i.test(location.pathname) ? 'definiti' : 'attivi';
  const NOME_LISTA = { attivi: 'procedimenti autorizzati', definiti: 'procedimenti definiti' };

  function piatto(v, pre, out) {
    if (Array.isArray(v)) {
      if (v.every(x => x == null || typeof x !== 'object')) { if (v.length) out[pre] = v.map(String).sort().join(', '); }
      else v.forEach((x, i) => { const k = x && typeof x === 'object' ? (x.identificativo || x.idRegeWeb || (x.numero != null ? x.numero + '/' + x.anno : null) || i) : i; piatto(x, pre + '[' + k + ']', out); });
    } else if (v && typeof v === 'object') Object.keys(v).forEach(k => piatto(v[k], pre ? pre + '.' + k : k, out));
    else if (v != null && v !== '') out[pre] = String(v);
    return out;
  }
  const etichetta = k => k.split('.').map(p => umano(p.replace(/\[[^\]]*\]/g, ''))).join(' › ');
  const vv = t => { if (t === 'true') return 'sì'; if (t === 'false') return 'no'; const x = /^\d{4}-\d{2}-\d{2}/.test(t) ? fmtDT(t) : t; return x.length > 70 ? x.slice(0, 70) + '…' : x; };
  function differenze(a, b) {
    const out = [], chiavi = new Set(Object.keys(a).concat(Object.keys(b)));
    for (const k of chiavi) {
      if (a[k] === b[k]) continue;
      if (a[k] === undefined) out.push(etichetta(k) + ': aggiunto ' + vv(b[k]));
      else if (b[k] === undefined) out.push(etichetta(k) + ': tolto (era ' + vv(a[k]) + ')');
      else out.push(etichetta(k) + ': ' + vv(a[k]) + ' → ' + vv(b[k]));
    }
    if (out.length > 12) { const n = out.length - 12; out.length = 12; out.push('… e altre ' + n + ' differenze'); }
    return out;
  }
  // Confronto prudente: un dato che manca nella lettura nuova (campo tolto o vuoto) di solito è una lettura imperfetta,
  // non un cambiamento: non è una novità e nella copia si conserva il valore precedente. Si ignorano i campi tecnici.
  const RX_VOLATILI = /(^|\.)(faulted|abilita\w*|isMarcato\w*|isTaundisponibile|urlDisponibilitaAtti|dataScadenzaDisponibilitaAtti)$/i;
  function confrontoPrudente(a, b) {
    const unito = Object.assign({}, b), d = {};
    for (const k of Object.keys(a)) if (b[k] === undefined) unito[k] = a[k];
    for (const k of Object.keys(b)) if (a[k] !== b[k] && !RX_VOLATILI.test(k)) d[k] = 1;
    const diff = differenze(a, unito).filter(t => Object.keys(d).some(k => t.indexOf(etichetta(k) + ':') === 0));
    return { diff, unito };
  }
  const titoloDi = it => { const r = riga(it, null); return { t: r.registro || it.identificativo, u: r.ufficio, s: (it.inizialiSoggetti || []).map(x => x.abbreviazione).filter(Boolean).join(' ') }; };

  // confronta la lettura completa di un elenco con la copia precedente; ctl identifica il controllo in corso
  function nvConfronta(lista, items, ctl) {
    const ids = Object.keys(items || {});
    const s = nvLeggi(), vecchio = s.snap[lista] || {}, primo = !s.base[lista];
    if (!ids.length) return { testo: 'Nessun dato letto dall’elenco dei ' + NOME_LISTA[lista] + ': nessun confronto.', n: 0 };
    if (!primo && ids.length < 0.5 * Object.keys(vecchio).length) return { testo: 'Lettura incompleta dell’elenco dei ' + NOME_LISTA[lista] + ' (' + ids.length + ' contro ' + Object.keys(vecchio).length + ' precedenti): nessun confronto.', n: 0 };
    const nuovo = {};
    for (const id of ids) nuovo[id] = Object.assign(titoloDi(items[id]), { f: piatto(items[id], '', {}) });
    const ora = new Date().toISOString(), voci = [];
    const nuova = (tipo, id, t, dettaglio) => voci.push({ k: ora + id + tipo, c: ctl, tipo, id, lista, t: t.t, u: t.u, s: t.s, quando: ora, dettaglio: dettaglio || [], letto: false });
    if (!primo) {
      for (const id of ids) {
        if (!vecchio[id]) nuova('aggiunto', id, nuovo[id]);
        else { const c = confrontoPrudente(vecchio[id].f, nuovo[id].f); nuovo[id].f = c.unito; if (c.diff.length) nuova('modificato', id, nuovo[id], c.diff); }
      }
      for (const id of Object.keys(vecchio)) if (!nuovo[id]) nuova('rimosso', id, vecchio[id]);
      // un procedimento che passa da un elenco all’altro nello stesso controllo è una sola novità
      const altre = s.voci.filter(v => v.c === ctl && v.lista !== lista && !v.letto);
      for (const v of voci.slice()) {
        const o = altre.find(x => x.id === v.id && ((x.tipo === 'rimosso' && v.tipo === 'aggiunto') || (x.tipo === 'aggiunto' && v.tipo === 'rimosso')));
        if (!o) continue;
        const verso = v.tipo === 'aggiunto' ? 'dai ' + NOME_LISTA[o.lista] + ' ai ' + NOME_LISTA[lista] : 'dai ' + NOME_LISTA[lista] + ' ai ' + NOME_LISTA[o.lista];
        voci.splice(voci.indexOf(v), 1);
        o.tipo = 'modificato'; o.dettaglio = ['Passato ' + verso]; o.lista = lista;
      }
    }
    s.snap[lista] = nuovo;
    s.base[lista] = s.base[lista] || ora;
    s.ultimo = ora;
    s.voci = voci.concat(s.voci).filter(v => !v.letto || Date.now() - new Date(v.quando) < 60 * 864e5).slice(0, 600);
    nvScrivi(s);
    if (aperto) disegna();
    const testo = primo ? 'Copia di partenza salvata per ' + ids.length + ' ' + NOME_LISTA[lista] + ': le novità compariranno dai prossimi controlli.'
      : voci.length ? voci.length + (lista === 'attivi' ? ' novità negli attivi.' : ' novità nei definiti.') : (lista === 'attivi' ? 'Nessuna novità negli attivi.' : 'Nessuna novità nei definiti.');
    return { testo, n: voci.length };
  }

  // “Controlla ora” e controllo automatico: la stessa procedura di “Aggiorna”, con una barra in alto e ritorno alla pagina di partenza
  let ctlInCorso = false;
  async function controllaNovita(manuale) {
    if (occupato()) return;
    ctlInCorso = true; aggInCorso = true; MEM.stop++;
    const origine = location.pathname + location.search;
    const barra = h('div', 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#223;color:#fff;padding:8px 14px;border-radius:8px;font:13px sans-serif;box-shadow:0 2px 12px rgba(0,0,0,.4);display:flex;gap:12px;align-items:center;max-width:80vw');
    const tx = h('span', null, 'Controllo novità…'); barra.appendChild(tx);
    barra.appendChild(pulsante('Interrompi', () => { interrompiTutto(); tx.textContent = 'Interrotto.'; }, 'cursor:pointer;padding:2px 10px'));
    document.body.appendChild(barra);
    const r = await aggiornamento(manuale, t => { tx.textContent = t.length > 160 ? '…' + t.slice(-160) : t; });
    try { if (location.pathname + location.search !== origine) { history.pushState({}, '', origine); window.dispatchEvent(new PopStateEvent('popstate', { state: {} })); } } catch (e) {}
    barra.remove();
    aggInCorso = false; ctlInCorso = false;
    registraControllo(r);
    if (aperto) disegna();
  }
  function avvioAutomatico() {
    const s = nvLeggi();
    if (!s.auto || !/\/home\/?$/.test(location.pathname) || occupato()) return;
    if (s.sospesoFino && Date.now() < new Date(s.sospesoFino)) return;
    // si conta anche un controllo non completato: non si ripete a ogni ritorno alla home
    const ult = [s.ultimoControllo, s.ultimoTentativo].filter(Boolean).map(x => +new Date(x));
    if (ult.length && Date.now() - Math.max.apply(null, ult) < NV_ORE * 36e5) return;
    controllaNovita(false);
  }

  function segna(chiavi, letto) {
    const s = nvLeggi();
    s.voci.forEach(v => { if (chiavi === 'tutte' || chiavi.indexOf(v.k) >= 0) v.letto = letto; });
    nvScrivi(s); homeCard(); if (aperto) disegna();
  }
  const ETICHETTA_TIPO = { aggiunto: ['Aggiunto', '#1d7a3a'], rimosso: ['Rimosso', '#b3261e'], modificato: ['Modificato', '#a65f00'], udienze: ['Udienze', '#1450a8'], depositi: ['Depositi', '#6a3fb0'] };
  function renderNovita(w, compatto) {
    const s = nvLeggi(), voci = compatto ? s.voci.filter(v => !v.letto) : s.voci;
    const el = leggiElenco();
    if (!voci.length) w.appendChild(h('div', 'color:#667;padding:6px 0', compatto ? 'Nessuna novità da leggere.' : 'Nessuna novità registrata.'));
    for (const v of voci) {
      const b = h('div', 'border:1px solid ' + (v.letto ? '#dde' : '#c7cde0') + ';border-left:5px solid ' + ETICHETTA_TIPO[v.tipo][1] + ';border-radius:6px;padding:6px 10px;margin:6px 0;background:' + (v.letto ? '#fafafa' : '#fff') + (v.letto ? ';color:#778' : ''));
      const t = h('div', 'display:flex;gap:8px;align-items:baseline;flex-wrap:wrap');
      t.appendChild(h('span', 'font-weight:700;color:' + ETICHETTA_TIPO[v.tipo][1], ETICHETTA_TIPO[v.tipo][0]));
      t.appendChild(h('span', 'font-weight:600', v.t));
      if (v.u) t.appendChild(h('span', 'color:#667', v.u));
      if (v.s) t.appendChild(h('span', 'color:#667', '· ' + v.s));
      t.appendChild(h('span', 'color:#889;font-size:11px;margin-left:auto', new Date(v.quando).toLocaleString('it-IT') + ' · ' + (v.lista === 'definiti' ? 'definiti' : 'attivi')));
      b.appendChild(t);
      for (const d of v.dettaglio) b.appendChild(h('div', 'font-size:12px;color:#445;margin-top:2px', d));
      const az = h('div', 'margin-top:4px;display:flex;gap:6px');
      if (el && el.items[v.id]) az.appendChild(pulsante('Apri scheda', () => { if (!aperto) apri(); apriScheda(v.id, v.tipo === 'depositi' ? 'depositi' : v.tipo === 'udienze' ? 'udienze' : 'panoramica'); }, 'cursor:pointer;padding:1px 8px;font-size:12px'));
      az.appendChild(pulsante(v.letto ? 'Segna da leggere' : 'Segna come letta', () => segna([v.k], !v.letto), 'cursor:pointer;padding:1px 8px;font-size:12px'));
      b.appendChild(az); w.appendChild(b);
    }
  }
  function disegnaNovita() {
    const box = pannello.querySelector('[data-sc]'), lista = pannello.querySelector('[data-el]');
    lista.style.display = 'none'; box.style.display = ''; box.innerHTML = '';
    const s = nvLeggi();
    const top = h('div', 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px');
    top.appendChild(pulsante('← Elenco', tornaElenco));
    top.appendChild(h('strong', 'font-size:18px', 'Novità sui fascicoli'));
    top.appendChild(pulsante('Controlla ora', () => controllaNovita(true)));
    top.appendChild(pulsante('Segna tutte come lette', () => segna('tutte', true)));
    const x = pulsante('Chiudi', chiudi); x.style.marginLeft = 'auto'; top.appendChild(x);
    box.appendChild(top);
    const lb = h('label', 'display:block;margin-bottom:6px'); const cb = h('input'); cb.type = 'checkbox'; cb.checked = !!s.auto;
    cb.addEventListener('change', () => { const t = nvLeggi(); t.auto = cb.checked; nvScrivi(t); });
    lb.appendChild(cb); lb.appendChild(document.createTextNode(' Controllo automatico quando apri la home del portale (al massimo ogni ' + NV_ORE + ' ore)'));
    box.appendChild(lb);
    box.appendChild(h('div', 'color:#667;font-size:12px;margin-bottom:8px', 'Ultimo controllo: ' + (s.ultimo ? new Date(s.ultimo).toLocaleString('it-IT') : 'mai') + (s.ultimoEsito ? ' · ' + s.ultimoEsito.replace(/\.+$/, '') : '') + '. Il confronto riguarda i dati dell’elenco (registro, iniziali, iter, date, stato) e le udienze dei procedimenti in corso; nuovi depositi o sentenze compaiono solo se cambiano quei dati.'));
    const m = h('div', 'color:#a00;margin-bottom:6px'); m.setAttribute('data-m', ''); box.appendChild(m);
    const lb2 = h('label', 'display:block;margin-bottom:8px'); const cb2 = h('input'); cb2.type = 'checkbox'; cb2.checked = !!SS.get('pstPdpNvLette');
    cb2.addEventListener('change', () => { SS.set('pstPdpNvLette', cb2.checked); disegna(); });
    lb2.appendChild(cb2); lb2.appendChild(document.createTextNode(' mostra anche le novità già lette')); box.appendChild(lb2);
    const w = h('div', 'max-width:1000px'); renderNovita(w, !SS.get('pstPdpNvLette')); box.appendChild(w);
  }
  function nvBadge() {
    const n = nvNonLette().length;
    if (btnApri) btnApri.textContent = 'Elenco procedimenti' + (n ? ' · ' + n + ' novità' : '');
    const b = pannello && pannello.querySelector('[data-nv]'); if (b) b.textContent = 'Novità' + (n ? ' (' + n + ')' : '');
  }
  // riquadro nella home del PDP, finché ci sono novità da leggere
  function homeCard() {
    const vecchio = document.getElementById('pstNovitaHome'); if (vecchio) vecchio.remove();
    if (!/\/home\/?$/.test(location.pathname) || !document.body) return;
    const n = nvNonLette().length, s = nvLeggi();
    if (!n) return;
    // ridotto dall’utente: resta una piccola etichetta, finché non arrivano altre novità
    if (SS.get('pstNvRidotto') === n) {
      const e = h('div', 'position:fixed;top:64px;right:12px;z-index:2147483647;background:#1450a8;color:#fff;padding:4px 12px;border-radius:14px;font:13px sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)', 'Novità (' + n + ')');
      e.id = 'pstNovitaHome'; e.title = 'Mostra le novità';
      e.addEventListener('click', () => { SS.del('pstNvRidotto'); homeCard(); });
      document.body.appendChild(e); return;
    }
    const c = h('div', 'position:fixed;top:64px;right:12px;width:380px;max-height:70vh;overflow:auto;z-index:2147483647;background:#fff;color:#111;border:1px solid #889;border-radius:8px;box-shadow:0 3px 16px rgba(0,0,0,.3);padding:10px 12px;font:13px sans-serif');
    c.id = 'pstNovitaHome';
    const t = h('div', 'display:flex;gap:8px;align-items:center;flex-wrap:wrap');
    t.appendChild(h('strong', 'font-size:15px', 'Novità sui fascicoli' + (n ? ' (' + n + ')' : '')));
    t.appendChild(pulsante('Controlla ora', () => controllaNovita(true), 'cursor:pointer;padding:1px 8px;font-size:12px;margin-left:auto'));
    t.appendChild(pulsante('Riduci', () => { SS.set('pstNvRidotto', n); homeCard(); }, 'cursor:pointer;padding:1px 8px;font-size:12px'));
    c.appendChild(t);
    if (n) { const b = h('div', 'margin:4px 0'); b.appendChild(pulsante('Segna tutte come lette', () => segna('tutte', true), 'cursor:pointer;padding:1px 8px;font-size:12px')); c.appendChild(b); }
    renderNovita(c, true);
    c.appendChild(h('div', 'color:#889;font-size:11px;margin-top:4px', 'Ultimo controllo: ' + (s.ultimo ? new Date(s.ultimo).toLocaleString('it-IT') : 'mai')));
    document.body.appendChild(c);
  }

  // ---------- scheda del procedimento ----------
  const SEZIONI = [['panoramica', 'Panoramica'], ['soggetti', 'Soggetti'], ['iscrizioni', 'Iscrizioni'], ['udienze', 'Udienze'], ['sentenze', 'Sentenze'], ['impugnazioni', 'Impugnazioni'], ['depositi', 'Depositi'], ['completi', 'Dati completi']];
  // udienze, sentenze e impugnazioni provengono tutte dalla pagina “Stato” del portale; i depositi dalla loro pagina
  const FONTE = { udienze: 'stato', sentenze: 'stato', impugnazioni: 'stato', depositi: 'depositi' };
  const fonteDi = sez => FONTE[sez] || null;
  const NOME_FONTE = { stato: 'stato del procedimento', depositi: 'depositi' };
  const ROTTE = { stato: id => PERC + 'procedimenti-autorizzati/' + id + '/procedimento-stato', depositi: id => PERC + 'depositi/' + id };
  const h = (tag, css, testo) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (testo != null) e.textContent = testo; return e; };
  const BTN = 'padding:5px 12px;cursor:pointer;border:1px solid #9aa;background:#f4f5fa;border-radius:5px;font:inherit';
  // Il portale scrive molte date come mezzanotte italiana espressa in UTC (“2024-02-05T23:00:00Z” = 6 febbraio 2024):
  // con l’indicazione del fuso (Z o +hh:mm), o senza fuso ma alle 22:00 o 23:00 esatte, la data si converte nell’ora locale.
  const RX_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i, RX_MEZZ = /^\d{4}-\d{2}-\d{2}T2[23]:00(:00(\.0+)?)?$/;
  const p2 = n => (n < 10 ? '0' : '') + n;
  const fmtDT = d => {
    if (typeof d === 'string' && (RX_UTC.test(d) || RX_MEZZ.test(d))) {
      const x = new Date(RX_UTC.test(d) ? d : d + 'Z');
      if (!isNaN(x)) return p2(x.getDate()) + '/' + p2(x.getMonth() + 1) + '/' + x.getFullYear() + (x.getHours() || x.getMinutes() ? ' ' + p2(x.getHours()) + ':' + p2(x.getMinutes()) : '');
    }
    return fmtDTsemplice(d);
  };
  const fmtDTsemplice = d => { const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(d || ''); return m ? m[3] + '/' + m[2] + '/' + m[1] + (m[4] && (m[4] !== '00' || m[5] !== '00') ? ' ' + m[4] + ':' + m[5] : '') : (d || ''); };
  const umano = k => { const s = String(k).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
  const sn = b => (b == null ? null : b ? 'sì' : 'no');
  const valore = v => typeof v === 'boolean' ? sn(v) : (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T|$)/.test(v)) ? fmtDT(v) : String(v);
  const vuoto = v => !(v instanceof Node) && (v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length));
  const corpoDi = r => (r && r.result ? (r.result.item !== undefined ? r.result.item : r.result.items !== undefined ? r.result.items : r.result) : r);

  function coppie(lista) {
    const dl = h('div', 'display:grid;grid-template-columns:minmax(150px,230px) 1fr;gap:3px 16px');
    for (const [k, v] of lista) {
      if (vuoto(v)) continue;
      dl.appendChild(h('div', 'color:#667;padding:2px 0', k));
      const c = h('div', 'padding:2px 0;word-break:break-word');
      if (v instanceof Node) c.appendChild(v); else c.textContent = v;
      dl.appendChild(c);
    }
    return dl;
  }
  function tabella(righe) {
    const col = [];
    for (const r of righe) for (const k of Object.keys(r)) if (!vuoto(r[k]) && col.indexOf(k) < 0) col.push(k);
    const t = h('table', 'border-collapse:collapse;width:100%;font-size:12px');
    const hr = t.createTHead().insertRow();
    for (const k of col) hr.appendChild(h('th', 'text-align:left;border-bottom:2px solid #99a;padding:3px 6px;color:#445', umano(k)));
    const tb = t.createTBody();
    for (const r of righe) { const tr = tb.insertRow(); tr.style.borderBottom = '1px solid #e3e3ea'; for (const k of col) { const td = tr.insertCell(); td.style.padding = '3px 6px'; td.textContent = vuoto(r[k]) ? '' : valore(r[k]); } }
    ridimScheda(t, 'generica');
    return t;
  }
  // visualizzazione generica di qualsiasi risposta del portale: nulla va perso, anche i campi che l’applicazione non mostra
  function albero(v) {
    if (vuoto(v)) return h('span', 'color:#999', '—');
    if (Array.isArray(v)) {
      if (v.every(x => x == null || typeof x !== 'object')) return h('span', null, v.map(valore).join(', '));
      const ogg = v.every(x => x && typeof x === 'object' && !Array.isArray(x));
      if (ogg && v.length > 1 && v.every(x => Object.values(x).every(y => y == null || typeof y !== 'object'))) return tabella(v);
      const w = h('div');
      v.forEach((x, i) => {
        const b = h('div', 'border-left:3px solid #cdd3e0;padding:3px 0 3px 10px;margin:5px 0');
        if (v.length > 1) b.appendChild(h('div', 'color:#889;font-size:11px', (i + 1) + ' di ' + v.length));
        b.appendChild(albero(x)); w.appendChild(b);
      });
      return w;
    }
    if (typeof v === 'object') return coppie(Object.keys(v).map(k => [umano(k), typeof v[k] === 'object' ? albero(v[k]) : (v[k] == null ? null : valore(v[k]))]));
    return h('span', null, valore(v));
  }

  function apriScheda(id, sez) {
    if (!pannello) return;
    if (vista.tipo !== 'scheda') pannello.__scroll = pannello.scrollTop;
    if (sez === 'stato') sez = 'udienze';
    vista = { tipo: 'scheda', id, sez: sez || 'panoramica' };
    SS.set('pstPdpVista', vista);
    disegna();
    pannello.scrollTop = 0;
    const f = fonteDi(vista.sez);
    if (f && !(MEM.sez[id] || {})[f]) leggiSezione(id, f);
  }
  function tornaElenco() {
    vista = { tipo: 'elenco' };
    SS.set('pstPdpVista', vista);
    disegna();
    pannello.scrollTop = pannello.__scroll || 0;
  }
  function vaiSezione(sez) {
    vista.sez = sez; SS.set('pstPdpVista', vista); disegna();
    const f = fonteDi(sez);
    if (f && !(MEM.sez[vista.id] || {})[f]) leggiSezione(vista.id, f);
  }

  // Stato e Depositi: l’estensione apre la pagina nell’applicazione sotto il pannello, ne legge le risposte e torna indietro
  async function leggiSezione(id, sez, quieto) {
    if (caricando || !ROTTE[sez]) return;
    caricando = sez + id;
    // Stato e Depositi: prima la lettura diretta, senza aprire la pagina
    if (sez === 'stato' || sez === 'depositi') {
      const gd = MEM.stop;
      let vd = null; try { vd = await sezioneDiretta(sez, id); } catch (e) { rifiutoDiretto(sez, null); }
      if (MEM.stop !== gd) { caricando = ''; return null; }   // interrotta: non si registra nulla
      if (vd) {
        (MEM.sez[id] = MEM.sez[id] || {})[sez] = { ora: new Date().toISOString(), voci: vd, diretta: true };
        SS.set('pstPdpSez', MEM.sez);
        // i nomi delle parti contenuti nelle risposte dirette (l’intercettazione ignora le richieste proprie)
        if (sez === 'stato') vd.forEach(v => { try { apprendi(v.m, v.raw || v.q, v.b, v.risp); } catch (e) {} });
        if (sez === 'stato') ricordaUdienze(id); else ricordaDepositi(id, true);
        caricando = '';
        if (quieto) return vd.length;
        messaggio(''); disegna();
        return vd.length;
      }
    }
    const voci = []; MEM.cat = voci;
    const g0 = MEM.stop;
    if (!quieto) { messaggio('Lettura di “' + (NOME_FONTE[sez] || sez) + '” dal portale…'); disegnaScheda(); }
    try {
      history.pushState({}, '', ROTTE[sez](id));
      window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      const t0 = Date.now(); voci.ultima = t0;
      while (Date.now() - t0 < 15000 && MEM.stop === g0) {
        await attendi(250);
        if (!voci.some(v => !v.fatto) && Date.now() - voci.ultima > 1500 && Date.now() - t0 > 2000) break;
      }
      // nello Stato si preme anche “Storico Udienze”, come farebbe l’utente, e se ne raccolgono le risposte
      if (sez === 'stato' && MEM.stop === g0) {
        const bt = Array.from(document.querySelectorAll('button')).find(x => /storico\s+udienze/i.test(x.textContent || '') && !pannello.contains(x));
        if (bt) {
          const k = voci.length, p0 = location.pathname; bt.click();
          const t2 = Date.now(); voci.ultima = t2;
          while (Date.now() - t2 < 8000 && MEM.stop === g0) { await attendi(250); if (voci.length > k && !voci.some(v => !v.fatto) && Date.now() - voci.ultima > 1200) break; }
          const dlg = document.querySelector('.ui-dialog');
          const ch = dlg && Array.from(dlg.querySelectorAll('button')).find(x => (x.textContent || '').trim() === 'Chiudi');
          if (ch) ch.click(); else if (dlg && dlg.querySelector('.ui-dialog-titlebar-close')) dlg.querySelector('.ui-dialog-titlebar-close').click();
          if (location.pathname !== p0) { history.back(); await attendi(600); }
          D.storico = 'pulsante premuto, ' + (voci.length - k) + ' chiamate';
        } else D.storico = 'pulsante non trovato';
      }
      // i depositi sono a pagine: prima la tendina al valore più alto, poi si scorre il paginatore fino all’ultima
      if (sez === 'depositi') { try { await righePerPaginaMassime(); } catch (e) {} }
      for (let n = 0; n < 80 && sez === 'depositi' && MEM.stop === g0; n++) {
        const next = document.querySelector('p-paginator .ui-paginator-next');
        if (!next || next.classList.contains('ui-state-disabled')) break;
        const k = voci.length; next.click();
        messaggio('Lettura dei depositi: pagina ' + (n + 2) + '…');
        const t1 = Date.now();
        while (Date.now() - t1 < 8000 && MEM.stop === g0) { await attendi(200); if (voci.length > k && voci.every(v => v.fatto)) break; }
        await attendi(300);
      }
    } catch (e) { messaggio('Lettura non riuscita: ' + e.message); }
    MEM.cat = null;
    try { history.back(); } catch (e) {}
    // lettura interrotta: le risposte raccolte possono essere parziali e non si registrano (eviterebbero false novità)
    if (MEM.stop !== g0) { caricando = ''; return null; }
    await attendi(600);
    // si tengono solo le risposte di questo fascicolo: si scartano quelle il cui indirizzo o richiesta cita un altro fascicolo
    // (risposte arrivate in ritardo dal procedimento letto prima, finestre rimaste aperte, aggiornamenti dell’elenco)
    const elx = leggiElenco() || { items: {} };
    const codici = it => [it.identificativo, it.identificativoFascicoloRegeWeb].filter(Boolean).map(String);
    const miei = codici(elx.items[id] || { identificativo: id });
    const altri = []; Object.values(elx.items).forEach(it => { if (it.identificativo !== id) codici(it).forEach(c => { if (miei.indexOf(c) < 0) altri.push(c); }); });
    const cita = (v, c) => contiene(v.u, c) || contiene(v.req ? JSON.stringify(v.req) : '', c);
    let scartate = 0;
    const utili = voci.filter(v => v.fatto).filter(v => {
      if (miei.some(c => cita(v, c))) return true;
      if (altri.some(c => cita(v, c))) { scartate++; return false; }
      // indirizzo e richiesta neutri: decide il contenuto della risposta
      let t = ''; try { t = JSON.stringify(v.risp) || ''; } catch (e) {}
      if (!miei.some(c => contiene(t, c)) && altri.some(c => contiene(t, c))) { scartate++; return false; }
      return true;
    }).map(v => ({ m: v.m, u: v.u, q: v.q, raw: v.raw, o: v.o, b: v.b, req: v.req, risp: v.risp, stato: v.stato }));
    if (scartate) D.scartate = (D.scartate || 0) + scartate;
    (MEM.sez[id] = MEM.sez[id] || {})[sez] = { ora: new Date().toISOString(), voci: utili };
    SS.set('pstPdpSez', MEM.sez);
    if (sez === 'stato') ricordaUdienze(id);
    if (sez === 'depositi') ricordaDepositi(id, false);
    if (utili.length && (sez === 'stato' || sez === 'depositi')) imparaSezione(sez, id, utili);
    caricando = '';
    if (quieto) return utili.length;
    messaggio(utili.length ? '' : 'Il portale non ha restituito dati per questa sezione. Prova “Apri nell’app”.');
    disegna();
    return utili.length;
  }

  // salva solo la forma dei dati (nomi dei campi, tipi, quantità), senza i valori
  function forma(v, liv) {
    if (v === null || v === undefined) return 'null';
    if (Array.isArray(v)) return v.length ? ['n=' + v.length, forma(v.reduce((m, x) => (x && typeof x === 'object' && Object.keys(x).length > Object.keys(m || {}).length ? x : (m === undefined ? x : m)), undefined), liv + 1)] : [];
    if (typeof v === 'object') { if (liv > 8) return '{…}'; const o = {}; for (const k of Object.keys(v)) o[k] = forma(v[k], liv + 1); return o; }
    return typeof v;
  }
  function salvaForma(sez, c) {
    const dati = { sezione: sez, ora: c.ora, voci: c.voci.map(v => ({ metodo: v.m, url: v.u.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '{id}'), stato: v.stato, richiesta: forma(v.req, 0), risposta: forma(v.risp, 0) })) };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(dati, null, 1)], { type: 'application/json' }));
    a.download = 'dati_' + sez + '_' + Date.now() + '.json';
    document.body.appendChild(a); a.click(); a.remove();
  }

  function pulsante(testo, f, css) { const b = h('button', css || BTN, testo); b.addEventListener('click', f); return b; }

  const vociDi = (id, sez) => ((MEM.sez[id] || {})[sez] || {}).voci || [];
  function depositiDi(id) {
    const m = {};
    for (const v of vociDi(id, 'depositi')) if (/elenco-depositi$/.test(v.u)) for (const x of (v.risp && v.risp.result && v.risp.result.items) || []) m[x.identificativo] = x;
    return Object.values(m).sort((a, b) => String(b.dataInvio).localeCompare(String(a.dataInvio)));
  }
  // il portale restituisce solo le udienze correnti: quelle già viste si conservano nel browser, così lo storico cresce a ogni lettura
  const chiaveUd = u => (u.idRegeWeb || '') + '|' + u.data;
  // cerca in qualsiasi risposta gli elenchi di udienze (oggetti con data e causale o aula)
  function cercaUdienze(v, out) {
    if (Array.isArray(v)) { if (v.some(e => e && typeof e === 'object' && e.data && ('descrizioneCausale' in e || 'aula' in e))) v.forEach(e => { if (e && e.data) out.push(e); }); else v.forEach(e => cercaUdienze(e, out)); }
    else if (v && typeof v === 'object') Object.keys(v).forEach(k => cercaUdienze(v[k], out));
    return out;
  }
  // data (aaaa-mm-gg) della prima udienza da oggi in poi, tra quelle lette e conservate nel browser
  // prossima udienza: data e ora complete (il confronto con oggi si fa sull’istante, il fuso lo gestisce fmtDT)
  function prossimaUdienza(id) {
    const ud = (LS.get('pstPdpUdienze') || {})[id] || {}, oggi = new Date(); oggi.setHours(0, 0, 0, 0);
    const istante = d => { const x = new Date(RX_UTC.test(d) || RX_MEZZ.test(d) ? (RX_UTC.test(d) ? d : d + 'Z') : d); return isNaN(x) ? null : x; };
    const d = Object.values(ud).map(u => String(u.data || '')).filter(x => { const t = istante(x); return t && t >= oggi; }).sort((a, b) => istante(a) - istante(b));
    return d[0] || '';
  }
  function udienzeLette(id) {
    const v = vociDi(id, 'stato');
    return v.length ? cercaUdienze(v.map(x => x.risp), []) : null;
  }
  function udienzeDi(id) {
    const corr = udienzeLette(id);
    const mem = (LS.get('pstPdpUdienze') || {})[id] || {};
    if (corr === null && !Object.keys(mem).length) return null;
    const attuali = {}; (corr || []).forEach(u => { attuali[chiaveUd(u)] = u; });
    const tutte = Object.assign({}, mem, attuali);
    return Object.keys(tutte).map(k => Object.assign({}, tutte[k], { _solo: !attuali[k] }));
  }
  function ricordaUdienze(id) {
    const corr = udienzeLette(id);
    if (!corr) return;
    // senza la risposta del portale alle udienze (lettura parziale) le udienze non si aggiornano e non si confrontano
    const v = vociDi(id, 'stato');
    if (!v.some(x => x.stato === 200 && /udienz/i.test(String(x.u || x.q || '')))) return;
    if (corr.length) {
      const st = LS.get('pstPdpUdienze') || {}; const m = st[id] || {};
      corr.forEach(u => { m[chiaveUd(u)] = u; });
      st[id] = m; LS.set('pstPdpUdienze', st);
    }
    confrontaUdienze(id, corr);
  }
  // novità sulle udienze: si confrontano le udienze restituite ora dal portale con quelle della lettura precedente
  // (solo i campi che contano: data, aula, ufficio, sezione, causale, esito); la prima lettura fa da copia di partenza
  const CAMPI_UD = ['data', 'aula', 'descrizioneTipoUfficioAmbito', 'descrizioneCircondario', 'descrizioneSezione', 'descrizioneCausale'];
  function firmaUd(u) { const f = {}; for (const k of Object.keys(u)) if ((CAMPI_UD.indexOf(k) >= 0 || RX_ESITO.test(k)) && !vuoto(u[k]) && typeof u[k] !== 'object') f[k] = String(u[k]); return f; }
  const descrUd = f => [fmtDT(f.data), f.descrizioneCausale, f.aula ? 'aula ' + f.aula : '', f.descrizioneSezione].filter(Boolean).join(' · ');
  function confrontaUdienze(id, corr) {
    const att = LS.get('pstPdpUdAtt') || {}, prima = att[id], ora = {};
    corr.forEach(u => { ora[chiaveUd(u)] = firmaUd(u); });
    if (prima) {
      const oggi = new Date().toISOString().slice(0, 10), det = [];
      for (const k of Object.keys(ora)) {
        if (!prima[k]) det.push('Nuova udienza: ' + descrUd(ora[k]));
        else { const c = confrontoPrudente(prima[k], ora[k]); ora[k] = c.unito; if (c.diff.length) det.push('Udienza del ' + fmtDT(ora[k].data) + ': ' + c.diff.join('; ')); }
      }
      for (const k of Object.keys(prima)) if (!ora[k] && String(prima[k].data || '').slice(0, 10) >= oggi) det.push('Udienza non più indicata dal portale: ' + descrUd(prima[k]));
      if (det.length) nvAggiungi(id, 'udienze', det);
    }
    att[id] = ora; LS.set('pstPdpUdAtt', att);
  }
  function nvAggiungi(id, tipo, det) {
    const el = leggiElenco(), it = el && el.items[id]; if (!it) return;
    const s = nvLeggi(), ora = new Date().toISOString(), t = titoloDi(it);
    const lista = (((el.liste || {}).definiti || {})[id]) ? 'definiti' : 'attivi';
    s.voci.unshift({ k: ora + id + tipo, c: MEM.ctl || '', tipo, id, lista, t: t.t, u: t.u, s: t.s, quando: ora, dettaglio: det.slice(0, 12), letto: false });
    s.voci = s.voci.slice(0, 600);
    nvScrivi(s); homeCard();
  }

  // soggetti ed esiti dello Stato (sentenze, provvedimenti): il portale li invia nella risposta /stato e in quella dello storico
  const RX_ESITO = /sentenz|esit|dispositiv|provvedim|condann|assoluz|pena|decision|deliber|ordinanz|decreto|irrevocab|grado/i;
  function soggettiStato(id) {
    const out = [];
    for (const v of vociDi(id, 'stato')) { const it = v.risp && v.risp.result && v.risp.result.item; if (it && it.soggetti && !vuoto(it.soggetti)) out.push(it.soggetti); }
    return out;
  }
  function cercaEsiti(id) {
    const out = [], visti = new Set();
    const giu = (v, pre) => {
      if (Array.isArray(v)) v.forEach((x, i) => giu(x, pre + '[' + (i + 1) + ']'));
      else if (v && typeof v === 'object') Object.keys(v).forEach(k => giu(v[k], pre ? pre + '.' + k : k));
      else if (v != null && v !== '' && RX_ESITO.test(pre.split('.').pop().replace(/\[\d+\]/g, ''))) { const c = pre + '=' + v; if (!visti.has(c)) { visti.add(c); out.push([etichetta(pre), valore(v)]); } }
    };
    for (const v of vociDi(id, 'stato')) { const r = corpoDi(v.risp); if (r && typeof r === 'object') { const c = Object.assign({}, r); delete c.soggetti; giu(c, ''); } }
    return out;
  }
  // oggetti annidati che hanno i campi indicati, con il nome del soggetto a cui appartengono
  // nome completo; le iniziali solo se il portale non dà altro
  const nomeOgg = o => { const pieno = ['cognome', 'nome', 'denominazione', 'nominativo'].map(k => o[k]).filter(x => x && typeof x !== 'object').join(' '); return pieno || (o.abbreviazione && typeof o.abbreviazione !== 'object' ? String(o.abbreviazione) : ''); };
  const ruoloOgg = o => ['descrizioneTipoParte', 'tipoParte', 'descrizioneRuolo', 'ruolo', 'descrizioneTipoSoggetto'].map(k => o[k]).find(x => x && typeof x !== 'object') || '';
  function trovaOggetti(v, test, ctx, out, so) {
    if (Array.isArray(v)) v.forEach(x => trovaOggetti(x, test, ctx, out, so));
    else if (v && typeof v === 'object') {
      const n = nomeOgg(v), c = n || ctx, s2 = n ? v : so;
      if (test(v)) out.push({ o: v, s: c, so: s2 || null });
      else Object.keys(v).forEach(k => { if (v[k] && typeof v[k] === 'object') trovaOggetti(v[k], test, c, out, s2); });
    }
    return out;
  }
  // impugnazioni: elementi sotto chiavi che parlano di impugnazione, oppure oggetti con campi propri dell’impugnazione
  function trovaImpugnazioni(v, ctx, so, out, visti) {
    out = out || []; visti = visti || new Set();
    const metti = (o, c, s2, sent) => { if (o && typeof o === 'object' && !Array.isArray(o) && !visti.has(o)) { visti.add(o); out.push({ o, s: c, so: s2 || null, sent: sent || null }); } };
    if (Array.isArray(v)) { v.forEach(x => trovaImpugnazioni(x, ctx, so, out, visti)); return out; }
    if (!v || typeof v !== 'object') return out;
    const n = nomeOgg(v), c = n || ctx, s2 = n ? v : so;
    if (Object.keys(v).some(k => /impugn/i.test(k) && (v[k] == null || typeof v[k] !== 'object') && !vuoto(v[k]))) metti(v, c, s2);
    for (const k of Object.keys(v)) {
      const x = v[k]; if (!x || typeof x !== 'object') continue;
      if (/impugn/i.test(k)) { (Array.isArray(x) ? x : [x]).forEach(e => { if (e && typeof e === 'object' && !Array.isArray(e)) metti(e, c, s2, ('numeroSentenza' in v) ? v : null); }); }
      else trovaImpugnazioni(x, c, s2, out, visti);
    }
    return out;
  }
  // tabella generica: colonne fisse più tutti i campi semplici degli oggetti; clic su una riga per vedere ogni dato
  function tabellaOggetti(lista, fisse, saltaCampi, tipo) {
    const extra = [];
    lista.forEach(x => Object.keys(x.o).forEach(k => { if (saltaCampi.indexOf(k) < 0 && !vuoto(x.o[k]) && typeof x.o[k] !== 'object' && extra.indexOf(k) < 0 && !/^(id|identificativ)/i.test(k)) extra.push(k); }));
    const nc = fisse.length + extra.length;
    return tabellaDati(fisse.map(f => f[0]).concat(extra.map(umano)), lista, (tb, x) => {
      const tr = tb.insertRow(); tr.style.cssText = 'border-bottom:1px solid #e3e3ea;cursor:pointer;vertical-align:top';
      fisse.map(f => f[1](x)).concat(extra.map(k => vuoto(x.o[k]) ? '' : valore(x.o[k]))).forEach(t => { const td = tr.insertCell(); td.style.padding = '5px 8px'; td.style.whiteSpace = 'pre-line'; td.textContent = t == null ? '' : String(t); });
      let det = null;
      tr.addEventListener('click', () => {
        if (det) { det.remove(); det = null; return; }
        det = tb.insertRow(tr.sectionRowIndex + 1);
        const c = det.insertCell(); c.colSpan = nc; c.style.cssText = 'padding:8px 14px;background:#fafbfe'; c.appendChild(albero(x.o));
      });
    }, tipo);
  }
  // reati della sentenza: prima nell’oggetto della sentenza, poi nel soggetto (escluse le altre sentenze)
  function reatiSentenza(x) {
    const a = reatiIn(x.o); if (a.length) return a;
    if (!x.so) return [];
    const escl = Object.keys(x.so).filter(k => { const v = x.so[k]; const l = Array.isArray(v) ? v : [v]; return l.some(e => e && typeof e === 'object' && ('numeroSentenza' in e || 'annoSentenza' in e)); });
    return reatiIn(x.so, escl);
  }
  function renderSentenze(id) {
    const w = h('div');
    const sg = soggettiStato(id), es = cercaEsiti(id);
    const trovate = trovaOggetti(sg, o => ('numeroSentenza' in o || 'annoSentenza' in o || 'codiceGrado' in o), '', []);
    const DATE = [['dataPrevistoDeposito', 'Deposito previsto'], ['dataProrogaSentenza', 'Deposito prorogato'], ['dataDepositoSentenza', 'Depositata il'], ['dataIrrevocabilita', 'Irrevocabile dal']];
    // la stessa sentenza può riguardare più soggetti: una sola riga, con i soggetti e i rispettivi reati
    const per = {};
    for (const x of trovate) {
      const k = [x.o.codiceGrado, x.o.numeroSentenza, x.o.annoSentenza, x.o.dataDepositoSentenza].join('|');
      const g = per[k] = per[k] || { o: Object.assign({}, x.o), sogg: [], reati: [] };
      const ru = x.so ? ruoloOgg(x.so) : '';
      g.sogg.push(x.s + (ru ? ' (' + ru + ')' : ''));
      // la stessa sentenza può comparire in più risposte (Stato, storico): si unisce per soggetto, senza doppioni
      const re = reatiSentenza(x);
      if (re.length) { const e = g.reati.find(y => y.s === x.s); if (e) e.l = unici(e.l.concat(re)); else g.reati.push({ s: x.s, l: unici(re) }); }
      for (const d of DATE) if (!g.o[d[0]] && x.o[d[0]]) g.o[d[0]] = x.o[d[0]];
    }
    const data = o => String(o.dataDepositoSentenza || o.dataPrevistoDeposito || o.dataIrrevocabilita || '');
    // ordine per grado (primo in alto), poi per anno, numero e data
    const grado = g => {
      const t = String(g == null ? '' : g).trim().toUpperCase();
      const rom = { I: 1, II: 2, III: 3, IV: 4 };
      if (rom[t]) return rom[t];
      if (/^\d+$/.test(t)) return Number(t);
      if (/PRIM|^1/.test(t)) return 1;
      if (/SECOND|APPELL|^2/.test(t)) return 2;
      if (/TERZ|CASSAZ|LEGITTIM|^3/.test(t)) return 3;
      return 9;
    };
    const sent = Object.values(per).sort((a, b) => grado(a.o.codiceGrado) - grado(b.o.codiceGrado) || (Number(a.o.annoSentenza) || 0) - (Number(b.o.annoSentenza) || 0) || (Number(a.o.numeroSentenza) || 0) - (Number(b.o.numeroSentenza) || 0) || data(a.o).localeCompare(data(b.o)));
    sent.forEach(g => {
      // un reato per riga; se gli imputati hanno reati diversi, il nome su una riga e sotto i suoi reati, con una riga vuota tra un imputato e l’altro
      const tutte = g.reati.map(x => x.l.join('\n'));
      g.testoReati = !g.reati.length ? '' : tutte.every(t => t === tutte[0]) ? tutte[0] : g.reati.map(x => x.s + '\n' + x.l.join('\n')).join('\n\n');
      g.s = unici(g.sogg).join('\n\n');
    });
    if (sent.length) {
      w.appendChild(h('div', 'color:#667;font-size:12px;margin-bottom:6px', sent.length + ' sentenze · per grado, poi anno e numero · clic su una riga per tutti i dati'));
      // data della sentenza: il nome del campo non è noto con certezza, si prende il primo campo “data…” che parla di sentenza, decisione o pronuncia
      const DATE_K = DATE.map(d => d[0]);
      const campoData = o => Object.keys(o).filter(k => DATE_K.indexOf(k) < 0 && /^data.*(sentenz|decision|pronunc|provvediment|emission|lettura)/i.test(k) && o[k])[0];
      const campiData = unici(sent.map(g => campoData(g.o)));
      const descr = o => { const n = o.numeroSentenza != null && o.numeroSentenza !== '' ? 'n. ' + o.numeroSentenza + (o.annoSentenza ? '/' + o.annoSentenza : '') : (o.annoSentenza ? 'anno ' + o.annoSentenza : ''); const k = campoData(o); return [n, k ? 'del ' + fmtDT(o[k]) : ''].filter(Boolean).join('\n'); };
      const t = tabellaOggetti(sent, [
        ['Grado', x => x.o.codiceGrado], ['Sentenza', x => descr(x.o)]
      ].concat(DATE.map(d => [d[1], x => x.o[d[0]] ? fmtDT(x.o[d[0]]) : ''])).concat([['Reati contestati', x => x.testoReati || '—'], ['Soggetti', x => x.s]]),
      ['numeroSentenza', 'annoSentenza', 'codiceGrado'].concat(DATE_K, campiData), 'sentenze');
      t.querySelectorAll('tbody td').forEach(td => { td.style.whiteSpace = 'pre-line'; });
      w.appendChild(t);
      if (!sent.some(g => g.reati.length)) {
        const k = o => o && typeof o === 'object' ? Object.keys(o).join(', ') : '-';
        w.appendChild(h('div', 'color:#a60;font-size:12px;margin-top:6px', 'Reati non riconosciuti nei dati della sentenza. Campi della sentenza: ' + k(trovate[0].o) + ' · campi del soggetto: ' + k(trovate[0].so)));
      }
    } else w.appendChild(h('div', 'color:#667;padding:6px 0', 'Nessuna sentenza registrata per questo procedimento.'));
    if (es.length) { w.appendChild(h('div', 'font-weight:600;margin:14px 0 4px', 'Altri campi su esiti e provvedimenti')); w.appendChild(coppie(es)); }
    if (sg.length) {
      const dt = h('details', 'margin-top:10px'); dt.appendChild(h('summary', 'cursor:pointer;color:#445', 'Tutti i dati dei soggetti dello Stato'));
      sg.forEach(x => { const b = h('div', 'border:1px solid #d5d9e6;border-radius:8px;padding:8px 14px;margin-top:6px'); b.appendChild(albero(x)); dt.appendChild(b); });
      w.appendChild(dt);
    }
    return w;
  }
  // la stessa impugnazione compare una volta per ogni soggetto (e a volte più volte per lo stesso): una riga per numero,
  // con i soggetti riuniti; senza un numero si confrontano i dati dell’impugnazione
  function chiaveImp(o) {
    const ks = Object.keys(o);
    const kn = ks.filter(k => /numero/i.test(k) && /impugn|registro|ricors|appell/i.test(k) && !vuoto(o[k]) && typeof o[k] !== 'object')[0] || (!vuoto(o.numero) ? 'numero' : null);
    if (kn) { const ka = ks.filter(k => /^anno/i.test(k) && /impugn|registro|ricors|appell/i.test(k))[0] || 'anno'; return 'n:' + o[kn] + '/' + (o[ka] == null ? '' : o[ka]); }
    const c = {}; ks.filter(k => typeof o[k] !== 'object' && !/^(id|identificativ)/i.test(k)).sort().forEach(k => { c[k] = o[k]; });
    return 'd:' + JSON.stringify(c);
  }
  function unisciImpugnazioni(lista) {
    const gr = new Map();
    for (const x of lista) {
      const k = chiaveImp(x.o), r = x.so ? ruoloOgg(x.so) : '';
      if (!gr.has(k)) { gr.set(k, Object.assign({}, x, { soggetti: [x.s].filter(Boolean), ruoli: [r].filter(Boolean) })); continue; }
      const g = gr.get(k);
      if (x.s && g.soggetti.indexOf(x.s) < 0) g.soggetti.push(x.s);
      if (r && g.ruoli.indexOf(r) < 0) g.ruoli.push(r);
      for (const c of Object.keys(x.o)) if (vuoto(g.o[c]) && !vuoto(x.o[c])) g.o = Object.assign({}, g.o, { [c]: x.o[c] });   // dati mancanti presi dalle altre copie
      if (!g.sent && x.sent) g.sent = x.sent;
    }
    return Array.from(gr.values()).map(g => Object.assign(g, { s: g.soggetti.join('\n'), ruolo: g.ruoli.join('\n') }));
  }
  function renderImpugnazioni(id, r) {
    const w = h('div');
    const sg = soggettiStato(id);
    const imp = unisciImpugnazioni(trovaImpugnazioni(sg, '', null));
    if (imp.length) {
      w.appendChild(h('div', 'color:#667;font-size:12px;margin-bottom:6px', imp.length + ' impugnazioni · clic su una riga per tutti i dati'));
      // colonne: impugnazione (numero/anno), data di ricezione, data di trasmissione, impugnante (descrizioneTipoParte
      // dell’impugnazione: il nome dell’imputato se impugna lui, altrimenti la parte, es. “PROCURATORE GENERALE”), tipo,
      // sentenza impugnata, imputato a cui la sentenza si riferisce
      const chiavi = unici([].concat.apply([], imp.map(x => Object.keys(x.o))));
      const kRic = chiavi.filter(k => /ricezion/i.test(k) && /data/i.test(k)), kTr = chiavi.filter(k => /trasmiss/i.test(k) && /data/i.test(k));
      const primo = (x, ks) => { const k = ks.filter(c => !vuoto(x.o[c]))[0]; return k ? fmtDT(x.o[k]) : ''; };
      const kNum = chiavi.filter(k => /^numero/i.test(k) && !/sentenz/i.test(k)), kAnno = chiavi.filter(k => /^anno/i.test(k) && !/sentenz/i.test(k));
      const numAnno = x => { const n = kNum.map(k => x.o[k]).filter(v => !vuoto(v))[0], a = kAnno.map(k => x.o[k]).filter(v => !vuoto(v))[0]; return n == null ? '' : n + (a != null ? '/' + a : ''); };
      // stesse parole in ordine diverso (“DI LENA VINCENZO” e “Vincenzo Di Lena”): si mostra il nome nella forma nome cognome
      const parole = t => String(t || '').toUpperCase().split(/\s+/).filter(Boolean).sort().join(' ');
      const impugnante = x => { const d = x.o.descrizioneTipoParte || ''; const n = (x.soggetti || [x.s]).filter(z => z && parole(z) === parole(d))[0]; return n || d; };
      w.appendChild(tabellaOggetti(imp, [
        ['Impugnazione', numAnno], ['Data di ricezione', x => primo(x, kRic)], ['Data di trasmissione', x => primo(x, kTr)],
        ['Impugnante', impugnante], ['Tipo', x => x.o.descrizioneTipoImpugnazione || x.o.tipoImpugnazione || ''],
        ['Sentenza impugnata', x => { const z = x.o.numeroSentenza ? x.o : x.sent; return z && z.numeroSentenza ? z.numeroSentenza + (z.annoSentenza ? '/' + z.annoSentenza : '') + (z.codiceGrado ? ' (grado ' + z.codiceGrado + ')' : '') : ''; }],
        ['Imputato', x => x.s + (x.ruolo ? '\n' + x.ruolo.split('\n').map(r => '(' + r.toLowerCase() + ')').join(' ') : '')]
      ], ['numeroSentenza', 'annoSentenza', 'descrizioneTipoParte', 'codiceTipoParte', 'tipoImpugnazione', 'descrizioneTipoImpugnazione', 'codiceAmbito'].concat(kRic, kTr, kNum, kAnno), 'impugnazioni'));
    } else w.appendChild(h('div', 'color:#667;padding:6px 0', 'Nessuna impugnazione registrata per questo procedimento.'));
    return w;
  }

  // larghezze delle colonne nelle schede: per tipo di tabella e per nome di colonna (le colonne aggiuntive cambiano da un procedimento all’altro)
  const largSchede = tipo => (LS.get('pstPdpLargSchede') || {})[tipo] || null;
  function ridimScheda(t, tipo) {
    const ids = [].slice.call(t.tHead.rows[0].cells).map(c => c.textContent);
    colonneRidimensionabili(t, ids, () => largSchede(tipo), w => {
      const o = LS.get('pstPdpLargSchede') || {};
      if (w) o[tipo] = Object.assign({}, o[tipo] || {}, w); else delete o[tipo];
      LS.set('pstPdpLargSchede', o);
    });
  }
  function tabellaDati(colonne, righe, perRiga, tipo) {
    const t = h('table', 'border-collapse:collapse;width:100%;font-size:13px');
    const hr = t.createTHead().insertRow();
    for (const c of colonne) hr.appendChild(h('th', 'text-align:left;border-bottom:2px solid #99a;padding:5px 8px;color:#445;background:#f4f5fa', c));
    const tb = t.createTBody();
    for (const x of righe) perRiga(tb, x);
    ridimScheda(t, tipo || 'dati');
    return t;
  }
  function renderUdienze(ud) {
    if (!ud.length) return h('div', 'color:#667;padding:8px 0', 'Nessuna udienza fissata.');
    const oggi = new Date().toISOString().slice(0, 10);
    const v = ud.slice().sort((a, b) => String(b.data).localeCompare(String(a.data)));
    const extra = []; v.forEach(u => Object.keys(u).forEach(k => { if (RX_ESITO.test(k) && !vuoto(u[k]) && typeof u[k] !== 'object' && extra.indexOf(k) < 0) extra.push(k); }));
    return tabellaDati(['Data', 'Aula', 'Ufficio', 'Sezione', 'Causale'].concat(extra.map(umano)), v, (tb, u) => {
      const tr = tb.insertRow(); tr.style.borderBottom = '1px solid #e3e3ea';
      const futura = String(u.data).slice(0, 10) >= oggi;
      if (futura) tr.style.background = '#f1f7ee';
      [fmtDT(u.data) + (futura ? '  · in programma' : u._solo ? '  · dallo storico locale' : ''), u.aula, [u.descrizioneTipoUfficioAmbito, u.descrizioneCircondario].filter(Boolean).join(' · '), u.descrizioneSezione, u.descrizioneCausale].concat(extra.map(k => vuoto(u[k]) ? '' : valore(u[k]))).forEach((t, i) => {
        const td = tr.insertCell(); td.style.padding = '5px 8px'; td.textContent = t || ''; if (i === 0 && futura) td.style.fontWeight = '600';
      });
    }, 'udienze');
  }
  function renderDepositi(dep) {
    const w = h('div');
    if (!dep.length) { w.appendChild(h('div', 'color:#667;padding:8px 0', 'Nessun deposito.')); return w; }
    w.appendChild(h('div', 'color:#556;margin-bottom:6px', dep.length + ' depositi · dal più recente · clic su una riga per tutti i dati'));
    w.appendChild(tabellaDati(['Prog.', 'Inviato', 'Arrivato', 'Stato', 'Tipo di atto', 'Atti contestuali', 'Registro', 'Annotazione'], dep, (tb, d) => {
      const tr = tb.insertRow(); tr.style.cssText = 'border-bottom:1px solid #e3e3ea;cursor:pointer';
      const reg = d.registro ? (d.registro.codiceTipoRegistro || '') + ' ' + d.registro.numero + '/' + d.registro.anno : '';
      [d.progressivo, fmtDT(d.dataInvio), fmtDT(d.dataArrivo), d.descrizioneStatoPratica, d.descrizioneTipoAtto, d.totaleAttiContestuali, reg, d.annotazione].forEach(t => { const td = tr.insertCell(); td.style.padding = '5px 8px'; td.textContent = t == null ? '' : String(t); });
      let det = null;
      tr.addEventListener('click', () => {
        if (det) { det.remove(); det = null; return; }
        det = tb.insertRow(tr.rowIndex - tb.rows[0].rowIndex + 1);
        const c = det.insertCell(); c.colSpan = 8; c.style.cssText = 'padding:8px 14px;background:#fafbfe'; c.appendChild(albero(d));
      });
    }, 'depositi'));
    return w;
  }

  function contenutoSezione(sez, it, r, dettagli) {
    const id = it.identificativo;
    const w = h('div');
    if (sez === 'panoramica') {
      const nl = r.sogg.filter(s => r.nomiDi(s).length).length;
      const tiles = h('div', 'display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px');
      const tile = (t, sotto, s) => { const b = h('button', 'text-align:left;padding:10px 14px;border:1px solid #b9c0d4;border-radius:8px;background:#f7f8fc;cursor:pointer;min-width:170px;font:inherit'); b.appendChild(h('div', 'font-weight:600', t)); b.appendChild(h('div', 'color:#667;font-size:12px;margin-top:2px', sotto)); b.addEventListener('click', () => vaiSezione(s)); return b; };
      tiles.appendChild(tile('Soggetti', r.sogg.length + ' · nomi letti ' + nl + '/' + r.sogg.length, 'soggetti'));
      tiles.appendChild(tile('Iscrizioni', (it.iscrizioniRegistro || []).length + ' registri', 'iscrizioni'));
      const ud = udienzeDi(id), dp = (MEM.sez[id] || {}).depositi ? depositiDi(id) : null, st = (MEM.sez[id] || {}).stato;
      const noSt = it.abilitaVisulizzazioneStato === false && !st && !ud ? 'stato non abilitato · da leggere' : null;
      tiles.appendChild(tile('Udienze', noSt || (ud ? ud.length + ' udienze' : 'da leggere'), 'udienze'));
      const sgS = st ? soggettiStato(id) : [];
      tiles.appendChild(tile('Sentenze', noSt || (st ? trovaOggetti(sgS, o => ('numeroSentenza' in o || 'annoSentenza' in o || 'codiceGrado' in o), '', []).length + ' sentenze' : 'da leggere'), 'sentenze'));
      tiles.appendChild(tile('Impugnazioni', noSt || (st ? trovaImpugnazioni(sgS, '', null).length + ' impugnazioni' : 'da leggere'), 'impugnazioni'));
      tiles.appendChild(tile('Depositi', dp ? dp.length + ' depositi' : 'da leggere', 'depositi'));
      tiles.appendChild(tile('Dati completi', 'ogni campo restituito dal portale', 'completi'));
      w.appendChild(tiles);
      const url = it.urlDisponibilitaAtti ? (() => { const a = h('a', 'color:#14c', it.urlDisponibilitaAtti); a.href = it.urlDisponibilitaAtti; a.target = '_blank'; a.rel = 'noopener'; return a; })() : null;
      w.appendChild(coppie([
        ['Stato del procedimento', r.stato], ['Iter', it.descrizioneIter ? it.descrizioneIter + (it.codiceIter ? ' (' + it.codiceIter + ')' : '') : null],
        ['Data di nomina', fmtDT(it.dataNomina)], ['Data di definizione', fmtDT(it.dataDefinizione)], ['Ruolo del difensore', it.codiceTipoLegale],
        ['Avvocatura', it.descrizioneAvvocatura], ['Accesso agli atti', [it.descrizioneStatoAccessoAtti, it.codiceStatoAccessoAtti != null ? 'codice ' + it.codiceStatoAccessoAtti : ''].filter(Boolean).join(' · ')],
        ['Atti disponibili fino al', fmtDT(it.dataScadenzaDisponibilitaAtti)], ['Indirizzo per gli atti', url],
        ['TAUN disponibile', sn(it.isTAUNDisponibile)], ['Marcato per indicizzazione', sn(it.isMarcatoPerIndicizzazione)],
        ['Visualizzazione dello stato', sn(it.abilitaVisulizzazioneStato)], ['Segnalato con errori', it.faulted ? 'sì' : null],
        ['Fascicolo Regeweb', it.identificativoFascicoloRegeWeb], ['Identificativo', id]
      ]));
    } else if (sez === 'soggetti') {
      const lista = it.inizialiSoggetti || [];
      if (!lista.length) w.appendChild(h('div', 'color:#667', 'Nessun soggetto nell’elenco.'));
      lista.forEach(s => {
        const nomi = r.nomiDi({ sid: s.identificativo, rid: s.idRegeWeb });
        const det = dettagli[s.identificativo] || dettagli[String(s.idRegeWeb)] || null;
        const b = h('div', 'border:1px solid #d5d9e6;border-radius:8px;padding:10px 14px;margin-bottom:10px');
        b.appendChild(h('div', 'font-size:15px;font-weight:600', nomi.length ? nomi.join(', ') : (s.abbreviazione || 'Soggetto')));
        b.appendChild(h('div', 'color:#667;font-size:12px;margin:2px 0 8px', [s.abbreviazione, s.descrizioneTipoParte, s.descrizioneTipoPersona].filter(Boolean).join(' · ')));
        b.appendChild(coppie([['Nominato il', fmtDT(s.dataNomina)], ['Ruolo legale', s.descrizioneTipoLegale], ['Codice parte', s.codiceTipoParte], ['Tipo persona', s.codiceTipoPersona], ['Identificativo', s.identificativo], ['Id Regeweb', s.idRegeWeb]]));
        if (det) { b.appendChild(h('div', 'margin:10px 0 4px;font-weight:600;color:#445', 'Anagrafica restituita dal portale')); b.appendChild(albero(det)); }
        else if (!nomi.length) b.appendChild(h('div', 'margin-top:8px;color:#a60', 'Nome non ancora letto.'));
        w.appendChild(b);
      });
      if (lista.some(s => !r.nomiDi({ sid: s.identificativo, rid: s.idRegeWeb }).length)) {
        w.appendChild(h('div', 'color:#667;margin-bottom:6px', 'Per leggere i nomi mancanti l’estensione deve cliccare le iniziali nell’elenco originale: torna all’elenco e premi “Aggiorna”.'));
        w.appendChild(pulsante('Torna all’elenco', tornaElenco));
      }
    } else if (sez === 'iscrizioni') {
      const l = it.iscrizioniRegistro || [];
      if (!l.length) w.appendChild(h('div', 'color:#667', 'Nessuna iscrizione.'));
      l.forEach(i => {
        const b = h('div', 'border:1px solid #d5d9e6;border-radius:8px;padding:10px 14px;margin-bottom:10px');
        b.appendChild(h('div', 'font-size:15px;font-weight:600', (i.codiceTipoRegistro || '') + ' ' + i.numero + '/' + i.anno + (i.ufficio && i.ufficio.ufficio ? ' · ' + i.ufficio.ufficio : '')));
        const u = i.ufficio || {}, m = i.magistrato || {};
        b.appendChild(coppie([['Data di iscrizione', fmtDT(i.dataIscrizione)], ['Ufficio del registro', i.ufficoRegistroAmbito], ['Codice ufficio registro', i.codiceUfficioRegistro], ['Sede ufficio registro', i.sedeUfficioRegistro],
          ['Protocollo', i.protocolloRegistro], ['Ambito', i.codiceAmbito], ['Competenza', i.codiceCompetenza], ['Magistrato', m.nominativo || [m.nome, m.cognome].filter(Boolean).join(' ')], ['Codice magistrato', m.codice],
          ['Tipo ufficio', u.codiceTipoUfficioAmbito], ['Distretto', u.codiceDistretto], ['Circondario', u.codiceCircondario], ['Sede ufficio', u.codiceSedeUfficio]]));
        w.appendChild(b);
      });
    } else if (sez === 'completi') {
      w.appendChild(h('div', 'color:#667;margin-bottom:8px', 'Tutti i campi che il portale restituisce per questo procedimento nell’elenco, compresi quelli che l’applicazione non mostra.'));
      w.appendChild(albero(it));
      if (Object.keys(dettagli).length) { w.appendChild(h('div', 'margin:14px 0 4px;font-weight:600', 'Anagrafiche dei soggetti già lette')); w.appendChild(albero(dettagli)); }
    } else if (fonteDi(sez)) {
      const f = fonteDi(sez), c = (MEM.sez[id] || {})[f];
      const barra = h('div', 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px');
      if (caricando === f + id) { w.appendChild(h('div', 'padding:14px;color:#556', 'Lettura in corso dal portale…')); return w; }
      barra.appendChild(pulsante(c ? 'Rileggi' : 'Leggi dal portale', () => leggiSezione(id, f)));
      if (c && c.voci.length) barra.appendChild(pulsante('Salva struttura dati', () => salvaForma(f, c)));
      if (c) barra.appendChild(h('span', 'color:#778;font-size:12px', 'Letto il ' + new Date(c.ora).toLocaleString('it-IT') + ' · ' + c.voci.length + ' chiamate' + (c.diretta ? ' · lettura diretta' : '') + (f === 'stato' && D.storico ? ' · storico udienze: ' + D.storico : '')));
      w.appendChild(barra);
      if (c && !c.voci.length) w.appendChild(h('div', 'color:#a60', 'Nessuna risposta ricevuta dal portale per questa sezione.'));
      if (c && c.voci.length) {
        if (sez === 'udienze') {
          const ud = udienzeDi(id);
          w.appendChild(h('div', 'color:#667;font-size:12px;margin-bottom:6px', 'Udienze fissate e storico udienze del portale. Quelle già lette in precedenza restano anche in questo browser.'));
          w.appendChild(ud ? renderUdienze(ud) : h('div', 'color:#667', 'Il portale non ha restituito l’elenco delle udienze.'));
        }
        if (sez === 'sentenze') w.appendChild(renderSentenze(id));
        if (sez === 'impugnazioni') w.appendChild(renderImpugnazioni(id, r));
        if (sez === 'depositi') w.appendChild(renderDepositi(depositiDi(id)));
        const dt = h('details', 'margin-top:16px'); dt.appendChild(h('summary', 'cursor:pointer;color:#445', 'Risposte complete del portale (' + c.voci.length + ' chiamate)'));
        w.appendChild(dt);
        for (const v of c.voci) {
          dt.appendChild(h('div', 'color:#889;font-size:11px;margin-top:12px', v.m + ' …' + v.u.split('/').slice(-4).join('/') + ' · stato ' + v.stato));
          const b = h('div', 'border:1px solid #d5d9e6;border-radius:8px;padding:8px 14px;margin-top:2px');
          b.appendChild(albero(corpoDi(v.risp)));
          dt.appendChild(b);
        }
      }
    }
    return w;
  }

  function disegnaScheda() {
    const box = pannello.querySelector('[data-sc]'), lista = pannello.querySelector('[data-el]');
    const el = leggiElenco(), it = el && el.items[vista.id];
    if (!it) { vista = { tipo: 'elenco' }; SS.set('pstPdpVista', vista); box.style.display = 'none'; lista.style.display = ''; return; }
    lista.style.display = 'none'; box.style.display = '';
    box.innerHTML = '';
    const r = riga(it, LS.get('pstPdpNomi') || {});
    const dettagli = (LS.get('pstPdpSogg') || {})[it.identificativo] || {};
    const ids = (pannello.__righe || []).map(x => x.id), pos = ids.indexOf(it.identificativo);

    const top = h('div', 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px');
    top.appendChild(pulsante('← Elenco', tornaElenco));
    const prec = pulsante('‹', () => apriScheda(ids[pos - 1], vista.sez)), succ = pulsante('›', () => apriScheda(ids[pos + 1], vista.sez));
    prec.title = 'Procedimento precedente'; succ.title = 'Procedimento successivo';
    prec.disabled = pos < 1; succ.disabled = pos < 0 || pos >= ids.length - 1;
    top.appendChild(prec); top.appendChild(succ);
    if (pos >= 0) top.appendChild(h('span', 'color:#778;font-size:12px', (pos + 1) + ' di ' + ids.length));
    const app = pulsante('Apri nell’app', () => apriNellApp(it.identificativo, vista.sez));
    app.title = 'Chiude questa pagina e apre nell’applicazione del portale: ' + (DEST_APP[vista.sez] || 'elenco dei procedimenti, con questo procedimento selezionato');
    app.style.marginLeft = 'auto'; top.appendChild(app);
    const dep = pulsante('Deposita atto successivo', () => depositaSuccessivo(it.identificativo));
    dep.title = 'Chiude questa pagina e apre il deposito di un atto successivo nell’applicazione del portale';
    top.appendChild(dep);
    const x = pulsante('Chiudi', chiudi); top.appendChild(x);
    box.appendChild(top);

    // intestazione: una riga per iscrizione, con sigla e numero accanto all’ufficio e al magistrato; prima quella di riferimento
    const lin = r.linee.slice().sort((a, b) => (b.pm - a.pm));
    const tab = h('div', 'display:grid;grid-template-columns:max-content minmax(0,max-content) minmax(0,1fr);gap:2px 16px;margin:4px 0 6px;align-items:baseline');
    lin.forEach((l, i) => {
      tab.appendChild(h('div', 'font-weight:700;white-space:nowrap;font-size:' + (i ? '15px' : '19px'), (l.lab ? l.lab + ' ' : '') + l.reg));
      tab.appendChild(h('div', 'color:#334', l.uff));
      tab.appendChild(h('div', 'color:#556', l.mag ? 'magistrato ' + l.mag : ''));
    });
    if (!lin.length) tab.appendChild(h('div', 'font-size:19px;font-weight:700', 'Procedimento'));
    box.appendChild(tab);
    box.appendChild(h('div', 'color:#556;margin-bottom:4px', r.stato + (r.iter ? ' · ' + r.iter : '')));
    const elSogg = h('div', 'margin-bottom:12px;display:flex;flex-wrap:wrap;gap:6px 22px');
    r.sogg.forEach(sg => {
      const nn = r.nomiDi(sg), b = h('div');
      b.appendChild(h('div', 'color:#556;font-size:12px', sg.abbr + (sg.parte ? ' (' + sg.parte + ')' : '')));
      b.appendChild(h('div', 'font-weight:600', nn.length ? nn.join(', ') : 'nome non letto'));
      elSogg.appendChild(b);
    });
    box.appendChild(elSogg);

    const tabs = h('div', 'display:flex;gap:2px;border-bottom:2px solid #c9cfe0;margin-bottom:14px;flex-wrap:wrap');
    for (const [k, t] of SEZIONI) {
      const b = h('button', 'padding:7px 14px;cursor:pointer;border:0;border-bottom:3px solid ' + (vista.sez === k ? '#2a55c8' : 'transparent') + ';background:none;font:inherit;font-weight:' + (vista.sez === k ? '700' : '400') + ';margin-bottom:-2px', t);
      b.addEventListener('click', () => vaiSezione(k));
      tabs.appendChild(b);
    }
    box.appendChild(tabs);
    const m = h('div', 'color:#a00;margin-bottom:6px'); m.setAttribute('data-m', ''); box.appendChild(m);
    const cont = h('div');
    cont.appendChild(contenutoSezione(vista.sez, it, r, dettagli));
    box.appendChild(cont);
  }

  let inCorso = false;
  const dlgAperto = () => document.querySelector('.ui-dialog #cognome_controlId, .ui-dialog #denominazione_controlId, .p-dialog #cognome_controlId, .p-dialog #denominazione_controlId');
  const campiDlg = () => ['cognome', 'nome', 'denominazione'].map(n => { const e = document.querySelector('.ui-dialog #' + n + '_controlId, .p-dialog #' + n + '_controlId'); return e ? String(e.value || '').trim() : ''; });
  async function chiudiDlg() {
    const ch = Array.from(document.querySelectorAll('.ui-dialog button, .p-dialog button')).find(x => (x.textContent || '').trim() === 'Chiudi');
    if (ch) ch.click();
    else { const x = document.querySelector('.ui-dialog .ui-dialog-titlebar-close, .p-dialog .p-dialog-header-close'); if (x) x.click(); }
    await finche(() => !dlgAperto(), 3000);
    await attendi(150);
  }
  // clic su un’iniziale nell’elenco originale e attesa della risposta del portale; restituisce '' se il nome è stato letto, altrimenti il motivo
  async function leggiDaIniziale(a) {
    const r0 = D.nomResp, o0 = D.nomOk, v0 = D.nomVuote || 0;
    let aperta = false, risposta = false;
    for (let prova = 0; prova < 2 && !risposta; prova++) {
      a.click();
      aperta = !!(await finche(() => dlgAperto(), 4000));
      risposta = !!(await finche(() => D.nomResp > r0 || campiDlg().some(Boolean), 8000));
      if (!risposta) await chiudiDlg();
    }
    await attendi(250);
    const ok = D.nomOk > o0 || campiDlg().some(Boolean);
    await chiudiDlg();
    if (ok) return '';
    return !aperta ? 'finestra non aperta' : !risposta ? 'nessuna risposta del portale' : (D.nomSt && D.nomSt !== 200) ? 'risposta ' + D.nomSt : (D.nomVuote || 0) > v0 ? 'il portale non indica il nome' : 'nome non riconosciuto';
  }
  // struttura del riquadro delle iniziali, senza testi personali (solo segni come “+3” o “…”), per capire come il portale nasconde le altre
  function struttura(el, prof) {
    if (!el || prof > 6) return '';
    if (el.nodeType === 3) { const t = el.nodeValue.trim(); return !t ? '' : /^[\s+.…\d()]+$/.test(t) ? '“' + t + '”' : '[' + t.length + ']'; }
    if (el.nodeType !== 1) return '';
    const c = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
    const f = Array.from(el.childNodes).map(x => struttura(x, (prof || 0) + 1)).filter(Boolean).join(' ');
    return el.tagName.toLowerCase() + c + (f ? '{' + f + '}' : '');
  }
  // collegamenti delle iniziali di una riga; se il portale ne mostra meno dei soggetti, si prova ad aprire il resto (“+N”, “…”, “altri”)
  // Il portale mostra al massimo alcune iniziali; l’ultimo collegamento (“+N”) apre la finestra “Soggetti” con tutte le parti
  // e il nome per esteso, in una tabella a pagine. Si legge da lì, pagina per pagina.
  // finestra “Soggetti” della riga giusta: ogni riga può avere la sua; si prende quella visibile, prima nella riga e poi nel documento
  let rigaSogg = null;
  const visibile = e => !!(e && (e.offsetParent || e.getClientRects().length));
  const tabSogg = () => {
    const tutte = Array.from(document.querySelectorAll('app-soggetti-info'));
    const nellaRiga = rigaSogg ? tutte.filter(e => rigaSogg.contains(e)) : [];
    return nellaRiga.filter(visibile)[0] || tutte.filter(visibile)[0] || null;
  };
  function linkPiu(tr, it) {
    const l = Array.from(tr.querySelectorAll('app-soggetti-iniziali a'));
    const abbr = new Set(((it && it.inizialiSoggetti) || []).map(x => (x.abbreviazione || '').trim()));
    const titoli = {}; l.forEach(a => { const k = a.getAttribute('title') || ''; titoli[k] = (titoli[k] || 0) + 1; });
    return l.find(a => /^\s*\+|\d/.test(a.textContent || '') && !abbr.has((a.textContent || '').trim())) ||
      (l.length > 1 && titoli[l[l.length - 1].getAttribute('title') || ''] === 1 && !abbr.has((l[l.length - 1].textContent || '').trim()) ? l[l.length - 1] : null);
  }
  async function leggiFinestraSoggetti(a, it, falliti, etichetta) {
    const x0 = D.nomListe || 0;
    rigaSogg = a.closest('tr.ui-selectable-row') || a.closest('tr');
    a.click();
    if (!(await finche(() => { const t = tabSogg(); return t && t.querySelector('tbody tr td'); }, 8000))) { falliti.push(etichetta + ' · finestra “Soggetti” non aperta (finestre trovate: ' + document.querySelectorAll('app-soggetti-info').length + ', visibili: ' + Array.from(document.querySelectorAll('app-soggetti-info')).filter(visibile).length + ')'); rigaSogg = null; return 0; }
    await attendi(500);
    const sogg = (it && it.inizialiSoggetti) || [];
    const usati = new Set(); let n = 0; let intest = '';
    const leggiPagina = () => {
      const t = tabSogg(); if (!t) return;
      const th = Array.from(t.querySelectorAll('thead th')).map(c => (c.textContent || '').trim().toLowerCase());
      intest = th.join(' | ');
      let iNome = th.findIndex(x => /cognome|nominativ|denominaz|nome/.test(x));
      for (const tr of Array.from(t.querySelectorAll('tbody tr'))) {
        const c = Array.from(tr.cells).map(td => (td.textContent || '').replace(/\s+/g, ' ').trim());
        if (iNome < 0) iNome = Array.from(tr.cells).findIndex(td => td.querySelectorAll('xlib-ngp-df').length >= 2);
        const nome = iNome >= 0 ? c[iNome] : '';
        if (!nome) continue;
        // si abbina per iniziali; a parità, per tipo di parte e data di nomina, poi nell’ordine
        const cand = sogg.filter(sg => !usati.has(sg.identificativo) && c.indexOf((sg.abbreviazione || '').trim()) >= 0);
        const dn = sg => sg.dataNomina ? fmtDT(sg.dataNomina) : '';
        const sg = cand.find(x => (!x.descrizioneTipoParte || c.some(v => v.toLowerCase() === x.descrizioneTipoParte.toLowerCase())) && (!dn(x) || c.indexOf(dn(x)) >= 0)) || cand[0];
        if (!sg) continue;
        usati.add(sg.identificativo); salvaNomi(it.identificativo, sg.identificativo, [nome]); n++;
      }
    };
    for (let p = 0; p < 40; p++) {
      leggiPagina();
      const t = tabSogg(); const next = t && t.querySelector('p-paginator .ui-paginator-next, p-paginator .p-paginator-next');
      if (!next || next.classList.contains('ui-state-disabled') || next.classList.contains('p-disabled')) break;
      const f = Array.from(t.querySelectorAll('tbody tr')).map(r => r.textContent).join('|');
      next.click();
      if (!(await finche(() => { const t2 = tabSogg(); return t2 && Array.from(t2.querySelectorAll('tbody tr')).map(r => r.textContent).join('|') !== f; }, 6000))) break;
      await attendi(300);
    }
    // chiusura: pulsante “Chiudi” della finestra dei soggetti
    const t = tabSogg();
    const ch = t && Array.from(t.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'Chiudi');
    if (ch) ch.click(); else await chiudiDlg();
    await finche(() => !tabSogg() || !tabSogg().offsetParent, 3000);
    await attendi(200);
    const tot = Math.max(n, (D.nomListe || 0) - x0);
    if (!tot) falliti.push(etichetta + ' · finestra “Soggetti” aperta ma nessun nome riconosciuto (intestazioni: ' + (intest || 'nessuna') + ')');
    rigaSogg = null;
    return tot;
  }
  async function leggiRiga(tr, it, falliti, conteggio) {
    const etichetta = it ? riga(it, null).registro : (tr.cells[0] ? tr.cells[0].textContent.replace(/\s+/g, ' ').trim().slice(0, 40) : '?');
    const piu = linkPiu(tr, it);
    if (piu && it) {
      const n0 = await leggiFinestraSoggetti(piu, it, falliti, etichetta);
      conteggio.letti += n0;
      if (!nomiCompleti(it)) {
        // il portale dà i nomi completi anche nella pagina dello Stato del procedimento
        const prima = Object.keys((LS.get('pstPdpNomi') || {})[it.identificativo] || {}).length;
        messaggio('Leggo i nomi di ' + etichetta + ' dalla pagina dello Stato…');
        await leggiSezione(it.identificativo, 'stato', true);
        await assicuraLista(it.definito || it.archiviato ? 'definiti' : 'attivi');
        const dopo = Object.keys((LS.get('pstPdpNomi') || {})[it.identificativo] || {}).length;
        conteggio.letti += Math.max(0, dopo - prima);
        if (dopo > prima && falliti.length && falliti[falliti.length - 1].indexOf(etichetta + ' · finestra') === 0) falliti.pop();
        if (!nomiCompleti(it)) falliti.push(etichetta + ' · nomi mancanti anche dopo la lettura dello Stato');
      }
      messaggio('Lettura dei nomi completi: ' + conteggio.letti + ' nomi letti' + (conteggio.errori ? ', ' + conteggio.errori + ' procedimenti senza nomi' : '') + (conteggio.dove ? ' · ora: ' + conteggio.dove : '') + '…');
      return;
    }
    const rr = it ? riga(it, LS.get('pstPdpNomi') || {}) : null;
    const l = Array.from(tr.querySelectorAll('app-soggetti-iniziali a')).filter(a => a !== piu);
    for (let i = 0; i < l.length; i++) {
      if (!inCorso) break;
      const a = l[i], t = (a.textContent || '').trim();
      // si salta l’iniziale se il soggetto con la stessa sigla ha già il nome
      if (rr) { const s2 = rr.sogg.filter(x => x.abbr === t); if (s2.length && s2.every(x => rr.nomiDi(x).length)) continue; }
      if (!a.isConnected) continue;
      const m = await leggiDaIniziale(a);
      if (m) { conteggio.errori++; falliti.push(etichetta + ' · ' + t + ' · ' + m); } else conteggio.letti++;
      messaggio('Lettura dei nomi completi: ' + conteggio.letti + ' nomi letti' + (conteggio.errori ? ', ' + conteggio.errori + ' procedimenti senza nomi' : '') + (conteggio.dove ? ' · ora: ' + conteggio.dove : '') + '…');
    }
  }
  const nomiCompleti = it => { const r = riga(it, LS.get('pstPdpNomi') || {}); return r.sogg.every(sg => r.nomiDi(sg).length); };
  const firmaLista = () => righeLista().map(r => r.textContent).join('|');
  async function primaPagina() {
    const primo = document.querySelector('p-paginator .ui-paginator-first, p-paginator .p-paginator-first');
    if (primo && !primo.classList.contains('ui-state-disabled') && !primo.classList.contains('p-disabled')) { const f0 = firmaLista(); primo.click(); await finche(() => firmaLista() !== f0, 4000); await attendi(300); }
  }
  async function paginaSuccessiva() {
    const next = document.querySelector('p-paginator .ui-paginator-next, p-paginator .p-paginator-next');
    if (!next || next.classList.contains('ui-state-disabled') || next.classList.contains('p-disabled')) return false;
    const f1 = firmaLista(); next.click();
    if (!(await finche(() => firmaLista() !== f1, 6000))) return null;
    await attendi(300); return true;
  }
  function inizioLettura() { inCorso = true; }
  function fineLettura(testo, falliti) {
    const interrotto = !inCorso;
    inCorso = false;
    SS.set('pstPdpNomiKo', falliti);
    messaggio((interrotto ? 'Interrotto. ' : '') + testo);
    disegna();
  }

  // rilettura dei nomi di un procedimento: togliNomi mette da parte quelli in memoria, rimettiNomi li riporta per le sole
  // parti di cui la rilettura non ha dato il nome (il nome può essere salvato con l’identificativo o con l’id RegeWeb)
  function togliNomi(id) {
    const tutti = NOMI.get('pstPdpNomi') || {}, prima = tutti[id] || null;
    if (prima) { delete tutti[id]; NOMI.set('pstPdpNomi', tutti); }
    return prima;
  }
  function rimettiNomi(it, prima) {
    if (!prima) return 0;
    const tutti = NOMI.get('pstPdpNomi') || {}, nuovi = tutti[it.identificativo] || {};
    const ha = (o, s) => !!((o[s.identificativo] || []).length || (o[String(s.idRegeWeb)] || []).length);
    let n = 0;
    for (const s of it.inizialiSoggetti || []) {
      if (ha(nuovi, s) || !ha(prima, s)) continue;
      for (const k of [s.identificativo, String(s.idRegeWeb)]) if ((prima[k] || []).length) nuovi[k] = prima[k];
      n++;
    }
    if (prima['*'] && !Object.keys(nuovi).length) nuovi['*'] = prima['*'];
    if (Object.keys(nuovi).length) { tutti[it.identificativo] = nuovi; NOMI.set('pstPdpNomi', tutti); }
    return n;
  }
  // clic sulle iniziali nel pannello: si leggono solo i nomi di quel procedimento
  async function un(id) {
    if (inCorso) { inCorso = false; return; }
    if (caricando || aggInCorso || ctlInCorso || udInCorso) { messaggio('Attendi la fine dell’operazione in corso.'); return; }
    const el = leggiElenco(), it = el && el.items[id];
    if (!it) return;
    inizioLettura();
    const falliti = [], cont = { letti: 0, errori: 0, dove: riga(it, null).registro };
    // il clic rilegge sempre, anche se i nomi sono già in memoria: quelli vecchi si mettono da parte e tornano solo dove manca il nuovo
    const vecchi = togliNomi(id);
    let trovata = false, diretta = false;
    try {
      // prima la lettura diretta dello Stato, che contiene cognome e nome delle parti, senza aprire pagine
      if (direttoPossibile('stato')) {
        messaggio('Rileggo i nomi di ' + cont.dove + '…');
        await leggiSezione(id, 'stato', true);
        diretta = nomiCompleti(it);
      }
      if (diretta) trovata = true;
      // altrimenti la finestra delle iniziali nell’elenco dell’applicazione:
      // prima l’elenco in cui si trova di solito, poi l’altro
      for (const lista of (it.definito || it.archiviato) ? ['definiti', 'attivi'] : ['attivi', 'definiti']) {
        if (!inCorso || trovata) break;
        messaggio('Cerco ' + cont.dove + ' nell’elenco dei ' + NOME_LISTA[lista] + '…');
        if (!(await assicuraLista(lista))) continue;
        let tr = righeLista().find(r => { const x = itemDiRiga(r); return x && x.identificativo === id; });
        if (!tr) {
          try { await righePerPaginaMassime(); } catch (e) {}
          await primaPagina();
          for (let n = 0; n < 200 && inCorso; n++) {
            tr = righeLista().find(r => { const x = itemDiRiga(r); return x && x.identificativo === id; });
            if (tr) break;
            const p = await paginaSuccessiva(); if (!p) break;
          }
        }
        if (tr) { trovata = true; await leggiRiga(tr, it, falliti, cont); }
      }
    } catch (e) { falliti.push(cont.dove + ' · interrotto: ' + e.message); }
    const n = riga(it, NOMI.get('pstPdpNomi') || {}), letti = n.sogg.filter(sg => n.nomiDi(sg).length).length;
    const ripresi = rimettiNomi(it, vecchi);
    fineLettura((letti || trovata ? 'Nomi riletti per ' + cont.dove + ': ' + letti + ' di ' + n.sogg.length : cont.dove + ' non trovato negli elenchi del portale') +
      (ripresi ? ' · per ' + ripresi + ' resta il nome già in memoria' : '') + '.', falliti);
  }

  // avviso temporaneo, visibile anche a pannello chiuso
  function avviso(t, ms) {
    const vecchio = document.getElementById('pstAvviso'); if (vecchio) vecchio.remove();
    const d = h('div', 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#223;color:#fff;padding:8px 14px;border-radius:8px;font:13px sans-serif;box-shadow:0 2px 12px rgba(0,0,0,.4);max-width:80vw', t);
    d.id = 'pstAvviso'; document.body.appendChild(d);
    if (ms) setTimeout(() => d.remove(), ms);
  }
  // “Deposita atto successivo”: si chiude il pannello, si cerca il procedimento nell’elenco dell’applicazione, lo si seleziona
  // e si preme il pulsante dell’applicazione. L’indirizzo a cui porta si ricorda, per andarci direttamente le volte successive.
  const RX_SUCC = /atto\s+successiv|deposit\w*\s+successiv/i;
  // cerca il procedimento nell’elenco dell’applicazione (prima nell’elenco a cui appartiene), lo porta in vista e lo seleziona
  async function selezionaInElenco(id) {
    const el = leggiElenco(), it = el && el.items[id]; if (!it) return null;
    const dove = riga(it, null).registro;
    const def = !!(((el.liste || {}).definiti || {})[id]) || !!(it.definito || it.archiviato);
    let tr = null;
    for (const lista of def ? ['definiti', 'attivi'] : ['attivi', 'definiti']) {
      avviso('Cerco ' + dove + ' nell’elenco dei ' + NOME_LISTA[lista] + '…');
      if (!(await assicuraLista(lista))) continue;
      try { await righePerPaginaMassime(); } catch (e) {}
      const cerca = () => righeLista().find(r => { const x = itemDiRiga(r); return x && x.identificativo === id; });
      tr = cerca();
      if (!tr) { await primaPagina(); for (let n = 0; n < 200 && !(tr = cerca()); n++) { if (!(await paginaSuccessiva())) break; } }
      if (tr) break;
    }
    if (!tr) { avviso(dove + ' non trovato negli elenchi del portale.', 6000); return null; }
    if (tr.scrollIntoView) tr.scrollIntoView({ block: 'center' });
    const sel = tr.querySelector('p-tableradiobutton .ui-radiobutton-box, p-tableradiobutton .p-radiobutton-box, .ui-radiobutton-box, .p-radiobutton-box, input[type="radio"]');
    (sel || tr.cells[0] || tr).click();
    const v = document.getElementById('pstAvviso'); if (v) v.remove();
    return tr;
  }
  const occupato = () => caricando || aggInCorso || ctlInCorso || inCorso || udInCorso || depInCorso;
  async function depositaSuccessivo(id) {
    const el = leggiElenco(), it = el && el.items[id]; if (!it) return;
    if (occupato()) { messaggio('Attendi la fine dell’operazione in corso.'); return; }
    const rotta = LS.get('pstPdpRottaSucc');
    chiudi();
    if (rotta && rotta.indexOf('{id}') >= 0) { history.pushState({}, '', rotta.split('{id}').join(id)); window.dispatchEvent(new PopStateEvent('popstate', { state: {} })); return; }
    caricando = 'deposito';
    try {
      if (!(await selezionaInElenco(id))) return;
      const attivo = b => !b.disabled && !b.classList.contains('ui-state-disabled') && !b.classList.contains('p-disabled') && !b.hasAttribute('disabled');
      const pulsanti = () => Array.from(document.querySelectorAll('button, a, [role="button"]')).filter(b => !(pannello && pannello.contains(b)));
      const bt = await finche(() => pulsanti().find(b => RX_SUCC.test(b.textContent || '') && attivo(b)), 5000, 150);
      if (!bt) {
        const nomi = unici(pulsanti().map(b => (b.textContent || '').replace(/\s+/g, ' ').trim()).filter(t => t && t.length < 40));
        avviso('Procedimento selezionato, ma non trovo il pulsante per il deposito di un atto successivo. Pulsanti presenti: ' + nomi.slice(0, 15).join(' · '), 15000);
        return;
      }
      const prima = location.pathname;
      bt.click();
      const dopo = await finche(() => location.pathname !== prima ? location.pathname : null, 6000, 200);
      if (dopo && dopo.indexOf(id) >= 0) LS.set('pstPdpRottaSucc', dopo.split(id).join('{id}'));
    } catch (e) { avviso('Deposito atto successivo: ' + e.message, 8000); }
    finally { caricando = ''; }
  }
  // “Apri nell’app”: la pagina dell’applicazione che corrisponde alla sottoscheda aperta
  // Udienze → Stato del procedimento con lo storico udienze aperto; Sentenze e Impugnazioni → Stato; Depositi → elenco dei depositi;
  // Panoramica, Soggetti, Iscrizioni, Dati completi → elenco dei procedimenti con il procedimento selezionato
  const DEST_APP = { udienze: 'Stato del procedimento, con lo storico udienze', sentenze: 'Stato del procedimento', impugnazioni: 'Stato del procedimento', depositi: 'Elenco depositi' };
  async function apriNellApp(id, sez) {
    if (occupato()) { messaggio('Attendi la fine dell’operazione in corso.'); return; }
    const f = fonteDi(sez);
    if (f) {
      vai(ROTTE[f](id));
      if (sez === 'udienze') {
        const bt = await finche(() => Array.from(document.querySelectorAll('button')).find(x => /storico\s+udienze/i.test(x.textContent || '') && !(pannello && pannello.contains(x))), 15000, 250);
        if (bt) { await attendi(400); bt.click(); }
      }
      return;
    }
    chiudi();
    caricando = 'apri';
    try { await selezionaInElenco(id); } catch (e) { avviso('Apri nell’app: ' + e.message, 8000); }
    finally { caricando = ''; }
  }

  // nomi mancanti (ultima fase di “Aggiorna”): l’estensione apre da sé l’elenco dei procedimenti autorizzati e poi quello dei definiti, sotto il pannello
  // Nomi completi: prima dallo Stato letto direttamente (contiene cognome e nome delle parti); i procedimenti con nomi letti
  // dalle versioni precedenti (nome prima del cognome) si rileggono una volta. Solo per quelli che restano senza nomi,
  // e se l’aggiornamento è stato chiesto a mano, si apre la finestra delle iniziali nell’elenco dell’applicazione.
  async function leggiNomiMancanti(avanza, manuale, attivo) {
    attivo = attivo || (() => true);
    const v2 = LS.get('pstPdpNomiV2') || {}, el = leggiElenco() || { items: {} };
    const da = Object.values(el.items).filter(it => (it.inizialiSoggetti || []).length && (!nomiCompleti(it) || !v2[it.identificativo]));
    if (!da.length) return 'Nomi completi: tutti in memoria.';
    let letti = 0;
    if (direttoPossibile('stato')) {
      for (let i = 0; i < da.length && attivo(); i++) {
        const id = da[i].identificativo;
        avanza('Nomi completi: ' + (i + 1) + ' di ' + da.length + '…');
        const prima = togliNomi(id);
        try { await leggiSezione(id, 'stato', true); } catch (e) {}
        rimettiNomi(da[i], prima);
        if (!attivo()) break;
        v2[id] = 1;
        if (nomiCompleti(da[i])) letti++;
      }
      LS.set('pstPdpNomiV2', v2);
    }
    const restano = da.filter(it => !nomiCompleti(it));
    let testo = 'Nomi completi letti per ' + letti + ' procedimenti.';
    if (restano.length && manuale && attivo()) {
      inCorso = true;
      try { testo += ' ' + await leggiNomiDaElenco(avanza); } finally { inCorso = false; }
    } else if (restano.length) testo += ' Senza nomi completi ' + restano.length + ' procedimenti: ' + restano.slice(0, 6).map(it => riga(it, null).registro).join('; ') + (restano.length > 6 ? '; …' : '') + ' (il portale non li restituisce nello Stato).';
    return testo;
  }
  // nomi dalla finestra delle iniziali dell’applicazione (solo per i procedimenti che lo Stato lascia senza nomi)
  async function leggiNomiDaElenco(avanza) {
    const el0 = leggiElenco();
    if (el0 && Object.keys(el0.items).length && Object.values(el0.items).every(nomiCompleti)) return '';
    const falliti = [], note = [], cont = { letti: 0, errori: 0, dove: '' };
    let saltati = 0, pagine = 0;
    try {
      for (const lista of ['attivi', 'definiti']) {
        if (!inCorso) break;
        if (!Object.values(leggiElenco().items).some(it => !nomiCompleti(it) && (((leggiElenco().liste || {})[lista] || {})[it.identificativo]))) continue;   // nessun nome mancante in questo elenco
        avanza('Nomi mancanti: apro l’elenco dei ' + NOME_LISTA[lista] + '…');
        if (!(await assicuraLista(lista))) { note.push('elenco dei ' + NOME_LISTA[lista] + ' non raggiunto'); continue; }
        try { await righePerPaginaMassime(); } catch (e) {}
        await primaPagina();
        let pagina = 1;
        while (inCorso) {
          pagine++; cont.dove = NOME_LISTA[lista] + ', pagina ' + pagina;
          for (const r of righeLista()) {
            if (!inCorso) break;
            const it = itemDiRiga(r);
            if (it && nomiCompleti(it)) { saltati++; continue; }
            await leggiRiga(r, it, falliti, cont);
          }
          disegna();
          if (!inCorso) break;
          const p = await paginaSuccessiva();
          if (p === null) note.push(Maiusc(NOME_LISTA[lista]) + ': la pagina ' + (pagina + 1) + ' non si è caricata');
          if (!p) break;
          pagina++;
        }
      }
    } catch (e) { note.push('interrotto: ' + e.message); }
    SS.set('pstPdpNomiKo', falliti);
    const ko = falliti.length ? ' Senza nomi completi ' + falliti.length + ' procedimenti (il portale non li ha restituiti): ' + falliti.slice(0, 6).join('; ') + (falliti.length > 6 ? '; …' : '') + '.' : '';
    return 'Dalla finestra delle iniziali: ' + cont.letti + ' nomi.' + ko + (note.length ? ' ' + note.join(' · ') + '.' : '');
  }

  function csv() {
    const v = pannello.__righe || [];
    const e = x => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"';
    const testo = [COLONNE.map(c => e(c[1])).join(';')].concat(v.map(r => COLONNE.map(c => e(c[4](r).join('\n'))).join(';'))).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + testo], { type: 'text/csv;charset=utf-8' }));
    a.download = 'procedimenti_pdp_' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
  }
  function chiudi() { aperto = false; if (pannello) pannello.style.display = 'none'; }
  // ---------- depositi: pagina riepilogativa di tutti i depositi ----------
  // Fonti: i depositi di ogni procedimento (sezione Depositi, lettura diretta o per pagine) e l’elenco generale dei depositi
  // dell’applicazione (pagina “consultazioni/depositi”), che comprende anche gli atti non legati a un procedimento autorizzato.
  // Tutto si conserva nel browser (pstPdpDepositi), così la pagina si apre subito anche dopo un nuovo accesso.
  const DEP_K = 'pstPdpDepositi';
  const depLeggi = () => { const d = LS.get(DEP_K) || {}; d.per = d.per || {}; d.gen = d.gen || {}; return d; };
  const chiaveDep = x => x && (x.identificativo != null ? String(x.identificativo) : x.id != null ? String(x.id) : null);
  function ricordaDepositi(id, completa) {
    const v = vociDi(id, 'depositi'); if (!v.length || !v.every(x => x.stato === 200)) return;
    const d = depLeggi(), m = {};
    depositiDi(id).forEach(x => { const k = chiaveDep(x); if (k) m[k] = x; });
    d.perOk = d.perOk || {};
    // si confronta solo una lettura completa (diretta) con una precedente lettura completa: una lettura fatta aprendo le
    // pagine può aver perso qualche pagina e farebbe sembrare nuovi depositi già noti
    if (completa && d.per[id] && d.perOk[id]) { const det = confrontaDepositi(d.per[id], m); if (det.length) nvAggiungi(id, 'depositi', det); }
    if (completa) d.perOk[id] = 1; else delete d.perOk[id];
    d.per[id] = m; d.ora = new Date().toISOString();
    LS.set(DEP_K, d);
  }
  // campi del deposito che contano per le novità: stato della pratica ed esiti
  const CAMPI_DEP = ['codiceStatoPratica', 'descrizioneStatoPratica', 'codiceStatoAccessoAtti', 'descrizioneStatoAccessoAtti', 'dataArrivo', 'annotazione', 'totaleAttiContestuali'];
  const firmaDep = x => { const f = {}; CAMPI_DEP.forEach(k => { if (!vuoto(x[k]) && typeof x[k] !== 'object') f[k] = String(x[k]); }); return f; };
  const descrDep = x => [x.descrizioneTipoAtto, x.dataInvio ? 'inviato il ' + fmtDT(x.dataInvio) : '', x.descrizioneStatoPratica].filter(Boolean).join(' · ');
  function confrontaDepositi(prima, ora) {
    const det = [];
    for (const k of Object.keys(ora)) {
      if (!prima[k]) { det.push('Nuovo deposito: ' + descrDep(ora[k])); continue; }
      const c = confrontoPrudente(firmaDep(prima[k]), firmaDep(ora[k]));
      if (c.diff.length) det.push('Deposito ' + descrDep(prima[k]).split(' · ').slice(0, 2).join(' ') + ': ' + c.diff.join('; '));
    }
    return det;
  }
  // novità sui depositi dell’elenco generale non collegati a un procedimento (gli altri li segnala la lettura per procedimento)
  function confrontaGenerale(prima, ora) {
    const el = leggiElenco() || { items: {} }, det = [];
    const p = {}, o = {};
    for (const k of Object.keys(ora)) if (!procDiDeposito(ora[k], el)) { o[k] = ora[k]; if (prima[k]) p[k] = prima[k]; }
    const righe = confrontaDepositi(Object.assign({}, prima, p), o).filter(t => !/^Nuovo deposito/.test(t) || Object.keys(prima).length);
    if (!righe.length) return;
    const s = nvLeggi(), q = new Date().toISOString();
    s.voci.unshift({ k: q + 'gen-depositi', c: MEM.ctl || '', tipo: 'depositi', id: null, lista: 'depositi', t: 'Depositi senza procedimento', u: '', s: '', quando: q, dettaglio: righe.slice(0, 12), letto: false });
    s.voci = s.voci.slice(0, 600); nvScrivi(s); homeCard(); nvBadge();
  }
  function ricordaDepositiGenerali(items) {
    const d = depLeggi();
    items.forEach(x => { const k = chiaveDep(x); if (k) d.gen[k] = x; });
    d.oraGen = new Date().toISOString();
    LS.set(DEP_K, d);
  }
  const RX_DEP_GEN = /\/consultazioni\/depositi\/?$/;
  // I depositi dell’elenco generale non hanno necessariamente gli stessi nomi di campo di quelli letti per procedimento:
  // i valori si cercano per nome di campo (fino a due livelli di profondità), con più forme possibili.
  function campiPiatti(x) {
    const out = [];
    const giu = (v, pre, liv) => { if (!v || typeof v !== 'object' || Array.isArray(v) || liv > 2) return; for (const k of Object.keys(v)) { out.push([pre + k, k, v[k]]); giu(v[k], pre + k + '.', liv + 1); } };
    giu(x, '', 0);
    return out;
  }
  function trovaCampo(x, rx, tipo) {
    // il nome si confronta sia da solo sia con il percorso (“statoDeposito.descrizione”)
    for (const [pth, k, v] of campiPiatti(x)) {
      if (!(rx.test(k) || rx.test(pth)) || v == null || v === '') continue;
      if (tipo === 'data' && !(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v))) continue;
      if (tipo === 'testo' && typeof v !== 'string') continue;
      if (tipo === 'num' && !(typeof v === 'number' || /^\d+$/.test(String(v)))) continue;
      if (typeof v === 'object') continue;
      return v;
    }
    return null;
  }
  // registro del deposito: un oggetto con numero e anno, oppure campi numero…/anno… separati
  function registroDi(x) {
    for (const [, k, v] of campiPiatti(x)) if (v && typeof v === 'object' && !Array.isArray(v) && v.numero != null && v.anno != null) return { tipo: v.codiceTipoRegistro || v.tipoRegistro || v.codice || '', numero: String(v.numero), anno: String(v.anno), k };
    const n = trovaCampo(x, /^numero(registro|procedimento|rg|rgnr|fascicolo)?$/i, 'num'), a = trovaCampo(x, /^anno(registro|procedimento|rg|rgnr|fascicolo)?$/i, 'num');
    return n != null && a != null ? { tipo: trovaCampo(x, /tiporegistro/i, 'testo') || '', numero: String(n), anno: String(a) } : null;
  }
  // procedimento a cui appartiene un deposito: un campo con l’identificativo di un procedimento dell’elenco, altrimenti lo stesso registro
  function procDiDeposito(x, el) {
    if (!x || !el) return null;
    for (const [pth, , v] of campiPiatti(x)) if (typeof v === 'string' && el.items[v] && pth !== 'identificativo') return v;
    const r = registroDi(x); if (!r) return null;
    for (const it of Object.values(el.items)) for (const i of it.iscrizioniRegistro || []) if (String(i.numero) === r.numero && String(i.anno) === r.anno && (!r.tipo || !i.codiceTipoRegistro || r.tipo === i.codiceTipoRegistro)) return it.identificativo;
    return null;
  }
  function righeDepositi() {
    const d = depLeggi(), el = leggiElenco() || { items: {} }, out = {};
    for (const pid of Object.keys(d.per)) for (const k of Object.keys(d.per[pid])) out[k] = { dep: Object.assign({}, d.gen[k] || {}, d.per[pid][k]), pid };
    for (const k of Object.keys(d.gen)) if (!out[k]) out[k] = { dep: d.gen[k], pid: procDiDeposito(d.gen[k], el) };
    return Object.values(out).map(o => {
      const x = o.dep, it = o.pid && el.items[o.pid], rr = it ? riga(it, null) : null;
      const r = registroDi(x), reg = r ? (r.tipo ? r.tipo + ' ' : '') + r.numero + '/' + r.anno : '';
      const tc = (rx, t) => trovaCampo(x, rx, t);
      return {
        dep: x, pid: it ? o.pid : null, chiusa: it ? !!(it.definito || it.archiviato || (((el.liste || {}).definiti || {})[o.pid])) : null,
        proc: rr ? rr.registro : reg,
        uff: (rr && rr.ufficio) || (tc(/^descrizione.*ufficio|ufficio.*descrizione|^ufficio$|denominazione.*ufficio/i, 'testo') || ''),
        invio: x.dataInvio || tc(/invio|deposit|trasmission|^data$/i, 'data') || '',
        arrivo: x.dataArrivo || tc(/arriv|ricezion|ricevut|accettazion/i, 'data') || '',
        stato: x.descrizioneStatoPratica || tc(/^descrizione.*stato|stato.*descrizione|^stato$|esito/i, 'testo') || '',
        tipo: x.descrizioneTipoAtto || tc(/^descrizione.*atto|tipo.*atto|atto.*tipo|^tipo$/i, 'testo') || '',
        contest: x.totaleAttiContestuali != null ? x.totaleAttiContestuali : tc(/contestual/i, 'num'),
        annot: x.annotazione || tc(/annotaz|^note$|oggetto/i, 'testo') || '', prog: x.progressivo
      };
    });
  }
  // tre evidenziazioni: procedimento in corso, procedimento definito o archiviato, nessun procedimento collegato
  const categoriaDep = r => !r.pid ? 'nessuno' : r.chiusa ? 'definito' : 'corso';
  const STILE_DEP = {
    corso: ['background:#fff;color:#111;--barra:#1d7a3a', 'Procedimento in corso', 'procedimento in corso'],
    definito: ['background:#eef0f4;color:#5c6270;--barra:#8a90a0', 'Procedimento definito o archiviato', 'procedimento definito'],
    nessuno: ['background:#fff8e1;color:#6b5a1e;font-style:italic;--barra:#d4a017', 'Deposito non collegato a un procedimento dell’elenco', 'nessun procedimento collegato']
  };
  const COL_DEP = [
    ['proc', 'Procedimento', r => r.proc], ['uff', 'Ufficio', r => r.uff], ['invio', 'Inviato', r => fmtDT(r.invio)], ['arrivo', 'Arrivato', r => fmtDT(r.arrivo)],
    ['stato', 'Stato', r => r.stato], ['tipo', 'Tipo di atto', r => r.tipo], ['contest', 'Atti contestuali', r => r.contest == null ? '' : String(r.contest)], ['annot', 'Annotazione', r => r.annot]
  ];
  let depInCorso = false;
  // “Aggiorna depositi”: elenco generale (diretto se la richiesta è già nota, altrimenti aprendo la pagina dell’applicazione)
  // e depositi di ogni procedimento in corso (e dei definiti, se richiesto)
  async function aggiornaDepositi() {
    if (depInCorso) { interrompiTutto(); disegna(); return; }
    if (occupato()) { messaggio('Attendi la fine dell’operazione in corso.'); return; }
    depInCorso = true; MEM.stop++; disegna();
    const esiti = [], scrivi = t => { const m = pannello.querySelector('[data-sc] [data-m]'); if (m) m.textContent = t; };
    const g = MEM.stop, attivo = () => depInCorso && MEM.stop === g, mostra = t => scrivi(esiti.concat([t]).join(' '));
    try {
      esiti.push(await depositiGenerali(true, attivo, mostra));
      const el = leggiElenco() || { items: {} };
      const ids = Object.values(el.items).filter(it => LS.get('pstPdpDepDef') || !(it.definito || it.archiviato)).map(it => it.identificativo);
      if (attivo()) esiti.push(await perProcedimento('depositi', ids, 'Depositi dei procedimenti', true, attivo, mostra));
      if (MEM.stop !== g) esiti.push('Interrotto: le letture in corso non sono state registrate.');
    } catch (e) { esiti.push('Errore: ' + e.message); }
    depInCorso = false;
    const d = depLeggi(); d.esito = esiti.join(' '); d.ultimo = new Date().toISOString(); LS.set(DEP_K, d);
    disegna();
  }
  // elenco generale con richieste dirette, a pagine grandi; restituisce il numero di depositi letti o null
  async function elencoGeneraleDiretto() {
    const t = richiesteValide('depgen'); if (!t) return null;
    const r0 = t.richieste[0], P = Number(LS.get('pstPdpMaxRighe')) || 50;
    let rq = null; try { rq = r0.b ? JSON.parse(r0.b) : null; } catch (e) {}
    const pag = rq && rq.paging && typeof rq.paging === 'object', inizio = pag ? (Number(rq.paging.page) || 0) : 0;
    const g = MEM.stop, tutti = [];
    let dimEff = null;
    for (let k = 0; k < (pag ? 60 : 1); k++) {
      if (pag) { rq.paging.page = inizio + k; rq.paging.pageSize = P; }
      const ris = await invia(r0.m, r0.raw, {}, pag ? JSON.stringify(rq) : r0.b);
      if (MEM.stop !== g) return null;
      if (ris.stato !== 200) return rifiutoDiretto('depgen', ris, r0.raw);
      let j = null; try { j = JSON.parse(ris.testo); } catch (e) { return rifiutoDiretto('depgen', null, r0.raw); }
      const items = j && j.result && j.result.items; if (!Array.isArray(items)) return rifiutoDiretto('depgen', null, r0.raw);
      tutti.push.apply(tutti, items);
      if (dimEff == null) dimEff = items.length;
      if (!pag || !items.length || items.length < dimEff) break;
    }
    // lettura completa: confronto con la precedente lettura completa, poi la nuova copia
    const d = depLeggi(), ora = {};
    tutti.forEach(x => { const k = chiaveDep(x); if (k) ora[k] = x; });
    if (d.genCompleto) confrontaGenerale(d.gen, ora);
    ricordaDepositiGenerali(tutti);
    const d2 = depLeggi(); d2.genCompleto = new Date().toISOString(); LS.set(DEP_K, d2);
    direttoOk('depgen');
    return tutti.length;
  }
  function disegnaDepositi() {
    const box = pannello.querySelector('[data-sc]'), lista = pannello.querySelector('[data-el]');
    lista.style.display = 'none'; box.style.display = ''; box.innerHTML = '';
    const d = depLeggi();
    const top = h('div', 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px');
    top.appendChild(pulsante('← Elenco', tornaElenco));
    top.appendChild(h('strong', 'font-size:18px', 'Depositi'));
    top.appendChild(pulsante(depInCorso ? 'Interrompi' : 'Aggiorna depositi', aggiornaDepositi));
    const lb = h('label', 'margin-left:6px'); const cb = h('input'); cb.type = 'checkbox'; cb.checked = !!LS.get('pstPdpDepDef');
    cb.addEventListener('change', () => LS.set('pstPdpDepDef', cb.checked)); lb.appendChild(cb); lb.appendChild(document.createTextNode(' leggi anche i procedimenti definiti')); top.appendChild(lb);
    top.appendChild(pulsante('Esporta CSV', () => csvDepositi()));
    const app = pulsante('Apri nell’app', () => vai(PERC + 'depositi')); app.style.marginLeft = 'auto'; top.appendChild(app);
    top.appendChild(pulsante('Chiudi', chiudi));
    box.appendChild(top);
    box.appendChild(h('div', 'color:#667;font-size:12px;margin-bottom:6px', 'Ultimo aggiornamento: ' + (d.ultimo ? new Date(d.ultimo).toLocaleString('it-IT') : 'mai') + (d.esito ? ' · ' + d.esito : '')));
    const m = h('div', 'color:#a00;margin-bottom:6px'); m.setAttribute('data-m', ''); box.appendChild(m);
    // filtri: testo, stato, periodo
    const f = SS.get('pstPdpDepFiltro') || { q: '', stato: '', giorni: '', ord: { c: 'invio', d: -1 } };
    const barra = h('div', 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px');
    const q = h('input', 'padding:4px 8px;min-width:260px'); q.placeholder = 'Cerca (procedimento, tipo di atto, annotazione…)'; q.value = f.q;
    const tutte = righeDepositi();
    const st = h('select', 'padding:3px'); st.appendChild(new Option('tutti gli stati', ''));
    unici(tutte.map(r => r.stato).filter(Boolean)).sort().forEach(x => st.appendChild(new Option(x, x))); st.value = f.stato;
    const pe = h('select', 'padding:3px'); [['', 'qualsiasi data'], ['7', 'ultimi 7 giorni'], ['30', 'ultimi 30 giorni'], ['90', 'ultimi 90 giorni'], ['365', 'ultimo anno']].forEach(([v, t]) => pe.appendChild(new Option(t, v))); pe.value = f.giorni;
    barra.appendChild(q); barra.appendChild(st); barra.appendChild(pe);
    const cnt = h('span', 'color:#556'); barra.appendChild(cnt);
    box.appendChild(barra);
    const cont = h('div'); box.appendChild(cont);
    const salva = () => SS.set('pstPdpDepFiltro', f);
    const ridisegna = () => {
      cont.innerHTML = '';
      const ql = f.q.trim().toLowerCase(), limite = f.giorni ? new Date(Date.now() - Number(f.giorni) * 864e5).toISOString().slice(0, 10) : '';
      let v = tutte.filter(r => (!f.stato || r.stato === f.stato) && (!limite || String(r.invio).slice(0, 10) >= limite) &&
        (!ql || [r.proc, r.uff, r.tipo, r.annot, r.stato, fmtDT(r.invio)].join(' ').toLowerCase().indexOf(ql) >= 0));
      const c = COL_DEP.filter(x => x[0] === f.ord.c)[0] || COL_DEP[2];
      const chiave = r => f.ord.c === 'invio' || f.ord.c === 'arrivo' ? String(r[f.ord.c]) : String(c[2](r)).toLowerCase();
      v.sort((a, b) => chiave(a) < chiave(b) ? -f.ord.d : chiave(a) > chiave(b) ? f.ord.d : 0);
      pannello.__depositi = v;
      cnt.textContent = v.length + ' di ' + tutte.length + ' depositi';
      // legenda delle tre evidenziazioni, con il numero di depositi visibili per ciascuna
      const conta = c => v.filter(r => categoriaDep(r) === c).length;
      const leg = h('div', 'display:flex;gap:14px;flex-wrap:wrap;margin:0 0 8px;font-size:12px;color:#445');
      ['corso', 'definito', 'nessuno'].forEach(c => {
        const x = h('span', 'display:inline-flex;align-items:center;gap:5px');
        x.appendChild(h('span', 'display:inline-block;width:22px;height:14px;border:1px solid #c8ccd8;border-left:4px solid ' + /--barra:([^;']+)/.exec(STILE_DEP[c][0])[1] + ';' + STILE_DEP[c][0]));
        x.appendChild(document.createTextNode(STILE_DEP[c][2] + ' (' + conta(c) + ')'));
        leg.appendChild(x);
      });
      cont.appendChild(leg);
      if (!tutte.length) { cont.appendChild(h('div', 'color:#667;padding:8px 0', 'Nessun deposito in memoria: premi “Aggiorna depositi”.')); return; }
      const t = h('table', 'border-collapse:collapse;width:100%;font-size:13px');
      const hr = t.createTHead().insertRow();
      COL_DEP.forEach(([k, et]) => {
        const th = h('th', 'text-align:left;border-bottom:2px solid #99a;padding:5px 8px;color:#445;background:#f4f5fa;cursor:pointer;white-space:nowrap;position:sticky;top:0', et + (f.ord.c === k ? (f.ord.d > 0 ? ' ▲' : ' ▼') : ''));
        th.addEventListener('click', () => { f.ord = { c: k, d: f.ord.c === k ? -f.ord.d : (k === 'invio' || k === 'arrivo' ? -1 : 1) }; salva(); ridisegna(); });
        hr.appendChild(th);
      });
      const tb = t.createTBody();
      v.forEach(r => {
        const cat = categoriaDep(r);
        const tr = tb.insertRow(); tr.style.cssText = 'border-bottom:1px solid #e3e3ea;cursor:pointer;' + STILE_DEP[cat][0];
        tr.title = STILE_DEP[cat][1];
        const barra = /--barra:([^;']+)/.exec(STILE_DEP[cat][0])[1];
        COL_DEP.forEach(([k, , fn]) => { const td = tr.insertCell(); td.style.cssText = 'padding:5px 8px;vertical-align:top'; td.textContent = fn(r) || (k === 'proc' ? 'nessun procedimento' : ''); if (k === COL_DEP[0][0]) td.style.borderLeft = '4px solid ' + barra; });
        let det = null;
        tr.addEventListener('click', () => {
          if (det) { det.remove(); det = null; return; }
          det = tb.insertRow(tr.sectionRowIndex + 1);
          const cl = det.insertCell(); cl.colSpan = COL_DEP.length; cl.style.cssText = 'padding:8px 14px;background:#fafbfe';
          if (r.pid) { const b = pulsante('Scheda del procedimento', () => apriScheda(r.pid, 'depositi')); b.style.marginBottom = '8px'; cl.appendChild(b); }
          else cl.appendChild(h('div', 'color:#667;margin-bottom:6px', 'Deposito non collegato a un procedimento dell’elenco dei procedimenti autorizzati.'));
          cl.appendChild(albero(r.dep));
        });
      });
      colonneRidimensionabili(t, COL_DEP.map(x => x[0]), () => LS.get('pstPdpLargDepositi'), w => { if (w) LS.set('pstPdpLargDepositi', w); else LS.del('pstPdpLargDepositi'); }, ridisegna);
      cont.appendChild(t);
    };
    q.addEventListener('input', () => { f.q = q.value; salva(); ridisegna(); });
    st.addEventListener('change', () => { f.stato = st.value; salva(); ridisegna(); });
    pe.addEventListener('change', () => { f.giorni = pe.value; salva(); ridisegna(); });
    ridisegna();
  }
  function csvDepositi() {
    const v = pannello.__depositi || [];
    const e = x => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"';
    const testo = [COL_DEP.map(c => e(c[1])).join(';')].concat(v.map(r => COL_DEP.map(c => e(c[2](r))).join(';'))).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + testo], { type: 'text/csv;charset=utf-8' }));
    a.download = 'depositi_pdp_' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
  }
  // ---------- impostazioni e strumenti ----------
  // Indirizzo a cui arrivano le segnalazioni dei colleghi (vuoto: il messaggio si apre senza destinatario)
  const INDIRIZZO_SEGNALAZIONI = 'pst@studiosilvestro.it';
  const URL_LICENZA = 'https://github.com/giasone70/pst-assistente-rilasci/blob/main/LICENSE';
  const URL_PRIVACY = 'https://github.com/giasone70/pst-assistente-rilasci/blob/main/PRIVACY.md';
  function svuotaCopia() {
    if (!confirm('Cancellare la copia locale dell’elenco e delle sezioni lette? I nomi già letti, le novità e i depositi restano.')) return;
    MEM.el = null; MEM.sez = {}; vista = { tipo: 'elenco' }; SS.del('pstPdpVista'); SS.del('pstPdpSez'); SS.del('pstPdpSogg'); LS.del('pstPdpElenco'); SS.del('pstPdpFiltro'); SS.del('pstPdpNomiKo'); disegna();
  }
  async function testoDiagnostica() {
    diag();
    const dep = depLeggi(), t = LS.get('pstPdpDiretto') || {};
    // gli identificativi dei fascicoli (uuid) non escono mai nella diagnostica
    return ('PST assistente v' + (window.__pstVersione || '?') + ' · diagnostica PDP · ' + new Date().toLocaleString('it-IT') + '\n' +
      pannello.querySelector('[data-d]').textContent + '\n' +
      'Richieste dirette imparate: ' + (Object.keys(t).map(k => k + ' (' + ((t[k].richieste || []).map(r => r.m + ' ' + String(r.raw || r.u).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '{id}')).join(', ')) + ')').join('; ') || 'nessuna') + '\n' +
      'Depositi in memoria: elenco generale ' + Object.keys(dep.gen).length + ', procedimenti con depositi letti ' + Object.keys(dep.per).length + ', senza procedimento ' + righeDepositi().filter(r => !r.pid).length + '\n' +
      'Ultimo aggiornamento: ' + (nvLeggi().ultimoEsito || '-') + '\n' +
      'Pagina: ' + location.pathname + ' · browser: ' + navigator.userAgent).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '{id}');
  }
  async function copiaTesto(testo) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(testo); return true; } } catch (e) {}
    try { const ta = h('textarea'); ta.value = testo; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; } catch (e) { return false; }
  }
  function disegnaImpostazioni() {
    const box = pannello.querySelector('[data-sc]'), lista = pannello.querySelector('[data-el]');
    lista.style.display = 'none'; box.style.display = ''; box.innerHTML = '';
    const top = h('div', 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px');
    top.appendChild(pulsante('← Elenco', tornaElenco));
    top.appendChild(h('strong', 'font-size:18px', 'Impostazioni e strumenti'));
    const x = pulsante('Chiudi', chiudi); x.style.marginLeft = 'auto'; top.appendChild(x);
    box.appendChild(top);
    const m = h('div', 'color:#a00;margin-bottom:8px'); m.setAttribute('data-m', ''); box.appendChild(m);
    const sezione = (titolo, nota) => { const d = h('div', 'border:1px solid #d5d9e6;border-radius:8px;padding:10px 14px;margin-bottom:12px;max-width:900px'); d.appendChild(h('div', 'font-weight:700;margin-bottom:4px', titolo)); if (nota) d.appendChild(h('div', 'color:#667;font-size:12px;margin-bottom:8px', nota)); box.appendChild(d); return d; };
    const riga = (d, ...el) => { const r = h('div', 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:4px 0'); el.forEach(e => r.appendChild(e)); d.appendChild(r); };
    const casella = (testo, val, cambia) => { const l = h('label'); const c = h('input'); c.type = 'checkbox'; c.checked = !!val; c.addEventListener('change', () => cambia(c.checked)); l.appendChild(c); l.appendChild(document.createTextNode(' ' + testo)); return l; };

    const a = sezione('Aggiornamento', 'Elenchi, udienze, depositi con i loro esiti e nomi completi si leggono con richieste dirette al portale.');
    const s = nvLeggi();
    riga(a, casella('Controllo automatico quando apri la home del portale (al massimo ogni ' + NV_ORE + ' ore)', s.auto, v => { const z = nvLeggi(); z.auto = v; nvScrivi(z); }));
    riga(a, casella('Leggi anche i depositi dei procedimenti definiti', LS.get('pstPdpDepDef'), v => LS.set('pstPdpDepDef', v)));
    if (s.ultimoEsito) a.appendChild(h('div', 'color:#556;font-size:12px;margin-top:6px', 'Ultimo aggiornamento' + (s.ultimoTentativo ? ' del ' + new Date(s.ultimoTentativo).toLocaleString('it-IT') : '') + ': ' + s.ultimoEsito));

    const e = sezione('Esportazione e dati locali');
    riga(e, pulsante('Esporta l’elenco in CSV', csv), pulsante('Esporta i depositi in CSV', () => { pannello.__depositi = righeDepositi(); csvDepositi(); }));
    riga(e, pulsante('Svuota copia locale', svuotaCopia), h('span', 'color:#667;font-size:12px', 'Cancella l’elenco e le sezioni lette; nomi, novità e depositi restano.'));

    const g = sezione('Segnala un problema o un suggerimento', 'Il messaggio contiene il testo che scrivi qui e, se lo lasci spuntato, i dati tecnici dell’estensione (nessun nome di parti o numero di procedimento).');
    const tipo = h('select', 'padding:3px'); ['Problema', 'Suggerimento'].forEach(t => tipo.appendChild(new Option(t, t)));
    const testo = h('textarea', 'width:100%;max-width:860px;min-height:110px;padding:6px;font:inherit;box-sizing:border-box');
    testo.placeholder = 'Cosa è successo, in quale pagina, cosa ti aspettavi…';
    let conDiag = true;
    g.appendChild(tipo); g.appendChild(testo);
    riga(g, casella('allega i dati tecnici (diagnostica)', true, v => { conDiag = v; }));
    const componi = async () => tipo.value + ' · PST assistente v' + (window.__pstVersione || '?') + '\n\n' + testo.value.trim() + (conDiag ? '\n\n----- dati tecnici -----\n' + await testoDiagnostica() : '');
    riga(g,
      pulsante('Invia per email', async () => {
        const corpo = await componi();
        const url = 'mailto:' + encodeURIComponent(INDIRIZZO_SEGNALAZIONI) + '?subject=' + encodeURIComponent('PST assistente: ' + tipo.value.toLowerCase()) + '&body=' + encodeURIComponent(corpo.slice(0, 1800));
        if (corpo.length > 1800) await copiaTesto(corpo);
        location.href = url;
        messaggio(corpo.length > 1800 ? 'Il messaggio completo è anche negli appunti: se l’email risulta tagliata, incollalo al posto del testo.' : 'Si apre il programma di posta con il messaggio pronto.');
      }),
      pulsante('Copia il messaggio', async () => messaggio((await copiaTesto(await componi())) ? 'Messaggio copiato negli appunti.' : 'Copia non riuscita.')),
      pulsante('Copia solo la diagnostica', copiaDiagnostica));
    const piede = h('div', 'color:#889;font-size:12px');
    const lnk = (t, u) => { const x = h('a', 'color:#1450a8', t); x.href = u; x.target = '_blank'; x.rel = 'noopener'; return x; };
    piede.append('PST assistente v' + (window.__pstVersione || '?') + ' · non collegata al Ministero della Giustizia · © 2026 ', lnk('studiosilvestro.it', 'https://studiosilvestro.it'), ' · ', lnk('Licenza d’uso', URL_LICENZA), ' · ', lnk('Informativa privacy', URL_PRIVACY), ' · segnalazioni: ', lnk(INDIRIZZO_SEGNALAZIONI, 'mailto:' + INDIRIZZO_SEGNALAZIONI));
    box.appendChild(piede);
  }
  // diagnostica: non si mostra sullo schermo, si copia negli appunti
  async function copiaDiagnostica() {
    const ok = await copiaTesto(await testoDiagnostica());
    messaggio(ok ? 'Diagnostica copiata negli appunti.' : 'Copia non riuscita: il browser non ha concesso l’accesso agli appunti.');
  }
  function apriVista(tipo) {
    if (!pannello) return;
    vista = tipo === 'depositi' ? { tipo: 'depositi' } : { tipo: 'elenco' };
    SS.set('pstPdpVista', vista);
    apri();
  }

  function apri() {
    aperto = true;
    pannello.style.display = 'block';
    disegna();
    const el = leggiElenco();
    if (!el || !Object.keys(el.items).length) messaggio('Nessun dato in memoria: premi “Aggiorna” per leggere gli elenchi dei procedimenti autorizzati e dei definiti.');
    pannello.querySelector('[data-q]').focus();
  }

  function costruisci() {
    const bt = document.createElement('button'); btnApri = bt;
    bt.textContent = 'Elenco procedimenti';
    bt.style.cssText = 'position:fixed;left:8px;bottom:40px;z-index:2147483645;padding:4px 8px;font:12px sans-serif;cursor:pointer;opacity:.85';
    bt.addEventListener('click', () => (aperto ? chiudi() : apri()));
    document.body.appendChild(bt);

    pannello = document.createElement('div');
    pannello.style.cssText = 'display:none;position:fixed;inset:0;z-index:2147483646;background:#fff;color:#111;overflow:auto;' +
      'padding:12px;font:13px sans-serif;box-sizing:border-box';
    pannello.innerHTML = '<div data-el><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">' +
      '<strong>Procedimenti autorizzati</strong>' +
      '<input data-q type="search" placeholder="Cerca in tutte le colonne" style="padding:3px 6px;min-width:260px">' +
      '<label title="Procedimenti in corso"><input data-fc type="checkbox"> in corso</label><label title="Procedimenti definiti e archiviati"><input data-fd type="checkbox"> definiti</label>' +
      '<button data-nv>Novità</button><button data-dp title="Tutti i depositi: elenco generale dell’applicazione e depositi di ogni procedimento">Depositi</button><button data-a title="Rilegge l’elenco dei procedimenti autorizzati e quello dei definiti, poi le udienze dei procedimenti in corso e infine i nomi che mancano">Aggiorna</button><button data-im title="Controllo automatico, esportazione in CSV, copia locale, diagnostica e segnalazioni">Impostazioni</button>' +
      '<button data-x style="margin-left:auto">Chiudi</button></div>' +
      '<div data-c style="margin-bottom:4px"></div><div data-d style="display:none"></div><div data-m style="color:#a00;margin-bottom:4px"></div><div data-ko></div>' +
      '<table style="border-collapse:collapse;width:100%"></table></div><div data-sc style="display:none"></div>';
    document.body.appendChild(pannello);
    { const sc = pannello.querySelector('[data-sc]'); let att = false;
      new MutationObserver(() => { if (att) return; att = true; Promise.resolve().then(() => { att = false; avvolgiTabelle(sc); }); }).observe(sc, { childList: true, subtree: true }); }
    pannello.querySelector('[data-q]').value = SS.get('pstPdpFiltro') || '';
    const mostra = LS.get('pstPdpMostra') || { corso: true, def: !LS.get('pstPdpNascondi') };
    pannello.querySelector('[data-fc]').checked = mostra.corso !== false;
    pannello.querySelector('[data-fd]').checked = mostra.def !== false;
    pannello.querySelector('[data-q]').addEventListener('input', disegna);
    pannello.querySelector('[data-fc]').addEventListener('change', disegna);
    pannello.querySelector('[data-fd]').addEventListener('change', disegna);
    pannello.querySelector('[data-a]').addEventListener('click', aggiorna);
    pannello.querySelector('[data-im]').addEventListener('click', () => { vista = { tipo: 'impostazioni' }; SS.set('pstPdpVista', vista); disegna(); pannello.scrollTop = 0; });
    pannello.querySelector('[data-dp]').addEventListener('click', () => { vista = { tipo: 'depositi' }; SS.set('pstPdpVista', vista); disegna(); pannello.scrollTop = 0; });
    pannello.querySelector('[data-nv]').addEventListener('click', () => { vista = { tipo: 'novita' }; SS.set('pstPdpVista', vista); disegna(); pannello.scrollTop = 0; });
    pannello.querySelector('[data-x]').addEventListener('click', chiudi);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && aperto) { if (vista.tipo !== 'elenco') tornaElenco(); else chiudi(); } });
  }
  // in ogni pagina dell’applicazione con la barra delle pagine (elenchi, depositi) la tendina va al valore più alto
  async function tendinaAutomatica() {
    if (MEM.tendina || caricando || aggInCorso || ctlInCorso || inCorso || udInCorso) return;
    const dd = document.querySelector('p-paginator p-dropdown, p-paginator .ui-dropdown, p-paginator .p-dropdown');
    if (!dd || (pannello && pannello.contains(dd))) return;
    if (document.querySelector('.ui-dropdown-panel, .p-dropdown-panel, .ui-dropdown-items-wrapper')) return;   // una tendina aperta dall’utente
    const lab = dd.querySelector('.ui-dropdown-label, .p-dropdown-label');
    const ora = lab ? Number(lab.textContent.trim()) : NaN, max = Number(LS.get('pstPdpMaxRighe')) || 0;
    if (max && ora >= max) return;
    const t = MEM.tendinaTent = MEM.tendinaTent || {}, k = location.pathname;
    if ((t[k] || 0) >= 2) return;   // due tentativi per pagina al massimo
    t[k] = (t[k] || 0) + 1;
    try { await righePerPaginaMassime(); } catch (e) {}
  }
  function avvia() {
    costruisci(); nvBadge(); homeCard();
    window.addEventListener('pstPdpApri', e => apriVista(e && e.detail));
    try { const v = sessionStorage.getItem('pstPdpApri'); if (v) { sessionStorage.removeItem('pstPdpApri'); setTimeout(() => apriVista(v), 300); } } catch (e) {}
    setInterval(tendinaAutomatica, 2000);
    let ultimo = location.pathname;
    setTimeout(avvioAutomatico, 5000);
    setInterval(() => { if (location.pathname !== ultimo) { ultimo = location.pathname; MEM.tendinaTent = {}; homeCard(); if (/\/home\/?$/.test(ultimo)) setTimeout(avvioAutomatico, 4000); } }, 1500);
  }
  if (document.body) avvia(); else document.addEventListener('DOMContentLoaded', avvia);
})();
