import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const L = require('./lettori.cjs');
const idx = JSON.parse(fs.readFileSync('indice/salerno.json', 'utf8'));
const NOMI = new Set();
for (const d of idx.documenti.filter((x) => x.tipo === 'bollettino' && x.numero === 12 && !x.sottotipo && /\.pdf/i.test(x.url))) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await (await fetch(d.url)).arrayBuffer()) }).promise;
  for (let n = 1; n <= doc.numPages; n++) {
    const pg = await doc.getPage(n); const h = pg.getViewport({ scale: 1 }).height;
    const it = (await pg.getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({ s: t.str.trim(), x: Math.round(t.transform[4]), y: Math.round(h - t.transform[5]) }));
    const righe = L._righePagina(it, false, {});
    console.log('pagina', n, 'items', it.length, 'righe', righe.length);
    righe.forEach((r) => console.log('RIGA', JSON.stringify({ ...r, cognome: '*', nome: '*', nascita: '*' })));
    // primi testi a sinistra (colonne codice), senza nomi: x < 450
    console.log('SX', it.filter((t) => t.x < 450 && t.y > 50).sort((a, b) => a.y - b.y || a.x - b.x).slice(0, 60).map((t) => `[${t.x},${t.y}]${t.s.slice(0, 30)}`).join(' '));
  }
}
