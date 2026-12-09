// La copia delle segnalazioni che un tablet di postazione puo' leggere.
//
// Prima ogni tablet leggeva /reports per intero: tutte le segnalazioni della
// costa, con telefono, nome e GPS di chi le aveva mandate e le foto dei minori,
// anche quelle di zone a chilometri di distanza. Il pannello pero' ne usa solo
// una parte: le segnalazioni della propria zona, e di quelle tipo, testo,
// orario, stato, foto e presa in carico. Il database non sa filtrare una lettura
// per contenuto, quindi il filtro lo fa il server: tiene in
// reportsPostazione/<numero> una copia ridotta delle sole segnalazioni di quella
// postazione, e le regole lasciano leggere a un tablet solo la propria.
//
// Le scritture del tablet (chiudere, prendere in carico) vanno ancora su
// /reports: le regole di scrittura non chiedono di poter leggere.

const { postazioneDellaSegnalazione } = require("./instradamento.js");

// I campi che il pannello usa davvero. Telefono, nome di chi segnala e GPS
// restano fuori: il tablet non li mostra, e quindi non deve averli.
const CAMPI = ["id", "type", "sub", "zone", "ts", "status", "notes", "photo", "presaInCarico", "quickAlert", "role", "childResolvedAt"];

function copiaRidotta(r) {
  if (!r || typeof r !== "object") return null;
  const c = {};
  CAMPI.forEach((k) => {
    if (r[k] !== undefined && r[k] !== null) c[k] = r[k];
  });
  // Del caso minore serve solo sapere che lo e' (alla chiusura il pannello
  // azzera la foto): eta', abbigliamento e recapiti di chi cerca restano al
  // centro operativo.
  if (r.childCase) c.childCase = { direction: String(r.childCase.direction || "") };
  return c;
}

// Le scritture (percorso -> valore, null per cancellare) che portano le copie
// in linea con il passaggio di una segnalazione da "prima" a "dopo".
function aggiornamentiCopia(id, prima, dopo) {
  const out = {};
  const da = postazioneDellaSegnalazione(prima);
  const a = postazioneDellaSegnalazione(dopo);
  if (da && da !== a) out["reportsPostazione/" + da + "/" + id] = null;
  if (a) out["reportsPostazione/" + a + "/" + id] = copiaRidotta(dopo);
  return out;
}

// Tutte le copie ricostruite da zero a partire da /reports: per riempire il
// nodo la prima volta e per rimettere a posto eventuali differenze.
function copieDaZero(reports) {
  const tutte = {};
  Object.entries(reports || {}).forEach(([id, r]) => {
    const p = postazioneDellaSegnalazione(r);
    if (!p) return;
    if (!tutte[p]) tutte[p] = {};
    tutte[p][id] = copiaRidotta(r);
  });
  return tutte;
}

module.exports = { CAMPI, copiaRidotta, aggiornamentiCopia, copieDaZero };
