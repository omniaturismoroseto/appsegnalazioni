// Cancellazione automatica degli allegati della chat interna.
//
// I messaggi della chat non venivano mai cancellati: il reset delle 20:00 e'
// solo visivo (chat/resetAt), e l'admin continua a vedere tutto lo storico.
// Per il testo va bene, ma foto e vocali sono dati personali pesanti - una
// postazione puo' mandare la foto di un minore ritrovato - e restavano nel
// database per sempre. Qui si tolgono gli allegati piu' vecchi di
// ALLEGATI_TTL_GIORNI: il messaggio resta (chi l'ha mandato e quando), al
// posto dell'allegato compare "Allegato scaduto".
//
// Due posti da pulire:
//   - chat/media/<id>: gli allegati nuovi (vedi js/chat.js, _sendChatEntry);
//   - chat/messages/<id>/audioData|photoData: quelli vecchi, dentro il
//     messaggio stesso.
// Un allegato in chat/media senza messaggio (invio interrotto a meta') si
// toglie dopo un giorno.

const ALLEGATI_TTL_GIORNI = 7;
const GIORNO_MS = 24 * 60 * 60 * 1000;

function eta(ts, now) {
  const t = Number(ts);
  if (!t) return null;
  // Una data oltre un giorno nel futuro non e' credibile (la scrive il
  // client): vale come scaduta, come per le segnalazioni.
  return t - now > GIORNO_MS ? Infinity : now - t;
}

// Restituisce gli aggiornamenti da applicare al nodo "chat" (percorsi
// relativi, valore null = cancella).
function aggiornamentiPuliziaChat(messages, media, now, ttlGiorni = ALLEGATI_TTL_GIORNI) {
  const ttl = ttlGiorni * GIORNO_MS;
  const msgs = messages || {};
  const updates = {};
  let rimossi = 0;

  for (const [id, m] of Object.entries(media || {})) {
    if (!m) continue;
    const a = eta(m.ts, now);
    if (a === null) continue;
    const msg = msgs[id];
    if (!msg) {
      if (a > GIORNO_MS) { updates["media/" + id] = null; rimossi++; }
      continue;
    }
    if (a > ttl) {
      updates["media/" + id] = null;
      updates["messages/" + id + "/media"] = null;
      updates["messages/" + id + "/allegatoScaduto"] = true;
      rimossi++;
    }
  }

  for (const [id, m] of Object.entries(msgs)) {
    if (!m || (!m.audioData && !m.photoData)) continue;
    const a = eta(m.ts, now);
    if (a === null || a <= ttl) continue;
    updates["messages/" + id + "/audioData"] = null;
    updates["messages/" + id + "/photoData"] = null;
    updates["messages/" + id + "/allegatoScaduto"] = true;
    rimossi++;
  }

  return { updates, rimossi };
}

module.exports = { ALLEGATI_TTL_GIORNI, aggiornamentiPuliziaChat };
