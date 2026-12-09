// Diagnosi colonne dei bollettini: stampa solo le intestazioni e le celle numeriche/codici (niente nomi).
import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
const idx = JSON.parse(fs.readFileSync('indice/salerno.json', 'utf8'));
const voluti = [6, 8, 9, 10];
for (const d of idx.documenti.filter((x) => x.tipo === 'bollettino' && voluti.includes(x.numero) && !x.sottotipo && !x.archivio && /\.pdf/i.test(x.url))) {
  const buf = await (await fetch(d.url)).arrayBuffer();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  const pg = await doc.getPage(1); const h = pg.getViewport({ scale: 1 }).height;
  const it = (await pg.getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({ s: t.str.trim(), x: Math.round(t.transform[4]), y: Math.round(h - t.transform[5]) }));
  const primo = it.filter((t) => /^[A-Z0-9]{4} -/.test(t.s)).sort((a, b) => a.y - b.y)[0];
  console.log('=== bollettino', d.numero, d.caricatoIl, 'pagine', doc.numPages);
  if (!primo) { console.log('nessuna classe trovata'); continue; }
  const head = it.filter((t) => t.y < primo.y - 2 && t.y > primo.y - 80).sort((a, b) => a.y - b.y || a.x - b.x);
  console.log('INTEST', head.map((t) => `[${t.x},${t.y}]${t.s}`).join(' '));
  const riga = it.filter((t) => Math.abs(t.y - primo.y) <= 14 && (/^[\d.,/]+$/.test(t.s) || /^[A-Z0-9]{2,4}( -.*)?$/.test(t.s) || /^[A-Z]{2}[A-Z0-9]{8}$/.test(t.s))).sort((a, b) => a.x - b.x);
  console.log('RIGA  ', riga.map((t) => `[${t.x},${t.y}]${t.s.slice(0, 12)}`).join(' '));
}
