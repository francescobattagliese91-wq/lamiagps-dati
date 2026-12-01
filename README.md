# La mia GPS – dati pubblici

Indice dei documenti pubblicati dagli Uffici Scolastici (graduatorie GPS, bollettini delle nomine), usato dall'app non ufficiale "La mia GPS".

- `config/fonti.json`: pagine da cui partire per ogni provincia.
- `scripts/indice.mjs`: visita le pagine e raccoglie **solo i link** ai documenti (titolo, data, pagina di provenienza). Non scarica né conserva il contenuto dei documenti.
- `indice/<provincia>.json`: l'indice letto dall'app. `indice/<provincia>.log.json`: pagine visitate, per controllo.
- Aggiornamento automatico con GitHub Actions tre volte al giorno.

I documenti restano sui siti ufficiali; l'app li scarica sul telefono e ne ricava solo la posizione di chi la usa.
