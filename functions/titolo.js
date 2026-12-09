// Il titolo della notifica di una nuova segnalazione.
//
// In un file suo, senza Firebase, per poterlo provare: e' la prima riga che
// chi e' in spiaggia legge sulla schermata di blocco, e decide se si mette a
// correre. Un ritrovamento annunciato come "MINORE SMARRITO" manda tutta la
// costa a cercare un bambino che e' gia' al sicuro.

const TYPE_LABEL = { emergenza: "EMERGENZA", pericolo: "PERICOLO" };

function titoloSegnalazione(data, opts) {
  data = data || {};
  opts = opts || {};
  let title;
  if (data.childCase) {
    title = data.childCase.direction === "trovato" ? "🙋 MINORE RITROVATO" : "🚨 MINORE SMARRITO";
  } else {
    const tipo = TYPE_LABEL[data.type] || "SEGNALAZIONE";
    title = `🚨 ${tipo}` + (data.sub ? ` — ${data.sub}` : "");
  }
  // Sulle ripetizioni segnaliamo che è un promemoria ancora aperto
  if (opts.repeat) title = "🔁 ANCORA APERTA · " + title;
  return title;
}

// Il testo sotto il titolo.
//
// Per un minore NON si usano le note: contengono il nome del bambino (le
// scrive cosi' sia il modulo pubblico sia il protocollo di postazione), e la
// notifica compare sulla schermata di blocco di ogni tablet e telefono della
// costa, sotto gli occhi di chiunque passi. Per cercarlo servono eta' e
// abbigliamento; nome e foto stanno nell'app, dietro l'accesso.
function testoSegnalazione(data) {
  data = data || {};
  const parti = [];
  if (data.childCase) {
    if (data.zone) parti.push("📍 " + data.zone);
    if (data.childCase.age) parti.push("Età: " + data.childCase.age);
    if (data.childCase.clothing) parti.push(String(data.childCase.clothing));
    parti.push("Dettagli e foto nell'app");
  } else {
    if (data.sub) parti.push(data.sub);
    if (data.zone) parti.push("📍 " + data.zone);
    if (data.notes) parti.push(data.notes);
  }
  return parti.join(" · ").slice(0, 240) || "Nuova segnalazione ricevuta";
}

module.exports = { TYPE_LABEL, titoloSegnalazione, testoSegnalazione };
