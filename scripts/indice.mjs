// Costruisce l'indice dei documenti pubblicati dagli Uffici Scolastici (graduatorie GPS e bollettini nomine).
// Salva SOLO link, titoli e date: non scarica né conserva il contenuto dei documenti (che contiene dati personali).
import fs from 'node:fs';
import path from 'node:path';

const RADICE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const fonti = JSON.parse(fs.readFileSync(path.join(RADICE, 'config/fonti.json'), 'utf8'));
const PAROLE = /graduator|gps|bollettin|supplenz|nomin|incarich|tempo determinato|scorriment|rettific/i;
const FILE = /\.(pdf|xlsx?|zip|ods)(\?|#|$)|ocmultibinary\/download|\/documents\/|download/i;
const MAX_PAGINE = Number(process.env.MAX_PAGINE || 90), ATTESA_MS = 700, PROFONDITA = 2;
const UA = 'LaMiaGPS-indice/0.1 (app non ufficiale; contatto: vedi repository)';

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const pulisci = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

async function scarica(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
  const tipo = r.headers.get('content-type') || '';
  return { stato: r.status, tipo, url: r.url, testo: tipo.includes('html') ? await r.text() : '' };
}

function links(html, base) {
  const out = [];
  const re = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    try { out.push({ url: new URL(m[1].replace(/&amp;/g, '&'), base).href, testo: pulisci(m[2]).slice(0, 300) }); } catch { /* link non valido */ }
  }
  return out;
}

function titoloPagina(html) {
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html), t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return pulisci((h1 && h1[1]) || (t && t[1]) || '').slice(0, 300);
}
const dataInTesto = (s) => { const m = /(\d{1,2})[./-](\d{1,2})[./-](20\d{2})/.exec(s); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };

function classifica(testo) {
  const t = testo.toLowerCase();
  if (/bollettin/.test(t) && /nomin|totale|supplen|privacy/.test(t) && !/decreto|dispositivo/.test(t)) return 'bollettino';
  if (/decreto|dispositivo/.test(t) && /bollettin/.test(t)) return 'decreto-bollettino';
  if (/graduatori/.test(t) && /provincial|gps/.test(t) && !/decreto|esclusion/.test(t)) return 'graduatoria';
  if (/rettific/.test(t) && /gps|graduatori/.test(t)) return 'rettifica';
  if (/gps|graduatori/.test(t)) return 'altro-gps';
  return null;
}

async function provincia(id, cfg) {
  const visti = new Set(), coda = cfg.partenze.map((u) => ({ url: u, prof: 0 })), documenti = new Map(), log = [];
  while (coda.length && visti.size < MAX_PAGINE) {
    const { url, prof } = coda.shift();
    if (visti.has(url)) continue;
    visti.add(url);
    let p;
    try { p = await scarica(url); } catch (e) { log.push({ url, errore: String(e.message || e) }); continue; }
    log.push({ url, stato: p.stato, tipo: p.tipo.split(';')[0] });
    if (!p.testo) continue;
    const titolo = titoloPagina(p.testo);
    for (const l of links(p.testo, p.url)) {
      const host = new URL(l.url).hostname;
      let nomeFile = l.url.split('?')[0];
      try { nomeFile = decodeURIComponent(nomeFile); } catch { /* resta com'è */ }
      nomeFile = nomeFile.replace(/^https?:\/\/[^/]+/, '').replace(/[+_\/]/g, ' ');
      const descr = `${l.testo} ${nomeFile}`;
      if (FILE.test(l.url)) {
        if (!PAROLE.test(`${descr} ${titolo}`)) continue;
        const tipo = classifica(descr) || classifica(`${descr} ${titolo}`);
        if (/interprovincial|\bata\b|dsga|assegnazion|utilizzazion/i.test(`${descr} ${p.url}`)) continue;
        const tms = /[?&]t=(\d{12,13})/.exec(l.url);
        const extra = {};
        if (tms) extra.caricatoIl = new Date(Number(tms[1])).toISOString().slice(0, 10);
        const num = /(?:pubblicazione|decreto|rettifiche)[- ]+(?:al[- ]+)?(\d{1,2})\D{0,3}[- ]*bollettin/i.exec(`${p.url} ${titolo} ${descr}`) || /(\d{1,2})\s*\W?\s*bollettin/i.exec(descr) || (/(settimo|sesto|ottavo|nono|decimo)\s+bollettin/i.exec(descr) && { 1: {settimo:7,sesto:6,ottavo:8,nono:9,decimo:10}[/(settimo|sesto|ottavo|nono|decimo)/i.exec(descr)[1].toLowerCase()] });
        if (num) extra.numero = Number(num[1]);
        const gr = /graduatoria provinciale\s+(AA|EE|MM|SS)[ -]+(\d)/i.exec(descr);
        if (gr) { extra.grado = gr[1].toUpperCase(); extra.fascia = Number(gr[2]); }
        if (/\.(7z|zip)(\/|\?|$)/i.test(l.url) && /archivio|bollettini/i.test(descr) && !/graduator/i.test(descr)) extra.archivio = true;
        const conferme = /conferme|sostegno/i.test(`${descr} ${p.url}`);
        if (conferme) { delete extra.numero; extra.sottotipo = 'conferme-sostegno'; }
        else if (extra.archivio) delete extra.numero;
        // siti condivisi tra più province (es. Chieti-Pescara): si tiene solo ciò che nomina la provincia, o che non ne nomina nessuna
        if (cfg.filtro && cfg.altri && !new RegExp(cfg.filtro, 'i').test(`${descr} ${titolo} ${p.url}`) && cfg.altri.some((a) => new RegExp(a, 'i').test(`${descr} ${titolo} ${p.url}`))) continue;
        if (tipo && !documenti.has(l.url)) documenti.set(l.url, { ...extra, tipo, titolo: l.testo || nomeFile.trim().split(/ +/).slice(-6).join(' '), pagina: p.url, titoloPagina: titolo, data: dataInTesto(`${titolo} ${descr}`) });
      } else if (prof < PROFONDITA && cfg.domini.includes(host) && PAROLE.test(`${l.testo} ${l.url}`) && !visti.has(l.url)) {
        coda.push({ url: l.url, prof: prof + 1 });
      }
    }
    await pausa(ATTESA_MS);
  }
  return { documenti: [...documenti].map(([url, d]) => ({ url, ...d })), log };
}

fs.mkdirSync(path.join(RADICE, 'indice'), { recursive: true });
const oggi = new Date().toISOString();
async function aggiorna(id, cfg) {
  const file = path.join(RADICE, 'indice', `${id}.json`);
  const prima = process.env.RESET !== '1' && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { documenti: [] };
  const vecchi = new Map(prima.documenti.map((d) => [d.url, d]));
  const { documenti, log } = await provincia(id, cfg);
  fs.writeFileSync(path.join(RADICE, 'indice', `${id}.log.json`), JSON.stringify({ aggiornato: oggi, pagine: log }, null, 1));
  // sito irraggiungibile o quasi vuoto: si tiene l'indice di prima, senza segnare i documenti come spariti
  if (prima.documenti.length && documenti.length < prima.documenti.filter((d) => !d.nonPiuVisto).length / 2) {
    console.log(`${id}: lettura incompleta (${log.length} pagine, ${documenti.length} documenti): indice lasciato com'era`);
    return;
  }
  const tutti = documenti.map((d) => ({ ...d, trovatoIl: vecchi.get(d.url)?.trovatoIl || oggi }));
  for (const [url, d] of vecchi) if (!tutti.some((x) => x.url === url)) tutti.push({ ...d, nonPiuVisto: true });
  tutti.sort((a, b) => (b.data || b.trovatoIl).localeCompare(a.data || a.trovatoIl));
  fs.writeFileSync(file, JSON.stringify({ provincia: cfg.nome, aggiornato: oggi, documenti: tutti }, null, 1));
  const conta = tutti.reduce((m, d) => ((m[d.tipo] = (m[d.tipo] || 0) + 1), m), {});
  console.log(`${id}: ${log.length} pagine visitate, documenti`, conta);
}

// siti condivisi: ognuna conosce i nomi delle altre province dello stesso sito
const voci = Object.entries(fonti.province).filter(([id]) => !process.env.SOLO || process.env.SOLO.split(',').includes(id));
for (const [, c] of voci) if (c.filtro) c.altri = voci.filter(([, x]) => x.filtro && x.filtro !== c.filtro && x.domini.join() === c.domini.join()).map(([, x]) => x.filtro);
// più province insieme (siti diversi), al massimo 8 alla volta
let i = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (i < voci.length) { const [id, cfg] = voci[i++]; try { await aggiorna(id, cfg); } catch (e) { console.log(`${id}: errore`, e.message); } }
}));

