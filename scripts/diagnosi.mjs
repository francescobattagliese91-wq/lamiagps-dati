import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
const scegli = { treviso: /TAB1__2108/, matera: /SS-1/, piacenza: /AAAA_TAB1/, ravenna: /I fascia/ };
for (const [id, re] of Object.entries(scegli)) {
  const idx = JSON.parse(fs.readFileSync(`indice/${id}.json`, 'utf8'));
  const d = idx.documenti.find((x) => x.tipo === 'graduatoria' && re.test(`${x.titolo} ${x.url}`));
  if (!d) { console.log('==', id, 'nessuno'); continue; }
  try {
    const buf = await (await fetch(d.url)).arrayBuffer();
    if (new Uint8Array(buf)[0] !== 0x25) { console.log('==', id, 'non pdf'); continue; }
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
    const pg = await doc.getPage(1); const h = pg.getViewport({ scale: 1 }).height;
    const it = (await pg.getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({ s: t.str.trim(), x: Math.round(t.transform[4]), y: Math.round(h - t.transform[5]) })).sort((a, b) => a.y - b.y || a.x - b.x);
    console.log('==', id, d.titolo.slice(0, 60));
    const primo = it.find((t) => /^\d+$/.test(t.s) && t.x > 400);
    let ly = null, line = '', righe = 0;
    for (const t of it) {
      if (t.y !== ly) { if (line) console.log('L', line); if (primo && t.y > primo.y + 2 && ++righe > 4) break; line = `y${t.y}:`; ly = t.y; }
      const dato = primo && t.y >= primo.y - 2;
      line += ` [${t.x}]${(dato && !/^[\d.,/]+$/.test(t.s) ? t.s.replace(/[A-Za-zÀ-ü']/g, 'x') : t.s).slice(0, 28)}`;
    }
  } catch (e) { console.log('==', id, 'errore', e.message); }
}
