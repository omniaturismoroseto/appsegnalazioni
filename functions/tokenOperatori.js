// I token di notifica degli operatori, e gli account che non ci sono piu'.
//
// Ogni dispositivo su cui un operatore attiva le notifiche scrive una riga in
// operatorTokens, con il suo uid. Quando l'account veniva eliminato dal
// pannello admin, la riga restava: e destinatariSegnalazione avvisa ogni riga
// con enabled:true, senza chiedersi di chi sia. Risultato: un collaboratore
// che lascia l'azienda e viene eliminato continuava a ricevere sul telefono
// ogni nuova segnalazione, con nome, telefono e posizione di chi chiede aiuto.
// La chat no - li' il ruolo si ricontrolla incrociando i claim - ma le
// segnalazioni si'.
//
// Due difese, perche' una sola non basta:
//  - deleteOperatorAccount cancella le righe dell'account che elimina;
//  - destinatariSegnalazione scarta le righe di account eliminati o
//    disattivati, che coprono anche quelle rimaste da prima di questa
//    modifica e gli account tolti dalla console invece che dal pannello.
//
// Il principio, qui come altrove: nel dubbio l'avviso PARTE. Se il controllo
// degli account fallisce si avvisa come prima - meglio una notifica a un
// telefono di troppo che un bagnino che non la riceve.

// Firebase Auth risponde al massimo su 100 account per chiamata.
const BLOCCO = 100;

// uid da non avvisare: account che non esistono piu' o sono disattivati.
// `getUsers` e' admin.auth().getUsers, passato da fuori per poterlo provare.
// Le righe senza uid (le piu' vecchie) non si toccano: non si sa di chi siano,
// quindi si avvisano come sempre.
async function uidDaScartare(righe, getUsers) {
  const uids = [...new Set(
    Object.values(righe || {})
      .map((r) => r && r.uid)
      .filter((u) => typeof u === "string" && u.length > 0)
  )];
  const scarta = new Set();
  for (let i = 0; i < uids.length; i += BLOCCO) {
    const risposta = await getUsers(uids.slice(i, i + BLOCCO).map((uid) => ({ uid })));
    (risposta.notFound || []).forEach((id) => { if (id && id.uid) scarta.add(id.uid); });
    (risposta.users || []).forEach((u) => { if (u.disabled) scarta.add(u.uid); });
  }
  return scarta;
}

// Chiavi delle righe di operatorTokens che appartengono a un account.
function chiaviDiUid(righe, uid) {
  if (!uid) return [];
  return Object.entries(righe || {})
    .filter(([, r]) => r && r.uid === uid)
    .map(([chiave]) => chiave);
}

module.exports = { uidDaScartare, chiaviDiUid, BLOCCO };
