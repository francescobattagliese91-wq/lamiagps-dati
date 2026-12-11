// Prova i lettori dell'app sui documenti ufficiali elencati nell'indice.
// Salva SOLO numeri aggregati (righe lette, gruppi, ultima posizione per classe/fascia): nessun nome, nessun dato personale.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const L = require('./lettori.cjs');
const XLSX = require('../vendor/sheetjs/xlsx.full.min.js');
const RADICE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const UA = 'LaMiaGPS-verifica/0.1 (app non ufficiale)';
const nessuno = { cognome: '-', nome: '-', incroci: true }; // incroci: nomi usati solo in memoria per abbinare, mai salvati

import crypto from 'node:crypto';
// cache dei documenti già letti (resta nella cache privata di GitHub Actions, non nel repository: contiene le chiavi dei nomi)
const CACHE = path.join(RADICE, '.cache', 'letture');
fs.mkdirSync(CACHE, { recursive: true });
const FINE = Date.now() + Number(process.env.MINUTI || 150) * 60000;
async function inCache(url, leggi) {
  const f = path.join(CACHE, crypto.createHash('sha1').update(url).digest('hex') + '.json');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  if (Date.now() > FINE) throw new Error('tempo esaurito, al prossimo giro');
  const v = await leggi();
  fs.writeFileSync(f, JSON.stringify(v));
  return v;
}

async function scarica(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.arrayBuffer();
}

for (const f of fs.readdirSync(path.join(RADICE, 'indice')).filter((x) => /^[a-z-]+\.json$/.test(x))) {
  const id = f.replace('.json', '');
  const idx = JSON.parse(fs.readFileSync(path.join(RADICE, 'indice', f), 'utf8'));
  const esito = { provincia: idx.provincia, verificato: new Date().toISOString(), bollettini: [], graduatorie: [] };
  // dati per la ricerca su qualsiasi graduatoria: SENZA nomi, cognomi o date di nascita
  const dati = { provincia: idx.provincia, aggiornato: new Date().toISOString(), campiNomina: ['posizione', 'punteggio', 'scuola', 'denominazione', 'contratto', 'ore', 'cattedra', 'posto'], bollettini: [], graduatorie: {} };
  const nominati = new Map(); // chiave nome -> prima nomina; resta in memoria e non viene scritta
  // bollettini: quelli riconosciuti dal nome e, fuori Salerno, anche gli altri PDF delle pagine di nomine (si tengono se contengono righe di nomina)
  const boll = idx.documenti.filter((d) => !d.sottotipo && !d.archivio && !d.nonPiuVisto && /\.pdf|download/i.test(d.url) &&
      (d.tipo === 'bollettino' || (/nomin|turno|esit|individua|bollettin|incaric/i.test(`${d.titolo} ${d.titoloPagina}`) && !/graduatori/i.test(d.titolo || '') && d.tipo !== 'graduatoria')))
    .sort((a, b) => (a.caricatoIl || '').localeCompare(b.caricatoIl || ''));
  for (const d of boll) {
    const e = { numero: d.numero ?? null, caricatoIl: d.caricatoIl ?? null, url: d.url };
    try {
      const b = await inCache(d.url + '#d2', async () => { const x = await L.leggiBollettino(pdfjs, await scarica(d.url), nessuno); return { anonime: x.anonime, chiavi: x.chiavi, dataBollettino: x.dataBollettino, nomineLette: x.nomineLette, gruppi: x.gruppi }; });
      if (!b.anonime.length) { e.vuoto = true; esito.bollettini.push(e); continue; }
      const perClasse = {};
      b.anonime.forEach((r, i) => {
        const k = `${r[0]}|${r[1]}|${r[2]}`; (perClasse[k] = perClasse[k] || []).push(r.slice(3));
        const chi = b.chiavi[i];
        if (chi && !nominati.has(chi)) nominati.set(chi, { classe: r[0], grad: r[1], fascia: r[2], contratto: r[7], numero: d.numero ?? null });
      });
      dati.bollettini.push({ numero: d.numero ?? null, data: b.dataBollettino, caricatoIl: d.caricatoIl ?? null, url: d.url, nomine: perClasse });
      // controllo qualità: righe senza posizione, punteggio o scuola
      e.dubbie = b.anonime.filter((r) => r[3] == null || r[4] == null || !/^[A-Z]{2}[A-Z0-9]{8}$/.test(r[5])).length;
      Object.assign(e, { data: b.dataBollettino, nomine: b.nomineLette, gruppi: b.gruppi.length,
        gps: b.gruppi.filter((g) => g.graduatoria === 'GPS').map((g) => [g.classe, g.fascia, g.nomine, g.ultimaPosizione, g.punteggioMinimo]) });
    } catch (err) { e.errore = String(err.message || err); }
    esito.bollettini.push(e);
    if (!e.vuoto) console.log(id, 'bollettino', e.numero, e.caricatoIl, e.errore || `${e.nomine} nomine, ${e.gruppi} gruppi, ${e.dubbie} righe dubbie`);
  }
  // graduatorie GPS 2026-28 (xls, xlsx, pdf o zip che li contiene); escluse ATA, elenchi aggiuntivi e anni passati
  const migliori = {}; // classe|fascia -> { punteggi, righe (chiave, posizione) } dal file più completo
  const leggiFile = async (buf, nomeF) => {
    const b0 = new Uint8Array(buf.slice(0, 4));
    if (b0[0] === 0x50 && b0[1] === 0x4b && !/\.xlsx$/i.test(nomeF || '')) {
      // zip: può essere un xlsx o un archivio di graduatorie
      const z = await JSZip.loadAsync(buf);
      if (z.file('xl/workbook.xml')) return [await L.leggiGraduatoria(JSZip, buf, nessuno, XLSX)];
      const out = [];
      for (const f of Object.values(z.files)) {
        if (f.dir || !/\.(pdf|xlsx?)$/i.test(f.name) || /elenc|metod|aggiuntiv|\bata\b/i.test(f.name)) continue;
        try { out.push(...await leggiFile(await f.async('arraybuffer'), f.name)); } catch { /* file non leggibile */ }
      }
      return out;
    }
    if (b0[0] === 0x25 && b0[1] === 0x50) return [await L.leggiGraduatoriaPdf(pdfjs, buf, nessuno)];
    if ((b0[0] === 0x50 && b0[1] === 0x4b) || (b0[0] === 0xd0 && b0[1] === 0xcf)) return [await L.leggiGraduatoria(JSZip, buf, nessuno, XLSX)];
    return [];
  };
  const gradDocs = idx.documenti.filter((x) => x.tipo === 'graduatoria' && !x.nonPiuVisto && /2026/.test(`${x.titolo} ${x.url} ${x.titoloPagina}`) &&
    !/\bata\b|\bat \d|personale educativo|elenc|metodi|aggiuntiv|esclus|provvisori/i.test(`${x.titolo} ${x.url}`));
  for (const d of gradDocs) {
    const e = { url: d.url };
    try {
      const gs = await inCache(d.url + '#v3', async () => {
        const lette = await leggiFile(await scarica(d.url), d.url.split('?')[0]);
        return lette.map((g) => ({ righeLette: g.righeLette, punteggi: g.punteggi, tutte: g.tutte }));
      });
      e.righe = gs.reduce((t, g) => t + g.righeLette, 0);
      for (const g of gs) for (const [k, v] of Object.entries(g.punteggi)) {
        if (migliori[k] && migliori[k].punteggi.length >= v.length) continue;
        const [cl, f] = k.split('|');
        migliori[k] = { punteggi: v, righe: (g.tutte || []).filter((r) => r[1] === cl && String(r[2]) === f) };
      }
    } catch (err) { e.errore = String(err.message || err); }
    esito.graduatorie.push(e);
    console.log(id, 'graduatoria', e.errore || `${e.righe} righe`, (d.titolo || '').slice(0, 50));
  }
  for (const [k, m] of Object.entries(migliori)) {
    if (m.punteggi.length < 3) continue;
    // punteggi messi al posto della loro posizione (se una riga non è stata letta resta un buco, senza spostare le altre)
    const maxPos = m.punteggi.reduce((t, x) => Math.max(t, x[0] || 0), 0);
    if (!maxPos || maxPos > m.punteggi.length * 1.5 + 5) continue;
    const arr = new Array(maxPos).fill(null);
    for (const [pos, pt] of m.punteggi) if (pos && arr[pos - 1] == null) arr[pos - 1] = pt;
    // controllo: in una graduatoria i punteggi scendono; se non succede, la colonna letta è sbagliata e la si scarta
    const v = arr.filter((x) => x != null); let giu = 0;
    for (let i = 1; i < v.length; i++) if (v[i] <= v[i - 1] + 0.001) giu++;
    if (v.length > 5 && giu / (v.length - 1) < 0.9) { esito.scartate = (esito.scartate || 0) + 1; continue; }
    const gr = dati.graduatorie[k] = { iscritti: maxPos, punteggi: arr };
    // occupati: chi in questa graduatoria ha già avuto una nomina (in qualsiasi classe). Si salvano solo posizione e classe della nomina.
    const [cl, f] = k.split('|');
    const omonimi = {};
    for (const [chi] of m.righe) omonimi[chi] = (omonimi[chi] || 0) + 1;
    for (const [chi, , , pos] of m.righe) {
      const n = nominati.get(chi); if (!n || pos == null) continue;
      const tipo = n.classe === cl && n.fascia === 'F' + f ? 'questa' : /^AD/.test(n.classe) ? 'sostegno' : 'altra';
      (gr.occupati = gr.occupati || []).push([pos, n.classe, tipo, n.numero, omonimi[chi] > 1 ? 1 : 0]);
    }
  }
  esito.classiGraduatoria = Object.keys(dati.graduatorie).length;
  const dataOrd = (b) => b.caricatoIl || (b.data ? b.data.split('/').reverse().join('-') : '');
  dati.bollettini.sort((a, b) => dataOrd(a).localeCompare(dataOrd(b)));
  fs.writeFileSync(path.join(RADICE, 'indice', `${id}.verifica.json`), JSON.stringify(esito, null, 1));
  if (dati.bollettini.length) fs.writeFileSync(path.join(RADICE, 'indice', `${id}.nomine.json`), JSON.stringify(dati));
}
