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

module.exports = { TYPE_LABEL, titoloSegnalazione };
