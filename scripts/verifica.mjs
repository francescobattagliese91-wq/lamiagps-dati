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
      const b = await inCache(d.url, async () => { const x = await L.leggiBollettino(pdfjs, await scarica(d.url), nessuno); return { anonime: x.anonime, chiavi: x.chiavi, dataBollettino: x.dataBollettino, nomineLette: x.nomineLette, gruppi: x.gruppi }; });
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
  for (const d of idx.documenti.filter((x) => x.tipo === 'graduatoria' && x.grado && !x.nonPiuVisto)) {
    const e = { grado: d.grado, fascia: d.fascia, url: d.url };
    try {
      const g0 = await inCache(d.url, async () => {
        const buf = await scarica(d.url), b0 = new Uint8Array(buf.slice(0, 4));
        const formato = b0[0] === 0x50 && b0[1] === 0x4b ? 'xlsx' : b0[0] === 0xd0 && b0[1] === 0xcf ? 'xls-biff' : 'altro';
        if (formato === 'altro') return { formato, byte: buf.byteLength };
        const g = await L.leggiGraduatoria(JSZip, buf, nessuno, XLSX);
        return { formato, byte: buf.byteLength, righeLette: g.righeLette, iscrittiPerClasse: g.iscrittiPerClasse, punteggi: g.punteggi, tutte: g.tutte };
      });
      e.byte = g0.byte; e.formato = g0.formato;
      if (e.formato !== 'altro') { const g = g0; e.righe = g.righeLette; e.classi = Object.keys(g.iscrittiPerClasse).length;
        for (const [k, v] of Object.entries(g.punteggi)) dati.graduatorie[k] = { grado: d.grado, iscritti: v.length, punteggi: v.map((x) => x[1]) };
        // occupati: chi in questa graduatoria ha già avuto una nomina (in qualsiasi classe). Si salvano solo posizione e classe della nomina.
        const omonimi = {};
        for (const [chi, cl, f] of g.tutte) { const kk = `${cl}|${f}|${chi}`; omonimi[kk] = (omonimi[kk] || 0) + 1; }
        for (const [chi, cl, f, pos] of g.tutte) {
          const n = nominati.get(chi); if (!n || pos == null) continue;
          const gr = dati.graduatorie[`${cl}|${f}`]; if (!gr) continue;
          const tipo = n.classe === cl && n.fascia === 'F' + f ? 'questa' : /^AD/.test(n.classe) ? 'sostegno' : 'altra';
          (gr.occupati = gr.occupati || []).push([pos, n.classe, tipo, n.numero, omonimi[`${cl}|${f}|${chi}`] > 1 ? 1 : 0]);
        }
      }
    } catch (err) { e.errore = String(err.message || err); }
    esito.graduatorie.push(e);
    console.log(id, 'graduatoria', d.grado, d.fascia, e.errore || `${e.formato} ${e.byte} byte, ${e.righe ?? '?'} righe, ${e.classi ?? '?'} classi`);
  }
  const dataOrd = (b) => b.caricatoIl || (b.data ? b.data.split('/').reverse().join('-') : '');
  dati.bollettini.sort((a, b) => dataOrd(a).localeCompare(dataOrd(b)));
  fs.writeFileSync(path.join(RADICE, 'indice', `${id}.verifica.json`), JSON.stringify(esito, null, 1));
  if (dati.bollettini.length) fs.writeFileSync(path.join(RADICE, 'indice', `${id}.nomine.json`), JSON.stringify(dati));
}
