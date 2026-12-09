import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
const idx = JSON.parse(fs.readFileSync('indice/salerno.json', 'utf8'));
for (const d of idx.documenti.filter((x) => x.tipo === 'bollettino' && x.numero === 6 && !x.sottotipo && /\.pdf/i.test(x.url))) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await (await fetch(d.url)).arrayBuffer()) }).promise;
  for (let n = 1; n <= doc.numPages; n++) {
    const pg = await doc.getPage(n); const h = pg.getViewport({ scale: 1 }).height;
    const it = (await pg.getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({ s: t.str.trim(), x: Math.round(t.transform[4]), y: Math.round(h - t.transform[5]) }));
    for (const sc of it.filter((t) => /^SAEE(16101V|89203P|81101X|8AY01P)$/.test(t.s))) {
      console.log('RIGA', sc.s, it.filter((t) => Math.abs(t.y - sc.y) <= 16 && t.x < 400).sort((a, b) => a.y - b.y || a.x - b.x).map((t) => `[${t.x},${t.y}]${t.s.slice(0, 22)}`).join(' '));
    }
  }
}
