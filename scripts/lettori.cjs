/* Lettori di graduatorie (xlsx) e bollettini (pdf) degli Uffici Scolastici.
   Lavorano sul telefono: restituiscono solo le righe dell'utente e numeri aggregati, mai i dati degli altri. */
(function (root) {
  'use strict';

  function norm(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
      .replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function stessaPersona(cognome, nome, persona) {
    return norm(cognome) === norm(persona.cognome) && norm(nome) === norm(persona.nome);
  }
  function numero(v) {
    if (v == null || v === '') return null;
    var n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
    return isNaN(n) ? null : n;
  }

  /* ---------------- GRADUATORIA (.xlsx) ---------------- */
  function soloCifre(v) { var c = String(v || '').replace(/\D/g, ''); return c.length === 6 ? c.slice(0, 4) + (parseInt(c.slice(4), 10) > 30 ? '19' : '20') + c.slice(4) : c; }

  // lettura minima di un xlsx con JSZip: primo foglio, stringhe condivise, celle per riga
  function righeXlsx(JSZip, buffer) {
    return JSZip.loadAsync(buffer).then(function (zip) {
      var ss = zip.file('xl/sharedStrings.xml');
      var wbRels = zip.file('xl/_rels/workbook.xml.rels');
      return Promise.all([ss ? ss.async('string') : '', zip.file('xl/workbook.xml').async('string'), wbRels ? wbRels.async('string') : ''])
        .then(function (r) {
          var stringhe = [];
          r[0].replace(/<si>([\s\S]*?)<\/si>/g, function (m, si) {
            var t = ''; si.replace(/<t[^>]*>([\s\S]*?)<\/t>/g, function (mm, x) { t += x; return mm; });
            stringhe.push(decodifica(t)); return m;
          });
          var primo = /<sheet [^>]*r:id="([^"]+)"/.exec(r[1]);
          var path = 'xl/worksheets/sheet1.xml';
          if (primo && r[2]) {
            var rel = new RegExp('Id="' + primo[1] + '"[^>]*Target="([^"]+)"').exec(r[2]) || new RegExp('Target="([^"]+)"[^>]*Id="' + primo[1] + '"').exec(r[2]);
            if (rel) path = 'xl/' + rel[1].replace(/^\/?xl\//, '');
          }
          return zip.file(path).async('string').then(function (xml) {
            var righe = [];
            xml.replace(/<row[^>]*>([\s\S]*?)<\/row>/g, function (m, riga) {
              var celle = [];
              riga.replace(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, function (mc, attr, dentro) {
                var ref = /r="([A-Z]+)\d+"/.exec(attr), tipo = /t="([^"]+)"/.exec(attr);
                var col = ref ? colonna(ref[1]) : celle.length;
                var v = null;
                if (dentro) {
                  var vv = /<v>([\s\S]*?)<\/v>/.exec(dentro), is = /<t[^>]*>([\s\S]*?)<\/t>/.exec(dentro);
                  if (tipo && tipo[1] === 's' && vv) v = stringhe[+vv[1]];
                  else if (tipo && tipo[1] === 'inlineStr' && is) v = decodifica(is[1]);
                  else if (vv) v = tipo && tipo[1] === 'str' ? decodifica(vv[1]) : numero(vv[1]);
                }
                celle[col] = v; return mc;
              });
              righe.push(celle); return m;
            });
            return righe;
          });
        });
    });
  }
  function colonna(l) { var n = 0; for (var i = 0; i < l.length; i++) n = n * 26 + l.charCodeAt(i) - 64; return n - 1; }
  function decodifica(s) { return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }

  var COL_GRAD = { classe: /CODICE GRADUATORIA|CLASSE DI CONCORSO|INSEGNAMENTO/, fascia: /^FASCIA/, ordine: /ORDINE SCUOLA/, cognome: /^COGNOME/,
    nome: /^NOME/, posizione: /^POSIZIONE/, punteggio: /PUNTEGGIO TOTALE|^PUNTEGGIO$/, riserva: /RISERVA/, provincia: /UFFICIO PROVINCIALE|PROVINCIA/ };

  // file .xls vecchio formato (BIFF): lo legge SheetJS, se disponibile
  function righeXls(XLSX, buffer) {
    return Promise.resolve().then(function () {
      if (!XLSX) throw new Error('lettore .xls non disponibile');
      var wb = XLSX.read(new Uint8Array(buffer), { type: 'array', dense: true, cellDates: false });
      return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: null });
    });
  }

  function leggiGraduatoria(JSZip, buffer, persona, XLSX) {
    var b0 = new Uint8Array(buffer.slice(0, 2));
    var xls = b0[0] === 0xD0 && b0[1] === 0xCF;
    XLSX = XLSX || (typeof root !== 'undefined' && root.XLSX);
    return (xls ? righeXls(XLSX, buffer) : righeXlsx(JSZip, buffer)).then(function (righe) {
      var iH = righe.findIndex(function (r) { return r && r.some(function (c) { return /COGNOME/.test(norm(c)); }) && r.some(function (c) { return /POSIZIONE/.test(norm(c)); }); });
      if (iH < 0) throw new Error('Non trovo l’intestazione della graduatoria (Cognome, Posizione)');
      var H = righe[iH].map(norm), idx = {};
      Object.keys(COL_GRAD).forEach(function (k) { idx[k] = H.findIndex(function (h) { return COL_GRAD[k].test(h); }); });
      var dati = righe.slice(iH + 1).filter(function (r) { return r && r[idx.cognome]; });
      var perClasse = {}, punteggi = {};
      var mie = [], tutte = [];
      dati.forEach(function (r) {
        if (persona && persona.incroci) tutte.push([norm(r[idx.cognome]) + '|' + norm(r[idx.nome]), String(r[idx.classe] || '').trim().slice(0, 4), String(r[idx.fascia] || '').replace(/^F/, ''), numero(r[idx.posizione])]);
        var cl = String(r[idx.classe] || '').trim().slice(0, 4), f = String(r[idx.fascia] || '').replace(/^F/, '');
        var k = cl + '|' + f; perClasse[k] = (perClasse[k] || 0) + 1;
        (punteggi[k] = punteggi[k] || []).push([numero(r[idx.posizione]), numero(r[idx.punteggio])]);
        if (stessaPersona(r[idx.cognome], r[idx.nome], persona)) {
          mie.push({ classe: cl, fascia: f, ordine: idx.ordine >= 0 ? r[idx.ordine] : '', posizione: numero(r[idx.posizione]),
            punteggio: numero(r[idx.punteggio]), riserva: idx.riserva >= 0 ? (r[idx.riserva] || '') : '' });
        }
      });
      return { righeLette: dati.length, iscrittiPerClasse: perClasse, punteggi: punteggi, mie: mie, tutte: persona && persona.incroci ? tutte : undefined };
    });
  }

  /* ---------------- GRADUATORIA in PDF (modello ministeriale GRADUATORIA_PROVINCIALE_xxxx_TABn) ---------------- */
  // Ogni riga: [provincia] classe, [descrizione], fascia, [provincia], cognome, nome, posizione, punteggi parziali..., totale, [riserve], [data]
  var RE_INT = /^\d{1,5}$/, RE_PUNTI = /^\d{1,4}(?:[.,]\d{1,2})?$/, RE_CL = /^[A-Z0-9]{4}$/, RE_DATA_IT = /^\d{2}\/\d{2}\/\d{4}$/;
  function righeGradPdf(items, stato) {
    stato = stato || {};
    // colonne dall'intestazione (vale anche per le pagine seguenti): PUNTEGGIO TOTALE e POSIZIONE
    var hTot = items.filter(function (t) { return /TOTALE/i.test(t.s) && !/[0-9]/.test(t.s); })[0];
    if (hTot) stato.xTot = hTot.x;
    var hInd = items.filter(function (t) { return /^INDICATORE/i.test(t.s); })[0];
    if (hInd) stato.xInd = hInd.x;
    var perY = {};
    items.forEach(function (t) { var k = Math.round(t.y); (perY[k] = perY[k] || []).push(t); });
    var ys = Object.keys(perY).map(Number).sort(function (a, b) { return a - b; });
    // unisce righe a distanza di 1-2 punti (stessa riga con piccoli scarti)
    var righe = [];
    ys.forEach(function (y) { var u = righe[righe.length - 1]; if (u && y - u.y <= 2) { u.t = u.t.concat(perY[y]); } else righe.push({ y: y, t: perY[y].slice() }); });
    var out = [];
    righe.forEach(function (r) {
      var t = r.t.sort(function (a, b) { return a.x - b.x; }).map(function (x) { return x.s; });
      var iCl = -1;
      for (var i = 0; i < Math.min(t.length, 4); i++) if (RE_CL.test(t[i]) && /[A-Z]/.test(t[i])) { iCl = i; break; }
      if (iCl < 0) return;
      var iF = -1;
      for (var j = iCl + 1; j < Math.min(t.length, iCl + 4); j++) if (/^[123]$/.test(t[j])) { iF = j; break; }
      if (iF < 0) return;
      var k = iF + 1, nomi = [];
      while (k < t.length && !RE_INT.test(t[k]) && !RE_PUNTI.test(t[k])) { nomi.push(t[k]); k++; }
      if (nomi.length >= 3 && /^[A-Z]{2}$/.test(nomi[0])) nomi.shift(); // sigla della provincia
      if (nomi.length < 2 || k >= t.length) return;
      var pos = numero(t[k]);
      var dopo = r.t.filter(function (x) { return RE_PUNTI.test(x.s) && !RE_DATA_IT.test(x.s); }).sort(function (a, b) { return a.x - b.x; });
      dopo = dopo.slice(dopo.findIndex(function (x) { return x.s === t[k]; }) + 1);
      var tot = null;
      if (stato.xTot != null) {
        // il totale è il numero più vicino alla colonna "PUNTEGGIO TOTALE" (allineato a destra, quindi un po' più a destra)
        dopo.forEach(function (x) { if (stato.xInd != null && x.x >= stato.xInd - 2) return; if (x.x > stato.xTot - 15 && x.x < stato.xTot + 45 && (!tot || Math.abs(x.x - stato.xTot - 15) < Math.abs(tot.x - stato.xTot - 15))) tot = x; });
      }
      if (!tot) { var prima = dopo.filter(function (x) { return stato.xInd == null || x.x < stato.xInd - 2; }); tot = prima[prima.length - 1]; }
      if (!tot || pos == null) return;
      out.push({ classe: t[iCl], fascia: t[iF], cognome: nomi[0], nome: nomi.slice(1).join(' '), posizione: pos, punteggio: numero(tot.s) });
    });
    return out;
  }
  function leggiGraduatoriaPdf(pdfjs, buffer, persona) {
    return pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise.then(function (doc) {
      var tutte = [], statoPdf = {};
      var n = 1;
      function pagina() {
        if (n > doc.numPages) return Promise.resolve();
        return doc.getPage(n++).then(function (pg) {
          var h = pg.getViewport({ scale: 1 }).height;
          return pg.getTextContent().then(function (tc) {
            tutte = tutte.concat(righeGradPdf(tc.items.filter(function (t) { return t.str && t.str.trim(); }).map(function (t) { return { s: t.str.trim(), x: t.transform[4], y: h - t.transform[5] }; }), statoPdf));
            pg.cleanup();
          });
        }).then(pagina);
      }
      return pagina().then(function () {
        var perClasse = {}, punteggi = {}, mie = [], chiavi = [];
        tutte.forEach(function (r) {
          var kk = r.classe + '|' + r.fascia; perClasse[kk] = (perClasse[kk] || 0) + 1;
          (punteggi[kk] = punteggi[kk] || []).push([r.posizione, r.punteggio]);
          if (persona && persona.incroci) chiavi.push([norm(r.cognome) + '|' + norm(r.nome), r.classe, r.fascia, r.posizione]);
          if (persona && stessaPersona(r.cognome, r.nome, persona)) mie.push({ classe: r.classe, fascia: r.fascia, ordine: '', posizione: r.posizione, punteggio: r.punteggio, riserva: '' });
        });
        Object.keys(punteggi).forEach(function (kk) { punteggi[kk].sort(function (a, b) { return a[0] - b[0]; }); });
        return { righeLette: tutte.length, iscrittiPerClasse: perClasse, punteggi: punteggi, mie: mie, tutte: persona && persona.incroci ? chiavi : undefined };
      });
    });
  }

  /* ---------------- BOLLETTINO (.pdf) ---------------- */
  var COL_BOLL = [['classe', /^Classe di concorso$/], ['graduatoria', /^Tipo graduatoria/], ['fascia', /^Fascia$/], ['gradOrigine', /^Graduatoria di/],
    ['fasciaOrigine', /^Codice fascia/], ['classeOrigine', /^Classe di concorso di/], ['posizione', /^Posizione/], ['punteggio', /^Punteggio/], ['riserva', /^Inclusione/],
    ['scuola', /^Codice scuola/], ['denominazione', /^Denominazione/], ['contratto', /^Tipo contratto/], ['ore', /^Ore/], ['cattedra', /^Tipo cattedra/],
    ['posto', /^Tipo posto/], ['cognome', /^Cognome/], ['nome', /^Nome/], ['nascita', /^Data di nascita/], ['provNascita', /^Provincia/],
    ['nomina', /^Nomina$/], ['preferenza', /^Numero/], ['dataNomina', /^Data di nomina/], ['dataBollettino', /^Data produzione/]];

  function leggiBollettino(pdfjs, buffer, persona) {
    return pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise.then(function (doc) {
      var pagine = [];
      for (var i = 1; i <= doc.numPages; i++) pagine.push(i);
      var tutte = [], stato = {};
      return pagine.reduce(function (p, n) {
        return p.then(function () {
          return doc.getPage(n).then(function (pg) {
            var h = pg.getViewport({ scale: 1 }).height;
            return pg.getTextContent().then(function (tc) {
              var items = tc.items.filter(function (t) { return t.str && t.str.trim(); })
                .map(function (t) { return { s: t.str.trim(), x: t.transform[4], y: h - t.transform[5] }; });
              tutte.push(items);
              pg.cleanup();
            });
          });
        });
      }, Promise.resolve()).then(function () {
        // un bollettino ha celle allineate in alto oppure centrate in verticale
        // si provano entrambe le letture e si tiene quella con i tipi di contratto più "puliti" (meno varianti spezzate)
        var prova = function (centrato) {
          var r = [], st = {}; tutte.forEach(function (items) { r = r.concat(righePagina(items, centrato, st)); });
          var tipi = {}; r.forEach(function (x) { tipi[x.contratto] = 1; });
          return { righe: r, varianti: Object.keys(tipi).length };
        };
        var a = prova(false), b = prova(true);
        var migliore = b.varianti < a.varianti || (b.varianti === a.varianti && b.righe.length > a.righe.length) ? b : a;
        return riassumi(migliore.righe, persona);
      });
    });
  }

  var RE_DATA = /^\d{2}\/\d{2}\/\d{4}$/, RE_NUM = /^\d+(\.\d+)?$/;

  // Lettura senza intestazione: ogni riga si riconosce dal contenuto delle celle (classe, tipo graduatoria, scuola, date),
  // così funziona anche se il bollettino cambia colonne o allineamento da un turno all'altro.
  function ancorePagina(items) {
    var ancore = [];
    var cand = items.filter(function (t) { return /^[A-Z0-9]{4} -( |$)/.test(t.s); });
    var xMin = cand.reduce(function (m, t) { return Math.min(m, t.x); }, 1e9);
    // inizi delle celle "classe di concorso" nella prima colonna (la classe di origine del sostegno sta più a destra)
    var classi = cand.filter(function (t) { return t.x <= xMin + 6; }).sort(function (u, v) { return u.y - v.y; });
    if (!classi.length) return ancore;
    // colonna "Tipo graduatoria": dove compare GPS (o, in mancanza, il primo codice a destra della classe)
    var gps = items.filter(function (t) { return t.s === 'GPS' && t.x > xMin + 20; }).map(function (t) { return t.x; }).sort(function (u, v) { return u - v; });
    var colX = gps.length ? gps[Math.floor(gps.length / 2)] : null;
    if (colX == null) {
      classi.forEach(function (c) {
        var g = items.filter(function (t) { return /^[A-Z]{2,4}$/.test(t.s) && t.x > c.x + 20 && Math.abs(t.y - c.y) <= 9; })
          .sort(function (u, v) { return u.x - v.x || Math.abs(u.y - c.y) - Math.abs(v.y - c.y); })[0];
        if (g) ancore.push({ y: g.y, yClasse: c.y, grad: g, classeX: c.x, classeTesto: c.s, items: [] });
      });
      return ancore.sort(function (u, v) { return u.y - v.y; });
    }
    var grad = items.filter(function (t) { return Math.abs(t.x - colX) <= 12 && /^[A-Z]{2,4}$/.test(t.s); }).sort(function (u, v) { return u.y - v.y; });
    var usate = {};
    grad.forEach(function (g, i) {
      var prev = i ? grad[i - 1].y : -1e9;
      // la classe della riga: l'ultimo inizio di classe sopra (o quasi alla stessa altezza) e dopo la riga precedente
      var c = classi.filter(function (x, j) { return !usate[j] && x.y <= g.y + 3 && x.y > prev + 0.5; }).pop();
      if (!c) c = classi.filter(function (x, j) { return !usate[j]; }).sort(function (u, v) { return Math.abs(u.y - g.y) - Math.abs(v.y - g.y); })[0];
      if (!c) return;
      usate[classi.indexOf(c)] = true;
      ancore.push({ y: g.y, yClasse: c.y, grad: g, classeX: c.x, classeTesto: c.s, items: [] });
    });
    // classi rimaste senza riga (es. sostegno con colonne spostate): si cerca il tipo graduatoria accanto, come prima
    var presi = ancore.map(function (a) { return a.grad; });
    classi.forEach(function (c, j) {
      if (usate[j]) return;
      var g = items.filter(function (t) { return /^[A-Z]{2,4}$/.test(t.s) && t.x > c.x + 20 && Math.abs(t.y - c.y) <= 9 && presi.indexOf(t) < 0; })
        .sort(function (u, v) { return u.x - v.x || Math.abs(u.y - c.y) - Math.abs(v.y - c.y); })[0];
      if (g) { presi.push(g); ancore.push({ y: g.y, yClasse: c.y, grad: g, classeX: c.x, classeTesto: c.s, items: [] }); }
    });
    return ancore.sort(function (u, v) { return u.y - v.y; });
  }

  // a volte il PDF unisce due celle in un solo testo, es. "118 N - Inclusione a pieno titolo" (punteggio + riserva)
  function separaCelle(items) {
    var out = [];
    items.forEach(function (t) {
      var m = /^(\d+(?:[.,]\d+)?)\s+([A-Z] - .*)$/.exec(t.s);
      if (m) { out.push({ s: m[1], x: t.x, y: t.y }); out.push({ s: m[2], x: t.x + 12, y: t.y }); }
      else if ((m = /^(\d+)\s+(\d+(?:[.,]\d+)?)$/.exec(t.s))) { out.push({ s: m[1], x: t.x, y: t.y }); out.push({ s: m[2], x: t.x + 20, y: t.y }); } // posizione + punteggio
      else out.push(t);
    });
    return out;
  }

  function righePagina(items, centrato, stato) {
    items = separaCelle(items);
    var ancore = ancorePagina(items);
    if (!ancore.length) return [];
    stato = stato || {};
    var sopra = items.filter(function (t) { return t.y < ancore[0].y - 4; });
    var hP = sopra.filter(function (t) { return /^Punt/i.test(t.s); })[0];
    var hPos = sopra.filter(function (t) { return /^Pos/i.test(t.s); })[0];
    if (hP) stato.xPunt = hP.x;
    if (hPos) stato.xPos = hPos.x;
    var hOrd = sopra.filter(function (t) { return /^Ordine/i.test(t.s); })[0];
    if (hP) stato.xOrd = hOrd ? hOrd.x : null;
    var inizio = ancore[0].y - (centrato ? 14 : 1.5);
    items.forEach(function (t) {
      if (t.y < inizio) return; // intestazione e titoli sopra la prima riga
      if (t.y < ancore[0].y - 1.5 && /[a-z]/.test(t.s)) return; // testo dell'intestazione (minuscolo) appena sopra la prima riga
      var a = null;
      if (!centrato) { ancore.forEach(function (x) { if (x.y <= t.y + 1.5) a = x; }); }
      else a = ancore.reduce(function (m, x) { return Math.abs(x.y - t.y) < Math.abs(m.y - t.y) ? x : m; });
      if (a) a.items.push(t);
    });
    return ancore.map(function (a) { return rigaDaCelle(a, stato); }).filter(Boolean);
  }

  function rigaDaCelle(a, stato) {
    // celle = oggetti incolonnati (stessa x) uniti dall'alto in basso
    var celle = [];
    a.items.sort(function (u, v) { return u.x - v.x || u.y - v.y; }).forEach(function (t) {
      var c = celle.filter(function (z) { return Math.abs(z.x - t.x) <= 3; })[0];
      if (!c) { c = { x: t.x, v: [] }; celle.push(c); }
      c.v.push(t);
    });
    celle.sort(function (u, v) { return u.x - v.x; });
    celle.forEach(function (c) { c.v.sort(function (u, v) { return u.y - v.y || u.x - v.x; }); c.t = c.v.map(function (t) { return t.s; }).join(' '); });
    var iG = -1; celle.forEach(function (c, i) { if (iG < 0 && c.v.indexOf(a.grad) >= 0) iG = i; });
    if (iG < 0) return null;
    var r = { classe: '', graduatoria: celle[iG].t };
    var iC = celle.filter(function (c, i) { return i < iG && /^[A-Z0-9]{4} -( |$)/.test(c.t); })[0];
    r.classe = a.classeTesto || (iC ? iC.t : '');
    var iR = -1; celle.forEach(function (c, i) { if (iR < 0 && i > iG && /^[A-Z] - /.test(c.t)) iR = i; });
    var iS = -1; celle.forEach(function (c, i) { if (iS < 0 && i > Math.max(iR, iG) && /^[A-Z]{2}[A-Z0-9]{8}$/.test(c.t)) iS = i; });
    if (iS < 0) return null;
    var f = celle[iG + 1]; r.fascia = f && f.t.length <= 3 ? f.t : '';
    var nums = celle.slice(iG + 1, iR < 0 ? iS : iR).filter(function (c) { return RE_NUM.test(c.t); });
    var vicino = function (x, escl) { var m = null; nums.forEach(function (c) { if (c !== escl && (!m || Math.abs(c.x - x) < Math.abs(m.x - x))) m = c; }); return m; };
    var cPos = stato && stato.xPos != null ? vicino(stato.xPos) : nums[0];
    var cPunt = null;
    if (stato && stato.xPunt != null) {
      cPunt = vicino(stato.xPunt, cPos);
      // se la cella è più vicina a "Ordine nomina" che a "Punteggio", il punteggio non è pubblicato
      if (cPunt && stato.xOrd != null && Math.abs(cPunt.x - stato.xOrd) < Math.abs(cPunt.x - stato.xPunt)) cPunt = null;
    } else cPunt = nums.filter(function (c) { return c !== cPos; })[0];
    r.posizione = cPos ? cPos.t : ''; r.punteggio = cPunt ? cPunt.t : '';
    r.scuola = celle[iS].t;
    r.denominazione = celle[iS + 1] ? celle[iS + 1].t : '';
    var k = iS + 2;
    r.contratto = celle[k] ? celle[k].t : ''; k++;
    r.ore = ''; if (celle[k] && RE_NUM.test(celle[k].t)) { r.ore = celle[k].t; k++; }
    r.cattedra = celle[k] ? celle[k].t : ''; k++;
    r.posto = celle[k] ? celle[k].t : ''; k++;
    r.cognome = celle[k] ? celle[k].t : ''; k++;
    r.nome = celle[k] ? celle[k].t : ''; k++;
    var date = celle.slice(k).filter(function (c) { return RE_DATA.test(c.t); });
    var vecchie = date.filter(function (c) { return +c.t.slice(6) < 2015; });
    r.nascita = vecchie[0] ? vecchie[0].t : (date[0] ? date[0].t : '');
    // data del bollettino: l'ultima data recente della riga (non la data di nascita)
    var recenti = date.filter(function (c) { return +c.t.slice(6) >= 2025; });
    r.dataBollettino = recenti.length ? recenti[recenti.length - 1].t : '';
    return r;
  }

  function riassumi(righe, persona) {
    var gruppi = {}, mie = [], date = {}, anonime = [], chiavi = [];
    righe.forEach(function (r) {
      var cl = /^([A-Z0-9]{4})\b/.exec(r.classe || ''); if (!cl) return;
      var k = cl[1] + '|' + (r.graduatoria || '') + '|' + (r.fascia || '');
      var g = gruppi[k] = gruppi[k] || { classe: cl[1], graduatoria: r.graduatoria || '', fascia: r.fascia || '', nomine: 0, ultimaPosizione: null, punteggioMinimo: null };
      var pos = numero(r.posizione), pt = numero(r.punteggio);
      g.nomine++;
      if (pos != null && (g.ultimaPosizione == null || pos > g.ultimaPosizione)) g.ultimaPosizione = pos;
      if (pt != null && (g.punteggioMinimo == null || pt < g.punteggioMinimo)) g.punteggioMinimo = pt;
      if (r.dataBollettino) date[r.dataBollettino] = true;
      // riga senza dati personali (niente nome, cognome, data di nascita)
      anonime.push([cl[1], r.graduatoria || '', r.fascia || '', pos, pt, r.scuola || '', r.denominazione || '', r.contratto || '', numero(r.ore), r.cattedra || '', r.posto || '']);
      // solo per l'elaborazione sul server (incroci tra graduatorie): chiave del nome, mai salvata
      if (persona && persona.incroci) chiavi.push(norm(r.cognome) + '|' + norm(r.nome));
      if (persona && stessaPersona(r.cognome, r.nome, persona) && (!persona.nascita || soloCifre(r.nascita) === soloCifre(persona.nascita))) {
        mie.push({ classe: cl[1], fascia: r.fascia, posizione: pos, scuola: r.scuola, denominazione: r.denominazione, contratto: r.contratto, ore: numero(r.ore), cattedra: r.cattedra });
      }
    });
    return { nomineLette: righe.length, gruppi: Object.keys(gruppi).sort().map(function (k) { return gruppi[k]; }), mie: mie, anonime: anonime, chiavi: persona && persona.incroci ? chiavi : undefined, dataBollettino: Object.keys(date)[0] || null };
  }

  var api = { norm: norm, leggiGraduatoria: leggiGraduatoria, leggiGraduatoriaPdf: leggiGraduatoriaPdf, _righeGradPdf: righeGradPdf, leggiBollettino: leggiBollettino, _righePagina: righePagina, _ancorePagina: ancorePagina };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Lettori = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
