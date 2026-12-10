import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
const scegli = { treviso: /AAAA_TAB2__21082026|A026|A022/, parma: /AA - 1/, vicenza: /definitiva/i, bari: /11\.08\.26/, padova: /ADAA prima/, piacenza: /GRADUATORIA/i };
for (const [id, re] of Object.entries(scegli)) {
  const idx = JSON.parse(fs.readFileSync(`indice/${id}.json`, 'utf8'));
  const d = idx.documenti.find((x) => x.tipo === 'graduatoria' && re.test(`${x.titolo} ${x.url}`) && /\.pdf/i.test(x.url));
  if (!d) { console.log('==', id, 'nessuno'); continue; }
  try {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await (await fetch(d.url)).arrayBuffer()) }).promise;
    const pg = await doc.getPage(1); const h = pg.getViewport({ scale: 1 }).height;
    const it = (await pg.getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({ s: t.str.trim(), x: Math.round(t.transform[4]), y: Math.round(h - t.transform[5]) })).sort((a, b) => a.y - b.y || a.x - b.x);
    console.log('==', id, d.titolo.slice(0, 60), 'pagine', doc.numPages, 'items', it.length);
    // intestazione (testo con minuscole) e struttura delle righe: lettere sostituite con X per non stampare nomi
    const maschera = (s) => (/[a-z]/.test(s) ? s : s.replace(/[A-ZÀ-Ü']/g, 'X')).slice(0, 25);
    let ly = null, line = '';
    for (const t of it.slice(0, 140)) { if (t.y !== ly) { if (line) console.log('L', line); line = `y${t.y}:`; ly = t.y; } line += ` [${t.x}]${maschera(t.s)}`; }
    console.log('L', line);
  } catch (e) { console.log('==', id, 'errore', e.message); }
}
