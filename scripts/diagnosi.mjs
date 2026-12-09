import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
const idx = JSON.parse(fs.readFileSync('indice/salerno.json', 'utf8'));
for (const d of idx.documenti.filter((x) => x.tipo === 'bollettino' && x.numero === 9 && !x.sottotipo && /\.pdf/i.test(x.url))) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await (await fetch(d.url)).arrayBuffer()) }).promise;
  for (let n = 1; n <= doc.numPages; n++) {
    const pg = await doc.getPage(n); const h = pg.getViewport({ scale: 1 }).height;
    const tc = await pg.getTextContent();
    const it = tc.items.map((t) => ({ s: t.str, x: Math.round(t.transform[4]), y: Math.round(h - t.transform[5]), w: Math.round(t.width) }));
    const a = it.find((t) => /^A026/.test(t.s.trim()));
    if (!a) continue;
    console.log('pagina', n, 'items', it.length);
    // tutto tra x 200 e 360 vicino alla riga, compreso testo vuoto; niente nomi (x<560)
    it.filter((t) => Math.abs(t.y - a.y) <= 25 && t.x < 470).sort((p, q) => p.x - q.x || p.y - q.y).forEach((t) => console.log('ITEM', t.x, t.y, t.w, JSON.stringify(t.s)));
    const ops = await pg.getOperatorList(); console.log('ops', ops.fnArray.length);
  }
}
