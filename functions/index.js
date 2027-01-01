const { onValueCreated, onValueWritten } = require("firebase-functions/v2/database");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const STATIONS = require("./stations-data.js");
const { idDispositivoValido } = require("./idDispositivo.js");
const { postazioneDellaSegnalazione } = require("./instradamento.js");
const { RUOLI_OPERATORE, RUOLO_BASE, ruoloOperatore, normalizzaRuolo, puoPromuovereAdmin } = require("./ruoli.js");
const { titoloSegnalazione, testoSegnalazione } = require("./titolo.js");
const { aggiornamentiCopia, copieDaZero } = require("./copiaPostazione.js");
const { SOGLIA_ACCORPAMENTO, raggruppaPerDestinatario, testoRiepilogo } = require("./riepilogo.js");
const { uidDaScartare, chiaviDiUid } = require("./tokenOperatori.js");
const { aggiornamentiPuliziaChat } = require("./puliziaChat.js");
const { defineSecret } = require("firebase-functions/params");
const Sentry = require("@sentry/google-cloud-serverless");

Sentry.init({
  dsn: "https://ef8a222e773db61d93b710620e7bf8b4@o4511943579926528.ingest.de.sentry.io/4511944270217296",
  tracesSampleRate: 0,
});

// Manda l'errore a Sentry E ai log di Cloud Functions, e aspetta l'invio
// prima di proseguire — necessario in ambiente serverless, dove il processo
// può terminare prima che la richiesta di rete verso Sentry sia completata.
async function reportError(error, context) {
  console.error(context, error);
  Sentry.captureException(error, { tags: { context } });
  try {
    await Sentry.flush(2000);
  } catch (e) {}
}

admin.initializeApp();


// Per quanto tempo l'allarme continua a ripetersi (tetto di sicurezza)
const REPEAT_WINDOW_MS = 15 * 60 * 1000; // 15 minuti

// ---- Costruzione del messaggio push (condivisa tra invio iniziale e ripetizioni) ----
function buildMessage(tokens, data, reportId, opts) {
  opts = opts || {};
  const isMinore = !!data.childCase;
  const title = titoloSegnalazione(data, opts);

  const body = testoSegnalazione(data);

  return {
    tokens,
    notification: { title, body },
    data: {
      id: String(reportId || ""),
      type: String(data.type || ""),
      isMinore: isMinore ? "1" : "0",
      repeat: opts.repeat ? "1" : "0",
    },
    android: {
      priority: "high",
      notification: {
        // Livello 2 della scala dei suoni: "guarda lo schermo appena puoi".
        // Un canale solo, perche' i livelli devono essere pochi e riconoscibili
        // a orecchio: con un suono per ogni categoria nessuno li impara, e un
        // livello che non si riconosce vale come non averlo. Il livello 1 - la
        // sirena - non passa di qui: e' un messaggio di soli dati che sveglia
        // AlarmService (vedi sendStationEmergency).
        channelId: "omnia_allerta",
        sound: "default",
        color: isMinore ? "#D81B8C" : "#D62B1F",
        defaultVibrateTimings: false,
        vibrateTimingsMillis: [0, 500, 200, 500, 200, 500],
        // tag diverso ad ogni ripetizione → ogni push fa un nuovo suono invece di sostituire la precedente
        tag: "report_" + reportId + (opts.repeat ? "_r" + Date.now() : ""),
      },
    },
    apns: {
      headers: { "apns-priority": "10" },
      payload: { aps: { sound: "default", badge: 1 } },
    },
    webpush: {
      headers: { Urgency: "high", TTL: "120" },
      notification: {
        icon: "/appsegnalazioni/icon-192-fixed.png",
        badge: "/appsegnalazioni/icon-192-fixed.png",
        requireInteraction: true,
        vibrate: [500, 200, 500, 200, 500],
        // Ogni segnalazione la sua notifica: senza tag la successiva poteva
        // prendere il posto della precedente.
        tag: "report_" + reportId + (opts.repeat ? "_r" + Date.now() : ""),
      },
      fcmOptions: {
        link: "https://omniaturismoroseto.github.io/appsegnalazioni/",
      },
    },
  };
}

// ---- Il promemoria accorpato, quando le segnalazioni aperte sono tante ----
// Stessa forma e stesso canale di una ripetizione normale (deve suonare
// uguale: e' lo stesso livello di urgenza), ma il contenuto lo scrive
// riepilogo.js a partire dalle segnalazioni che riguardano QUESTI
// destinatari. Il tag cambia a ogni ciclo, altrimenti Android sostituisce la
// notifica precedente in silenzio e il promemoria non si sentirebbe.
function buildRiepilogo(tokens, segnalazioni) {
  const { title, body } = testoRiepilogo(segnalazioni);
  return {
    tokens,
    notification: { title, body },
    data: { type: "riepilogo_aperte", quante: String(segnalazioni.length) },
    android: {
      priority: "high",
      notification: {
        channelId: "omnia_allerta",
        sound: "default",
        color: "#D62B1F",
        defaultVibrateTimings: false,
        vibrateTimingsMillis: [0, 500, 200, 500, 200, 500],
        tag: "riepilogo_" + Date.now(),
      },
    },
    apns: {
      headers: { "apns-priority": "10" },
      payload: { aps: { sound: "default", badge: 1 } },
    },
    webpush: {
      headers: { Urgency: "high", TTL: "120" },
      notification: {
        icon: "/appsegnalazioni/icon-192-fixed.png",
        badge: "/appsegnalazioni/icon-192-fixed.png",
        requireInteraction: true,
        vibrate: [500, 200, 500, 200, 500],
      },
      fcmOptions: { link: "https://omniaturismoroseto.github.io/appsegnalazioni/" },
    },
  };
}

// ---- Il ruolo vero di ogni account, per uid ----
//
// operatorTokens dice "questo telefono vuole le push" e di chi e' (uid, che le
// regole obbligano a essere quello di chi scrive), ma non se quell'account
// esiste ancora o che ruolo ha oggi: un account eliminato o declassato
// continuerebbe a ricevere le segnalazioni sul telefono rimasto registrato.
// Il ruolo si legge da Firebase Auth. repeatOpenAlerts gira ogni minuto e
// chiede i destinatari per ogni segnalazione aperta: un minuto di cache evita
// di rileggere l'elenco degli account decine di volte per lo stesso giro.
let _ruoliCache = null;
// Tutti gli account, pagina dopo pagina: listUsers ne restituisce al massimo
// mille per volta, e fermarsi alla prima pagina voleva dire che dal
// milleunesimo in poi un account non esisteva per nessuno (ruoli, elenco del
// pannello, ricerca del primo admin).
async function tuttiGliAccount() {
  const tutti = [];
  let pagina;
  do {
    const lista = await admin.auth().listUsers(1000, pagina);
    tutti.push(...lista.users);
    pagina = lista.pageToken;
  } while (pagina);
  return tutti;
}

async function ruoliPerUid() {
  if (_ruoliCache && Date.now() - _ruoliCache.ts < 60 * 1000) return _ruoliCache.mappa;
  const mappa = new Map();
  (await tuttiGliAccount()).forEach((u) => {
    if (!u.disabled && u.customClaims && u.customClaims.role) mappa.set(u.uid, u.customClaims.role);
  });
  _ruoliCache = { ts: Date.now(), mappa };
  return mappa;
}

// ---- Chi deve sapere di una nuova segnalazione ----
//
// Le postazioni cambiano col caso; il centro operativo no.
//
//  - persona smarrita: **tutte** le postazioni. Chi si e' perso puo' essere
//    ovunque lungo la spiaggia, ed e' l'unico caso in cui deve saperlo tutta la
//    costa invece del solo tratto interessato.
//  - qualsiasi altra segnalazione: la postazione di competenza, che e' quella
//    scritta nella segnalazione stessa.
//  - sempre, in ogni caso: gli operatori con la dashboard aperta, il
//    responsabile e il coordinatore.
//
// Torna una mappa token -> percorso nel database, cosi' un token morto si puo'
// cancellare da dove sta davvero: operatori, postazioni e contatti tengono i
// propri token in tre posti diversi.
async function destinatariSegnalazione(data) {
  const percorsi = new Map();
  const tutteLePostazioni = !!(data && data.childCase);
  const postazione = postazioneDellaSegnalazione(data);

  const [operatoriSnap, devicesSnap, contattiSnap] = await Promise.all([
    admin.database().ref("operatorTokens").once("value"),
    admin.database().ref("stationDevices").once("value"),
    admin.database().ref("config/emergencyContacts").once("value"),
  ]);

  // Account eliminati o disattivati: i loro dispositivi non si avvisano piu'
  // (vedi tokenOperatori.js). Se il controllo non riesce, si avvisa come
  // prima: un avviso in piu' e' meglio di uno in meno.
  let uidEsclusi = new Set();
  try {
    uidEsclusi = await uidDaScartare(operatoriSnap.val(), (ids) => admin.auth().getUsers(ids));
  } catch (e) {
    console.warn("Controllo account dei token non riuscito, si avvisano tutti:", e && e.message);
  }

  Object.entries(operatoriSnap.val() || {}).forEach(([chiave, row]) => {
    if (row && row.uid && uidEsclusi.has(row.uid)) return;
    if (row && row.enabled === true && row.token && !percorsi.has(row.token)) {
      percorsi.set(row.token, "operatorTokens/" + chiave);
    }
  });

  const postazioniAvvisate = [];
  Object.entries(devicesSnap.val() || {}).forEach(([id, d]) => {
    if (!d || !d.enabled || !d.pushToken) return;
    if (!tutteLePostazioni && String(d.station) !== String(postazione)) return;
    postazioniAvvisate.push(String(d.station));
    if (!percorsi.has(d.pushToken)) percorsi.set(d.pushToken, "stationDevices/" + id + "/pushToken");
  });

  const contatti = contattiSnap.val() || {};
  ["admin", "coordinator"].forEach((ruolo) => {
    const t = contatti[ruolo] && contatti[ruolo].pushToken;
    if (t && !percorsi.has(t)) percorsi.set(t, "config/emergencyContacts/" + ruolo + "/pushToken");
  });

  return { percorsi, postazione, tutteLePostazioni, postazioniAvvisate };
}

// ---- Cancella i token risultati morti, ognuno da dove sta ----
async function ripulisciToken(resp, tokens, percorsi) {
  if (!resp.failureCount) return;
  const rimozioni = [];
  resp.responses.forEach((r, i) => {
    if (r.success) return;
    const code = r.error && r.error.code;
    if (
      code === "messaging/registration-token-not-registered" ||
      code === "messaging/invalid-registration-token" ||
      code === "messaging/invalid-argument"
    ) {
      const percorso = percorsi.get(tokens[i]);
      if (percorso) rimozioni.push(admin.database().ref(percorso).remove());
    }
  });
  if (rimozioni.length) {
    await Promise.allSettled(rimozioni);
    console.log("Token push non validi rimossi:", rimozioni.length);
  }
}

// ============================================================
// 0) MIRROR PUBBLICO DELLE SEGNALAZIONI (privacy)
//    /reports contiene dati personali (telefono, nome, note, GPS, foto,
//    anche di minori) ed e' leggibile SOLO da operatori/postazioni
//    autenticati (vedi database.rules.json). La mappa dei visitatori
//    pubblici ha pero' bisogno di sapere DOVE ci sono allarmi aperti:
//    questa funzione mantiene una copia ripulita in /reportsPublic con
//    solo type/zone/status — nessun dato personale. E' l'unica cosa che
//    scrive /reportsPublic (i client non possono, vedi le regole), quindi
//    non e' falsificabile piu' di quanto lo sia creare una segnalazione.
// ============================================================
exports.mirrorReportPublic = onValueWritten(
  { ref: "/reports/{id}", region: "europe-west1" },
  async (event) => {
    const pubRef = admin.database().ref("reportsPublic/" + event.params.id);
    const after = event.data.after.val();
    try {
      if (!after) {
        await pubRef.remove();
        return;
      }
      await pubRef.set({
        type: String(after.type || ""),
        zone: String(after.zone || ""),
        status: String(after.status || "aperta"),
      });
    } catch (e) {
      await reportError(e, "mirrorReportPublic");
    }
  }
);

// ============================================================
// 0bis) COPIA PER POSTAZIONE (vedi copiaPostazione.js)
//    Ogni tablet legge solo reportsPostazione/<suo numero>: le segnalazioni
//    della propria zona, senza telefono, nome di chi segnala e GPS.
// ============================================================
exports.copiaSegnalazionePostazione = onValueWritten(
  { ref: "/reports/{id}", region: "europe-west1" },
  async (event) => {
    try {
      const upd = aggiornamentiCopia(event.params.id, event.data.before.val(), event.data.after.val());
      if (Object.keys(upd).length) await admin.database().ref().update(upd);
    } catch (e) {
      await reportError(e, "copiaSegnalazionePostazione");
    }
  }
);

// Ricostruisce tutte le copie da /reports. La lancia l'admin dal pannello
// subito dopo il primo deploy (prima le copie non esistono e i tablet non
// vedrebbero le segnalazioni gia' aperte), e la rilancia ogni notte
// purgeOldReports, che /reports lo legge comunque.
async function ricostruisciCopie(reports) {
  const tutte = copieDaZero(reports);
  await admin.database().ref("reportsPostazione").set(tutte);
  return Object.values(tutte).reduce((n, p) => n + Object.keys(p).length, 0);
}

// ============================================================
// 1) PUSH IMMEDIATA alla creazione della segnalazione
// ============================================================
exports.sendPushOnNewReport = onValueCreated(
  { ref: "/reports/{id}", region: "europe-west1" },
  async (event) => {
    const data = event.data.val();
    const reportId = event.params.id;
    if (!data) return null;
    if (data.status && data.status !== "aperta") return null;
    // Gli allarmi rapidi dal pulsante EMERGENZA di postazione NON vanno in broadcast
    // a tutti gli operatori: li notifica solo sendStationEmergency, in modo mirato
    // (2 postazioni a nord, 2 a sud, admin/coordinatore). Restano comunque visibili
    // qui su /reports per lo storico e la dashboard.
    if (data.quickAlert === true) {
      console.log("Segnalazione", reportId, "è un quickAlert di postazione: broadcast saltato di proposito");
      return null;
    }

    try {
      const { percorsi, postazione, tutteLePostazioni, postazioniAvvisate } =
        await destinatariSegnalazione(data);
      const tokens = [...percorsi.keys()];
      if (!tokens.length) {
        console.log("Segnalazione", reportId, ": nessun destinatario con push attiva");
        return null;
      }
      const message = buildMessage(tokens, data, reportId, { repeat: false });
      const response = await admin.messaging().sendEachForMulticast(message);
      console.log(
        "Segnalazione", reportId,
        tutteLePostazioni ? "(persona smarrita: a tutte le postazioni)" : "(postazione P." + postazione + ")",
        "inviata a", response.successCount, "destinatari",
        "[postazioni avvisate: " + (postazioniAvvisate.join(",") || "nessuna") + "]",
        "falliti:", response.failureCount
      );
      await ripulisciToken(response, tokens, percorsi);

      // Livello 1: un minore visto l'ultima volta **in acqua** non e' una
      // segnalazione da guardare quando si puo'. Sulle postazioni del tratto -
      // le due a nord e le due a sud, quelle che possono entrare in acqua nei
      // secondi che contano - parte la sirena a tutto schermo, la stessa del
      // pulsante EMERGENZA. Le altre restano al livello 2 e cercano.
      if (data.childCase && data.childCase.inAcqua === true) {
        await sirenaPostazioniVicine(data, reportId);
      }
    } catch (error) {
      await reportError(error, "sendPushOnNewReport");
    }
    return null;
  }
);

// ---- Sirena sulle postazioni del tratto ----
// Stesso meccanismo del pulsante EMERGENZA: messaggio di **soli dati**, perche'
// e' l'unico che fa girare il nostro codice anche ad app chiusa e permette di
// accendere lo schermo e suonare sul canale sveglia (vedi OmniaMessagingService
// e AlarmService nel progetto Android). Un messaggio con "notification" verrebbe
// mostrato dal sistema come una notifica qualsiasi, e la sirena non partirebbe.
async function sirenaPostazioniVicine(data, reportId) {
  const postazione = postazioneDellaSegnalazione(data);
  if (!postazione) return;

  const { north, south } = stationNeighbors(postazione, await postazioniInServizio());
  const bersagli = [...north, ...south].map((s) => String(s.num));
  bersagli.push(String(postazione));

  const devicesSnap = await admin.database().ref("stationDevices").once("value");
  const percorsi = new Map();
  Object.entries(devicesSnap.val() || {}).forEach(([id, d]) => {
    if (d && d.enabled && d.pushToken && bersagli.includes(String(d.station)) && !percorsi.has(d.pushToken)) {
      percorsi.set(d.pushToken, "stationDevices/" + id + "/pushToken");
    }
  });
  const tokens = [...percorsi.keys()];
  if (!tokens.length) {
    console.log("Minore in acqua", reportId, ": nessuna postazione del tratto raggiungibile");
    return;
  }

  const resp = await admin.messaging().sendEachForMulticast({
    tokens,
    data: {
      type: "station_emergency",
      station: String(postazione),
      title: "🚨 MINORE IN ACQUA — P." + postazione,
      body: "Minore visto l'ultima volta in acqua. Entra in acqua e cerca.",
      id: String(reportId || ""),
    },
    android: { priority: "high" },
  });
  console.log(
    "Minore in acqua", reportId, "sirena su P." + bersagli.join(",P."),
    "riusciti:", resp.successCount, "falliti:", resp.failureCount
  );
  await ripulisciToken(resp, tokens, percorsi);
}

// ============================================================
// 2) RIPETIZIONE ogni minuto, finche' qualcuno non la prende in carico
//
//    Ripetere finche' la segnalazione e' *aperta* sarebbe sbagliato: un bagnino
//    puo' averla vista benissimo ed essere gia' per strada, mentre la
//    segnalazione resta aperta venti minuti. Il telefono continuerebbe a
//    suonare in tasca a chi sta gia' intervenendo, e in una settimana avrebbe
//    imparato a ignorarlo - proprio l'apparecchio da cui un giorno arrivera' la
//    sirena.
//
//    Quindi si ripete finche' nessuno ha detto "l'ho vista" (presaInCarico), e
//    comunque non oltre i 15 minuti: una ripetizione infinita e' peggio di
//    nessuna ripetizione.
// ============================================================
exports.repeatOpenAlerts = onSchedule(
  {
    schedule: "* * * * *", // ogni minuto
    region: "europe-west1",
    timeZone: "Europe/Rome",
  },
  async () => {
    const snap = await admin.database().ref("reports").once("value");
    const reports = snap.val() || {};
    const now = Date.now();

    const daRipetere = [];
    for (const [id, r] of Object.entries(reports)) {
      if (!r || r.status !== "aperta") continue;
      if (r.quickAlert === true) continue; // gli allarmi rapidi hanno la loro strada
      if (r.presaInCarico) continue;       // qualcuno se ne sta gia' occupando
      // r.id e' il timestamp di creazione (Date.now() lato app); fallback su r.ts
      const creato = Number(r.id) || (r.ts ? new Date(r.ts).getTime() : 0);
      if (!creato) continue;
      const eta = now - creato;
      if (eta >= 0 && eta <= REPEAT_WINDOW_MS) daRipetere.push([id, r]);
    }

    if (!daRipetere.length) return;

    // Gli stessi destinatari dell'invio iniziale: chi e' stato avvisato
    // dev'essere anche chi viene richiamato, altrimenti la ripetizione
    // insiste con qualcuno che non era stato chiamato in causa. Si calcolano
    // qui una volta sola, perche' servono a entrambe le strade.
    const conDestinatari = [];
    for (const [id, r] of daRipetere) {
      try {
        const { percorsi } = await destinatariSegnalazione(r);
        if (percorsi.size) conDestinatari.push({ id, r, percorsi });
      } catch (e) {
        await reportError(e, "repeatOpenAlerts:destinatari:" + id);
      }
    }
    if (!conDestinatari.length) return;

    // Poche segnalazioni aperte: ognuna tiene la sua ripetizione per esteso,
    // esattamente come prima. E' il caso normale, e li' il dettaglio serve.
    if (conDestinatari.length <= SOGLIA_ACCORPAMENTO) {
      let inviate = 0;
      for (const { id, r, percorsi } of conDestinatari) {
        try {
          const tokens = [...percorsi.keys()];
          const resp = await admin.messaging().sendEachForMulticast(
            buildMessage(tokens, r, id, { repeat: true })
          );
          await ripulisciToken(resp, tokens, percorsi);
          inviate++;
        } catch (e) {
          await reportError(e, "repeatOpenAlerts:" + id);
        }
      }
      console.log("Ripetizione inviata per", inviate, "segnalazioni non ancora prese in carico");
      return;
    }

    // Tante: al posto di una ripetizione per segnalazione va un promemoria
    // solo per destinatario, con le sole segnalazioni che lo riguardano.
    // Il primo allarme di ognuna era gia' partito per intero alla creazione
    // (sendPushOnNewReport): qui non si perde nessuna informazione nuova, si
    // smette di ripetere N volte al minuto una cosa gia' detta.
    const gruppi = raggruppaPerDestinatario(conDestinatari);
    let promemoria = 0;
    for (const g of gruppi) {
      try {
        const resp = await admin.messaging().sendEachForMulticast(
          buildRiepilogo(g.tokens, g.segnalazioni)
        );
        await ripulisciToken(resp, g.tokens, g.percorsi);
        promemoria++;
      } catch (e) {
        await reportError(e, "repeatOpenAlerts:riepilogo");
      }
    }
    console.log(
      "Accorpate", conDestinatari.length, "segnalazioni aperte in", promemoria,
      "promemoria (invece di", conDestinatari.length, "ripetizioni per destinatario)"
    );
  }
);

// ============================================================
// 3) BANDIERE AUTOMATICHE (Cloud Scheduler, puntuale al minuto)
//    Scrive direttamente su /flags, indipendentemente da qualsiasi dispositivo.
//      • 09:00 ora di Roma → tutte VERDI
//      • 19:00 ora di Roma → tutte ROSSE
//    Le postazioni sono quelle in servizio oggi (vedi postazioniInServizio):
//    una postazione aggiunta dall'admin riceve la sua bandiera come le altre.
//    Fuori dal periodo di attivazione (config/stagione) alle 09:00 le
//    bandiere restano ROSSE: il servizio non c'e'.
// ============================================================
function buildFlags(color, stations) {
  const flags = {};
  stations.forEach((s) => { flags[String(s.num)] = color; });
  return flags;
}

exports.bandiereVerdi = onSchedule(
  {
    schedule: "0 9 * * *",        // 09:00
    timeZone: "Europe/Rome",      // gestisce automaticamente ora legale/solare
    region: "europe-west1",
  },
  async () => {
    try {
      const stations = await postazioniInServizio();
      if (!(await stagioneInCorso())) {
        await admin.database().ref("flags").set(buildFlags("rossa", stations));
        console.log("Fuori stagione: bandiere lasciate ROSSE (09:00 Roma)");
        return;
      }
      await admin.database().ref("flags").set(buildFlags("verde", stations));
      console.log("Bandiere impostate a VERDE (09:00 Roma)");
    } catch (e) {
      await reportError(e, "bandiereVerdi");
    }
  }
);

exports.bandiereRosse = onSchedule(
  {
    schedule: "0 19 * * *",       // 19:00
    timeZone: "Europe/Rome",
    region: "europe-west1",
  },
  async () => {
    try {
      await admin.database().ref("flags").set(buildFlags("rossa", await postazioniInServizio()));
      console.log("Bandiere impostate a ROSSO (19:00 Roma)");
    } catch (e) {
      await reportError(e, "bandiereRosse");
    }
  }
);

// Reset "visivo" serale della chat interna: i messaggi NON vengono
// cancellati (restano nello storico completo, vedi il tab chat lato
// dashboard operatore), ma il client nasconde di default quelli precedenti
// a questo momento - cosi' ogni turno riparte con una chat pulita. Subito
// dopo il passaggio a bandiera rossa (fine giornata di servizio).
exports.resetChatSerale = onSchedule(
  {
    schedule: "0 20 * * *",       // 20:00
    timeZone: "Europe/Rome",
    region: "europe-west1",
  },
  async () => {
    try {
      await admin.database().ref("chat/resetAt").set(Date.now());
      console.log("Chat interna: reset visivo serale (20:00 Roma)");
    } catch (e) {
      await reportError(e, "resetChatSerale");
    }
  }
);

// Chat esterna (admin/coordinatore/CP/forze dell'ordine): reset a fine
// giornata (23:59), non alle 20:00 come la chat con le postazioni - orari
// diversi voluti apposta. Per l'admin nessuna delle due si resetta mai
// (vedi chat.js, _visibleMessages: se window.isAdmin ignora del tutto
// questo timestamp).
exports.resetChatEsternaSerale = onSchedule(
  {
    schedule: "59 23 * * *",      // 23:59
    timeZone: "Europe/Rome",
    region: "europe-west1",
  },
  async () => {
    try {
      await admin.database().ref("chatEsterna/resetAt").set(Date.now());
      console.log("Chat esterna: reset visivo serale (23:59 Roma)");
    } catch (e) {
      await reportError(e, "resetChatEsternaSerale");
    }
  }
);

// ============================================================
// 4) DISPOSITIVI DI POSTAZIONE — autenticazione e allarme emergenza mirato
// ============================================================

// L'elenco delle postazioni lo gestisce l'admin dalla dashboard e sta in
// /config/postazioni ({"10": {name, lat, lng}, ...}). stations-data.js
// (copiato qui da ../public ad ogni deploy, vedi "predeploy" in firebase.json)
// resta come riserva: vale finche' il nodo non esiste o se non si riesce a
// leggerlo. Stessa regola del client, vedi postazioniDaNodo in js/core.js.
function postazioniDaNodo(raw) {
  if (!raw || typeof raw !== "object") return [];
  return Object.keys(raw)
    .map((k) => {
      const v = raw[k] || {};
      const num = parseInt(k, 10);
      const lat = Number(v.lat);
      const lng = Number(v.lng);
      if (!(num > 0) || typeof v.name !== "string" || !v.name || !isFinite(lat) || !isFinite(lng)) return null;
      const sospensioni = Object.values(v.sospensioni || {}).filter((p) => p && typeof p.dal === "string" && p.dal);
      return { num, name: v.name, lat, lng, sospensioni };
    })
    .filter(Boolean);
}

// Data di oggi a Roma, nella stessa forma delle date scritte dall'admin.
function oggiRoma() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(new Date());
}

// Una postazione sospesa non esiste per quei giorni: niente bandiera
// automatica e niente sirena ai vicini, perche' li' non c'e' nessuno.
// Il suo numero resta pero' nel database con tutto il suo (vedi il tab
// Postazioni della dashboard admin).
function sospesaIl(postazione, data) {
  return (postazione.sospensioni || []).some((p) => {
    if (data < p.dal) return false;
    if (p.al && data > p.al) return false;
    return true;
  });
}

async function postazioniInServizio() {
  const lista = await leggiPostazioni();
  const oggi = oggiRoma();
  return lista.filter((s) => !sospesaIl(s, oggi));
}

async function leggiPostazioni() {
  try {
    const snap = await admin.database().ref("config/postazioni").once("value");
    const lista = postazioniDaNodo(snap.val());
    if (lista.length) return lista;
  } catch (e) {
    await reportError(e, "leggiPostazioni");
  }
  return STATIONS;
}

// Periodo di attivazione (config/stagione: {inizio, fine} come "AAAA-MM-GG",
// impostato dall'admin). Senza periodo la stagione e' sempre in corso, come
// prima che il periodo esistesse. In caso di errore di lettura si considera
// in corso: meglio una bandiera verde di troppo in ottobre che rosse in agosto.
async function stagioneInCorso() {
  try {
    const s = (await admin.database().ref("config/stagione").once("value")).val();
    if (!s) return true;
    const oggi = oggiRoma();
    if (s.inizio && oggi < s.inizio) return false;
    if (s.fine && oggi > s.fine) return false;
    return true;
  } catch (e) {
    await reportError(e, "stagioneInCorso");
    return true;
  }
}


// Ordina le postazioni da sud a nord per LATITUDINE REALE (non per numero:
// P.31-35 non sono in sequenza geografica col resto), poi prende fino a 2
// vicine per lato. Se un lato ne ha meno di 2 (o zero), semplicemente non
// include quelle mancanti — nessun avvolgimento (wrap-around).
function stationNeighbors(stationNum, stations) {
  const ordered = stations.slice().sort((a, b) => a.lat - b.lat);
  const idx = ordered.findIndex((s) => String(s.num) === String(stationNum));
  if (idx === -1) return { north: [], south: [] };
  const south = ordered.slice(Math.max(0, idx - 2), idx);
  const north = ordered.slice(idx + 1, idx + 3);
  return { north, south };
}

// ---- Rilascia un custom token Firebase Auth per un dispositivo di postazione ----
// Chiamabile pubblicamente (il dispositivo non ha ancora nessuna sessione), ma
// il token viene emesso SOLO se quel deviceId risulta abilitato per una postazione
// nel pannello admin. Il token porta i claim role:"station" e station:<numero>,
// che le regole del Realtime Database usano per limitare i permessi di scrittura
// alla sola postazione di competenza.
exports.getStationToken = onCall({ region: "europe-west1" }, async (request) => {
  try {
    const deviceId = request.data && request.data.deviceId;
    if (!idDispositivoValido(deviceId)) {
      throw new HttpsError("invalid-argument", "deviceId mancante o non valido");
    }
    const snap = await admin.database().ref("stationDevices/" + deviceId).once("value");
    const d = snap.val();
    if (!d || d.enabled !== true || !d.station) {
      throw new HttpsError("permission-denied", "Dispositivo non abilitato per nessuna postazione");
    }
    const station = String(d.station);
    // L'account del tablet si crea qui, dal server. Altrimenti lo creerebbe
    // il primo accesso del tablet con il token (signInWithCustomToken), e
    // quello conta come una registrazione dal browser: con la registrazione
    // libera disattivata in console (Authentication -> Impostazioni) un
    // tablet nuovo resterebbe fuori. Un account creato dall'Admin SDK non e'
    // toccato da quell'impostazione.
    try {
      await admin.auth().getUser(deviceId);
    } catch (e) {
      if (!e || e.code !== "auth/user-not-found") throw e;
      try {
        await admin.auth().createUser({ uid: deviceId });
      } catch (e2) {
        // Due richieste quasi insieme dallo stesso tablet: l'altra l'ha gia' creato.
        if (!e2 || e2.code !== "auth/uid-already-exists") throw e2;
      }
    }
    const token = await admin.auth().createCustomToken(deviceId, { role: "station", station });
    return { token, station };
  } catch (e) {
    // I rifiuti "attesi" (deviceId mancante/non abilitato) non sono bug: li
    // rilanciamo così come sono, senza inondare Sentry di eventi normali.
    if (!(e instanceof HttpsError)) await reportError(e, "getStationToken");
    throw e;
  }
});

// ---- Allarme EMERGENZA da un pannello di postazione ----
// Scattato dalla scrittura su /stationEmergencies/{id} (solo un dispositivo di
// postazione autenticato con il proprio custom token può scriverci, e solo per
// la propria postazione — vedi database.rules.json). Invia una push mirata SOLO
// alle 2 postazioni più vicine a nord, alle 2 più vicine a sud, e ai contatti
// admin/coordinatore — non a tutti gli operatori (quello lo fa già la segnalazione
// "emergenza" normale creata in parallelo dal client su /reports).
exports.sendStationEmergency = onValueCreated(
  { ref: "/stationEmergencies/{id}", region: "europe-west1" },
  async (event) => {
    const data = event.data.val();
    if (!data || !data.station) return null;

    const { north, south } = stationNeighbors(data.station, await postazioniInServizio());
    const targetStations = [...north, ...south].map((s) => String(s.num));

    const devicesSnap = await admin.database().ref("stationDevices").once("value");
    const devices = devicesSnap.val() || {};
    const stationEntries = Object.entries(devices)
      .filter(([, d]) => d && d.enabled && d.pushToken && targetStations.includes(String(d.station)))
      .map(([id, d]) => ({ token: d.pushToken, path: "stationDevices/" + id + "/pushToken" }));

    const contactsSnap = await admin.database().ref("config/emergencyContacts").once("value");
    const contacts = contactsSnap.val() || {};
    const contactEntries = ["admin", "coordinator"]
      .filter((role) => contacts[role] && contacts[role].pushToken)
      .map((role) => ({ token: contacts[role].pushToken, path: "config/emergencyContacts/" + role + "/pushToken" }));

    // Mappa token -> percorso da azzerare se il token risulta morto (dedup: primo percorso trovato)
    const tokenPaths = new Map();
    [...stationEntries, ...contactEntries].forEach((e) => {
      if (!tokenPaths.has(e.token)) tokenPaths.set(e.token, e.path);
    });
    const tokens = [...tokenPaths.keys()];
    if (!tokens.length) {
      console.log("Emergenza P." + data.station + ": nessun destinatario con push attiva trovato");
      return null;
    }

    // Messaggio SOLO DATI (niente campo "notification"): e' l'unico modo per
    // cui Android richiama sempre il nostro codice (onMessageReceived) anche
    // con l'app in background o completamente chiusa - necessario per far
    // suonare l'allarme a schermo intero (vedi OmniaMessagingService.java
    // nel progetto Android). Con un messaggio "notification+data" Android
    // mostrerebbe una notifica di sistema senza mai passare dal nostro
    // codice quando l'app non e' in primo piano.
    const title = "🚨 EMERGENZA — P." + data.station;
    const body = "Allarme immediato dalla postazione P." + data.station + ". Intervieni o coordina i soccorsi.";
    const message = {
      tokens,
      data: {
        type: "station_emergency",
        station: String(data.station),
        title,
        body,
      },
      android: { priority: "high" },
      apns: {
        headers: { "apns-priority": "10", "apns-push-type": "background" },
        payload: { aps: { "content-available": 1 } },
      },
      webpush: {
        headers: { Urgency: "high", TTL: "120" },
        fcmOptions: { link: "https://omniaturismoroseto.github.io/appsegnalazioni/" },
      },
    };

    try {
      const resp = await admin.messaging().sendEachForMulticast(message);
      console.log(
        "Emergenza P." + data.station + " inviata a", resp.successCount,
        "destinatari (" + targetStations.join(",") + " + contatti), falliti:", resp.failureCount
      );
      if (resp.failureCount) {
        const removals = [];
        resp.responses.forEach((r, i) => {
          if (r.success) return;
          const code = r.error && r.error.code;
          if (
            code === "messaging/registration-token-not-registered" ||
            code === "messaging/invalid-registration-token" ||
            code === "messaging/invalid-argument"
          ) {
            const path = tokenPaths.get(tokens[i]);
            if (path) removals.push(admin.database().ref(path).remove());
          }
        });
        if (removals.length) {
          await Promise.allSettled(removals);
          console.log("Token push non validi rimossi:", removals.length);
        }
      }
    } catch (e) {
      await reportError(e, "sendStationEmergency");
    }
    return null;
  }
);

// ============================================================
// 5) PULIZIA FOTO MINORI SCADUTE — server-side, indipendente da qualsiasi
//    dispositivo/operatore connesso (dato sensibile, non può dipendere dal
//    fatto che qualcuno abbia la dashboard aperta in quel momento).
// ============================================================
const CHILD_PHOTO_TTL_MS = 6 * 60 * 60 * 1000; // 6 ore dopo la chiusura del caso

exports.purgeExpiredChildPhotos = onSchedule(
  {
    schedule: "0 * * * *", // ogni ora, al minuto 0
    timeZone: "Europe/Rome",
    region: "europe-west1",
  },
  async () => {
    try {
      const snap = await admin.database().ref("reports").once("value");
      const reports = snap.val() || {};
      const now = Date.now();
      let purged = 0;

      const updates = {};
      for (const [id, r] of Object.entries(reports)) {
        if (!r || !r.childCase || !r.photo || !r.childResolvedAt) continue;
        const closedAt = new Date(r.childResolvedAt).getTime();
        if (!closedAt) continue;
        if (now - closedAt > CHILD_PHOTO_TTL_MS) {
          updates[id + "/photo"] = null;
          purged++;
        }
      }

      if (purged > 0) {
        await admin.database().ref("reports").update(updates);
      }
      console.log("Pulizia foto minori: " + purged + " foto rimosse");
    } catch (e) {
      await reportError(e, "purgeExpiredChildPhotos");
    }
  }
);

// ============================================================
// 5bis) CANCELLAZIONE AUTOMATICA VECCHIE SEGNALAZIONI (GDPR / minimizzazione)
//    /reports contiene dati personali (telefono, nome, GPS, foto). L'informativa
//    privacy promette che sono "conservati per il tempo strettamente necessario":
//    questa funzione, ogni notte, elimina definitivamente:
//      • le segnalazioni RISOLTE piu' vecchie di RESOLVED_TTL_DAYS
//      • QUALSIASI segnalazione (anche ancora "aperta", ormai abbandonata)
//        piu' vecchia di STALE_TTL_DAYS
//    L'eliminazione da /reports fa scattare mirrorReportPublic, che rimuove in
//    automatico anche la copia in /reportsPublic. Le soglie sono modificabili qui.
// ============================================================
const RESOLVED_TTL_DAYS = 7;   // segnalazioni gia' chiuse: eliminate dopo 7 giorni
const STALE_TTL_DAYS = 30;     // qualsiasi segnalazione: eliminata dopo 30 giorni

exports.purgeOldReports = onSchedule(
  {
    schedule: "30 3 * * *",       // 03:30 ogni notte (fuori dall'orario di servizio)
    timeZone: "Europe/Rome",
    region: "europe-west1",
  },
  async () => {
    try {
      const snap = await admin.database().ref("reports").once("value");
      const reports = snap.val() || {};
      const now = Date.now();
      const resolvedMs = RESOLVED_TTL_DAYS * 24 * 60 * 60 * 1000;
      const staleMs = STALE_TTL_DAYS * 24 * 60 * 60 * 1000;

      const updates = {};
      let removed = 0;
      for (const [id, r] of Object.entries(reports)) {
        if (!r) continue;
        // r.id e' il timestamp di creazione (Date.now() lato app); fallback su r.ts
        const created = Number(r.id) || (r.ts ? new Date(r.ts).getTime() : 0);
        if (!created) continue; // senza data affidabile non si cancella
        // r.id lo scrive il client: una data nel futuro (orologio sballato o
        // valore scelto apposta) dava un'eta' negativa, e la segnalazione -
        // con telefono, GPS e foto - non sarebbe stata cancellata mai. Oltre
        // un giorno avanti la data non e' credibile: vale come scaduta.
        const age = created - now > 24 * 60 * 60 * 1000 ? staleMs + 1 : now - created;
        const isResolved = r.status === "risolta";
        if ((isResolved && age > resolvedMs) || age > staleMs) {
          updates[id] = null;
          removed++;
        }
      }

      if (removed > 0) {
        await admin.database().ref("reports").update(updates);
      }
      console.log("Pulizia vecchie segnalazioni: " + removed + " rimosse");
      // Le copie per postazione si allineano da sole a ogni scrittura; una
      // volta al giorno si rifanno da capo, nel caso una scrittura fosse
      // andata persa.
      const rimaste = { ...reports };
      Object.keys(updates).forEach((id) => { delete rimaste[id]; });
      await ricostruisciCopie(rimaste);
    } catch (e) {
      await reportError(e, "purgeOldReports");
    }
    // Allegati della chat (foto e vocali) oltre ALLEGATI_TTL_GIORNI: vedi
    // puliziaChat.js. Separato dal blocco sopra: un errore sulle segnalazioni
    // non deve bloccare questa pulizia, e viceversa.
    try {
      const [msgSnap, mediaSnap] = await Promise.all([
        admin.database().ref("chat/messages").once("value"),
        admin.database().ref("chat/media").once("value"),
      ]);
      const { updates, rimossi } = aggiornamentiPuliziaChat(msgSnap.val(), mediaSnap.val(), Date.now());
      if (rimossi > 0) await admin.database().ref("chat").update(updates);
      console.log("Pulizia allegati chat: " + rimossi + " rimossi");
    } catch (e) {
      await reportError(e, "purgeOldReports/chat");
    }
  }
);

// ============================================================
// 6) PUSH PER LA CHAT INTERNA — canale condiviso solo da postazioni,
//    admin e coordinatore (un operatore semplice non la vede piu').
//    A differenza di sendStationEmergency e' una notifica normale (non
//    "solo dati"): non deve far scattare l'allarme a schermo intero, solo
//    avvisare chi non ha l'app aperta.
// ============================================================
// targetStation: null/undefined = messaggio a tutte le postazioni (come e'
// sempre stato); una stringa col numero = messaggio diretto (campo "to",
// scrivibile solo da admin/coordinatore - vedi database.rules.json), e
// allora fra i dispositivi di postazione si prendono SOLO quelli di quella
// postazione. Admin e coordinatore restano sempre fra i destinatari: sul
// loro pannello seguono tutto il traffico, compresi i messaggi diretti
// mandati dall'altro (vedi _chatMsgVisibleToMe in js/chat.js).
// mittenteChatDeviceId: chi ha scritto il messaggio non deve ricevere la
// propria push. Sui dispositivi di postazione i vocali si riproducono da soli
// e a volume pieno, quindi senza questo filtro chi parla alla radio si sente
// tornare indietro la propria voce.
async function getAllChatTokens(targetStation, mittenteChatDeviceId) {
  const [operatorSnap, deviceSnap, contactSnap, roleByUid] = await Promise.all([
    admin.database().ref("operatorTokens").once("value"),
    admin.database().ref("stationDevices").once("value"),
    admin.database().ref("config/emergencyContacts").once("value"),
    ruoliPerUid(),
  ]);

  // La chat con le postazioni e' riservata a postazioni + admin +
  // coordinatore (vedi anche database.rules.json) - un operatore "semplice"
  // (nessun ruolo speciale) NON la vede piu', ne' CP/forze dell'ordine.
  // operatorTokens non salva il ruolo Firebase vero (solo la stringa fissa
  // "operator", storica - vedi enableOperatorPush), serve incrociare per
  // uid con i claim reali.
  const allowedOperatorRoles = new Set(["admin", "coordinator"]);

  const tokenPaths = new Map(); // token -> percorso da azzerare se risulta morto

  const operators = operatorSnap.val() || {};
  Object.entries(operators).forEach(([id, row]) => {
    if (!row || row.enabled !== true || !row.token || !row.uid) return;
    if (!allowedOperatorRoles.has(roleByUid.get(row.uid))) return;
    if (mittenteChatDeviceId && row.chatDeviceId === mittenteChatDeviceId) return;
    if (!tokenPaths.has(row.token)) {
      tokenPaths.set(row.token, "operatorTokens/" + id); // rimuove l'intero nodo, come cleanupInvalidTokens
    }
  });

  const devices = deviceSnap.val() || {};
  Object.entries(devices).forEach(([id, d]) => {
    if (!d || !d.enabled || !d.pushToken) return;
    if (targetStation && String(d.station || "") !== targetStation) return;
    if (mittenteChatDeviceId && d.chatDeviceId === mittenteChatDeviceId) return;
    if (!tokenPaths.has(d.pushToken)) {
      tokenPaths.set(d.pushToken, "stationDevices/" + id + "/pushToken");
    }
  });

  const contacts = contactSnap.val() || {};
  ["admin", "coordinator"].forEach((role) => {
    const c = contacts[role];
    if (c && c.pushToken && !tokenPaths.has(c.pushToken)) {
      tokenPaths.set(c.pushToken, "config/emergencyContacts/" + role + "/pushToken");
    }
  });

  return tokenPaths;
}

exports.sendChatNotification = onValueCreated(
  { ref: "/chat/messages/{id}", region: "europe-west1" },
  async (event) => {
    const data = event.data.val();
    const isAudio = data && data.type === "audio";
    const isPhoto = data && data.type === "photo";
    // Una foto non ha testo: senza questa riga il messaggio sarebbe scartato e
    // non arriverebbe nessuna notifica a chi non ha la chat aperta.
    if (!data || (!data.text && !isAudio && !isPhoto)) return null;
    const msgId = event.params.id;

    try {
      // Messaggio diretto a una sola postazione (solo admin/coordinatore
      // possono mandarlo): la push va alla sola postazione indirizzata,
      // niente squilli/vocali a sorpresa sulle altre 20.
      const target = data.to && String(data.to) !== "all" ? String(data.to) : null;
      const tokenPaths = await getAllChatTokens(target, data.deviceId || null);
      const tokens = [...tokenPaths.keys()];
      if (!tokens.length) return null;

      // Chi riceve un messaggio diretto e' la postazione indirizzata (o
      // admin/coordinatore che supervisionano): l'etichetta lo dice in
      // chiaro, cosi' vale anche per la riproduzione nativa del vocale
      // (ChatAudioService.java mostra questa stringa cosi' com'e').
      const author =
        String(data.authorLabel || "Chat interna").slice(0, 40) +
        (target ? " → solo P." + target : "");

      // I messaggi vocali (walkie-talkie) vanno "solo dati", MAI come
      // "notification": e' l'unico modo per cui Android riproduce sempre
      // l'audio da solo a volume forte (vedi OmniaMessagingService.java),
      // anche con l'app chiusa. L'audio stesso non entra nel push (troppo
      // grande per il limite FCM di ~4KB): arriva un link a getChatAudio,
      // che lo serve intero cosi' com'e' salvato (vedi sotto).
      const message = isAudio
        ? {
            tokens,
            data: {
              type: "chat_audio",
              msgId: String(msgId),
              authorLabel: author,
              audioUrl:
                "https://europe-west1-app-segnalazioni-omnia-roseto.cloudfunctions.net/getChatAudio?id=" +
                encodeURIComponent(msgId),
            },
            android: { priority: "high" },
            apns: {
              headers: { "apns-priority": "10", "apns-push-type": "background" },
              payload: { aps: { "content-available": 1 } },
            },
            webpush: { headers: { Urgency: "high", TTL: "120" } },
          }
        : {
            tokens,
            notification: {
              title: "💬 " + author,
              // La foto non viaggia nella notifica (troppo pesante per FCM): si
              // avvisa e basta, il messaggio e' nella chat.
              body: isPhoto ? "📷 Ha inviato una foto" : String(data.text || "").slice(0, 150),
            },
            data: { type: "chat_message" },
            android: {
              priority: "high",
              notification: { channelId: "omnia_chat", sound: "default", tag: "omnia_chat" },
            },
            webpush: {
              headers: { Urgency: "normal", TTL: "120" },
              notification: {
                icon: "/appsegnalazioni/icon-192-fixed.png",
                badge: "/appsegnalazioni/icon-192-fixed.png",
                tag: "omnia_chat",
              },
              fcmOptions: { link: "https://omniaturismoroseto.github.io/appsegnalazioni/" },
            },
          };

      const resp = await admin.messaging().sendEachForMulticast(message);
      // Senza questa riga la funzione non lasciava alcuna traccia: davanti a un
      // "non si sente niente" non c'era modo di sapere se il messaggio fosse
      // partito, a quanti destinatari e con quale esito.
      console.log(
        "Chat " + (isAudio ? "vocale" : isPhoto ? "foto" : "testo") + " " + msgId +
        ": inviata a " + resp.successCount + "/" + tokens.length +
        (resp.failureCount ? " (falliti " + resp.failureCount + ")" : "")
      );
      if (resp.failureCount) {
        const removals = [];
        resp.responses.forEach((r, i) => {
          if (r.success) return;
          const code = r.error && r.error.code;
          if (
            code === "messaging/registration-token-not-registered" ||
            code === "messaging/invalid-registration-token" ||
            code === "messaging/invalid-argument"
          ) {
            const path = tokenPaths.get(tokens[i]);
            if (path) removals.push(admin.database().ref(path).remove());
          }
        });
        if (removals.length) await Promise.allSettled(removals);
      }
    } catch (e) {
      await reportError(e, "sendChatNotification");
    }
    return null;
  }
);

// ============================================================
// 7) AUDIO DEI MESSAGGI VOCALI PER LA RIPRODUZIONE NATIVA (walkie-talkie)
//    MediaPlayer su Android sa riprodurre direttamente un URL http/https,
//    ma serve un audio/mp3-o-simile "vero" (con Content-Type), non un
//    JSON: questo endpoint decodifica il base64 salvato nel messaggio e
//    restituisce i byte audio cosi' come sono.
//
//    Endpoint SENZA autenticazione (a differenza di /chat/messages, che
//    resta leggibile solo da utenti autenticati): serve un solo messaggio
//    alla volta, il cui id e' una chiave push Firebase (praticamente
//    impossibile da indovinare), e il contenuto sono note vocali operative
//    tra postazioni - non dati sensibili. Scelta deliberata per permettere
//    a MediaPlayer di riprodurlo nativamente senza dover replicare
//    l'autenticazione Firebase (che vive solo lato JS/WebView) in Java.
// ============================================================
exports.getChatAudio = onRequest({ region: "europe-west1", cors: false }, async (req, res) => {
  try {
    const msgId = String(req.query.id || "");
    if (!msgId || !/^[\w-]+$/.test(msgId)) {
      res.status(400).send("id mancante o non valido");
      return;
    }
    const snap = await admin.database().ref("chat/messages/" + msgId).once("value");
    const data = snap.val();
    // I vocali nuovi tengono l'audio in chat/media/<id> (vedi chat.js,
    // _sendChatEntry); quelli vecchi dentro il messaggio.
    if (data && data.type === "audio" && !data.audioData && data.media === true) {
      data.audioData = (await admin.database().ref("chat/media/" + msgId + "/data").once("value")).val();
    }
    if (!data || data.type !== "audio" || !data.audioData) {
      res.status(404).send("messaggio vocale non trovato");
      return;
    }
    // Il tipo può portarsi dietro dei parametri - il browser registra come
    // "audio/webm;codecs=opus" - quindi non ci si può fermare al primo punto e
    // virgola: va preso tutto fino a ";base64,". Con la versione precedente
    // ogni vocale registrato dal browser rispondeva 500, e chi lo riceveva
    // restava semplicemente in silenzio, senza errori visibili da nessuna parte.
    const m = /^data:(.+?);base64,(.+)$/.exec(data.audioData);
    if (!m) {
      console.error("getChatAudio: data URI non riconosciuto per " + msgId);
      res.status(500).send("formato audio non valido");
      return;
    }
    const buffer = Buffer.from(m[2], "base64");
    res.set("Content-Type", m[1]);
    // Il tipo lo dichiara chi ha scritto il messaggio: il browser non deve
    // provare a indovinarne un altro.
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Cache-Control", "private, max-age=86400");
    res.status(200).send(buffer);
  } catch (e) {
    await reportError(e, "getChatAudio");
    res.status(500).send("errore server");
  }
});

// ============================================================
// 7bis) PUSH PER LA CHAT ESTERNA — solo admin/coordinatore/CP/forze
//    dell'ordine, mai postazioni/operatori normali (vedi anche
//    database.rules.json). operatorTokens non salva il ruolo Firebase vero
//    (solo la stringa fissa "operator", storica), serve incrociare per uid
//    con i claim reali - stesso schema di getAllChatTokens ma al contrario:
//    qui si INCLUDONO solo i 4 ruoli ammessi, invece di escluderne due.
// ============================================================
async function getExternalChatTokens() {
  const [operatorSnap, roleByUid] = await Promise.all([
    admin.database().ref("operatorTokens").once("value"),
    ruoliPerUid(),
  ]);
  const allowedRoles = new Set(["admin", "coordinator", "cp", "forze_ordine"]);

  const tokenPaths = new Map();
  const operators = operatorSnap.val() || {};
  Object.entries(operators).forEach(([id, row]) => {
    if (!row || row.enabled !== true || !row.token || !row.uid) return;
    if (!allowedRoles.has(roleByUid.get(row.uid))) return;
    if (!tokenPaths.has(row.token)) tokenPaths.set(row.token, "operatorTokens/" + id);
  });
  return tokenPaths;
}

exports.sendChatEsternaNotification = onValueCreated(
  { ref: "/chatEsterna/messages/{id}", region: "europe-west1" },
  async (event) => {
    const data = event.data.val();
    if (!data || !data.text) return null;

    try {
      const tokenPaths = await getExternalChatTokens();
      const tokens = [...tokenPaths.keys()];
      if (!tokens.length) return null;

      const author = String(data.authorLabel || "Chat esterna").slice(0, 60);
      const message = {
        tokens,
        notification: { title: "🌐 " + author, body: String(data.text || "").slice(0, 150) },
        data: { type: "chat_esterna_message" },
        android: {
          priority: "high",
          notification: { channelId: "omnia_chat", sound: "default", tag: "omnia_chat_esterna" },
        },
        webpush: {
          headers: { Urgency: "normal", TTL: "120" },
          notification: {
            icon: "/appsegnalazioni/icon-192-fixed.png",
            badge: "/appsegnalazioni/icon-192-fixed.png",
            tag: "omnia_chat_esterna",
          },
          fcmOptions: { link: "https://omniaturismoroseto.github.io/appsegnalazioni/" },
        },
      };

      const resp = await admin.messaging().sendEachForMulticast(message);
      if (resp.failureCount) {
        const removals = [];
        resp.responses.forEach((r, i) => {
          if (r.success) return;
          const code = r.error && r.error.code;
          if (
            code === "messaging/registration-token-not-registered" ||
            code === "messaging/invalid-registration-token" ||
            code === "messaging/invalid-argument"
          ) {
            const path = tokenPaths.get(tokens[i]);
            if (path) removals.push(admin.database().ref(path).remove());
          }
        });
        if (removals.length) await Promise.allSettled(removals);
      }
    } catch (e) {
      await reportError(e, "sendChatEsternaNotification");
    }
    return null;
  }
);

// ============================================================
// 8) RUOLO ADMIN — gestione account operatori
//
//    Fino ad ora "operatore" era un unico livello: chiunque avesse fatto
//    login (email/password) poteva fare tutto quello che un operatore puo'
//    fare, senza distinzioni. Qui si introduce un vero claim Firebase
//    "role: admin" (oltre a "role: station" gia' esistente per i
//    dispositivi di postazione) e le funzioni per gestirlo.
//
//    Bootstrap del primo admin: dato che promoteToAdmin normalmente
//    richiede di essere gia' admin, se non esiste ANCORA nessun admin nel
//    progetto la richiesta e' permessa a qualunque operatore autenticato
//    (si "auto-promuove" il primo che la usa) - funziona una sola volta,
//    dopo che il primo admin esiste il controllo torna rigido.
// ============================================================

async function _hasAnyAdmin() {
  return (await tuttiGliAccount()).some((u) => u.customClaims && u.customClaims.role === "admin");
}

// "Autenticato" non basta piu'. Finche' bastava, un estraneo registrato da
// solo sull'endpoint pubblico di Firebase Auth arrivava fin dentro
// promoteToAdmin: il bootstrap del primo admin chiede solo di essere
// autenticati, e se per qualunque ragione nessun admin esistesse in quel
// momento se lo prendeva lui. Ora serve un ruolo riconosciuto, che si ottiene
// soltanto da un account creato dal pannello (vedi functions/ruoli.js).
function _requireOperatorAuth(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Devi essere autenticato");
  if (request.auth.token.role === "station") {
    throw new HttpsError("permission-denied", "Non disponibile per i dispositivi di postazione");
  }
  if (!ruoloOperatore(request.auth.token.role)) {
    throw new HttpsError(
      "permission-denied",
      "Questo account non ha un ruolo assegnato: chiedi all'amministratore di abilitarlo."
    );
  }
}

function _requireAdmin(request) {
  _requireOperatorAuth(request);
  if (request.auth.token.role !== "admin") {
    throw new HttpsError("permission-denied", "Solo un admin può fare questa operazione");
  }
}

// L'account principale e' l'ultima chiave di casa: non deve poter sparire per
// errore ne' per iniziativa di un secondo admin. Nessuna funzione del pannello
// puo' eliminarlo o togliergli il ruolo admin - il controllo sta qui e non
// nell'interfaccia, perche' queste callable sono raggiungibili anche senza
// passare dal pannello. Per cambiarlo, modificare questa costante.
const OWNER_EMAIL = "omniaturismoroseto@gmail.com";

function _isOwnerEmail(email) {
  return String(email || "").trim().toLowerCase() === OWNER_EMAIL;
}

// Ruoli account oltre al normale "operatore" (nessun ruolo speciale, valore
// null/assente). Le funzioni specifiche per ciascuno restano da definire in
// seguito - per ora l'unica differenza attiva e' che CP e forze dell'ordine
// non vedono mai la chat interna, ne' testo ne' vocali (vedi
// database.rules.json e getAllChatTokens qui sotto).
// L'elenco vive in functions/ruoli.js, che lo condivide con il gate delle
// callable e con il riempimento dei claim mancanti.
const VALID_ROLES = RUOLI_OPERATORE;

exports.promoteToAdmin = onCall({ region: "europe-west1" }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Devi essere autenticato");
  const email = String((request.data && request.data.email) || "").trim();
  if (!email) throw new HttpsError("invalid-argument", "Email mancante");

  // Il bootstrap del primo admin era aperto a qualunque utente autenticato.
  // Con la creazione account attiva sul progetto voleva dire: aperto a
  // chiunque, nei momenti in cui nessun admin esiste. Ora e' riservato
  // all'account principale, che e' una costante di questo file e non un dato
  // che qualcuno possa scrivere.
  //
  // Serve anche come via di rientro: ora che le regole chiedono un ruolo
  // riconosciuto, un progetto in cui nessun account ha un ruolo non avrebbe
  // piu' modo di assegnarne uno. Il proprietario puo' sempre ripartire, e
  // nessun altro.
  const proprietario = _isOwnerEmail(request.auth.token.email);
  const giaAdmin = request.auth.token.role === "admin";
  if (!proprietario && !giaAdmin) _requireOperatorAuth(request);

  try {
    const isBootstrap = !(await _hasAnyAdmin());
    if (!puoPromuovereAdmin({ giaAdmin, proprietario, nessunAdminEsiste: isBootstrap })) {
      throw new HttpsError("permission-denied", "Solo un admin può promuovere altri admin");
    }
    const user = await admin.auth().getUserByEmail(email);
    await admin.auth().setCustomUserClaims(user.uid, { ...(user.customClaims || {}), role: "admin" });
    return { ok: true, bootstrap: isBootstrap };
  } catch (e) {
    if (!(e instanceof HttpsError)) await reportError(e, "promoteToAdmin");
    throw e instanceof HttpsError ? e : new HttpsError("internal", "Errore durante la promozione");
  }
});

exports.demoteAdmin = onCall({ region: "europe-west1" }, async (request) => {
  _requireOperatorAuth(request);
  if (request.auth.token.role !== "admin") {
    throw new HttpsError("permission-denied", "Solo un admin può rimuovere altri admin");
  }
  const email = String((request.data && request.data.email) || "").trim();
  if (!email) throw new HttpsError("invalid-argument", "Email mancante");
  if (email.toLowerCase() === String(request.auth.token.email || "").toLowerCase()) {
    throw new HttpsError("failed-precondition", "Non puoi rimuovere il ruolo admin a te stesso");
  }
  if (_isOwnerEmail(email)) {
    throw new HttpsError("failed-precondition", "L'account principale non può essere declassato");
  }

  try {
    const user = await admin.auth().getUserByEmail(email);
    // Non si cancella il claim: si torna al ruolo base scritto per esteso.
    // Un account senza claim non e' piu' un operatore, e' un account che le
    // regole del database non riconoscono.
    await admin.auth().setCustomUserClaims(user.uid, { ...(user.customClaims || {}), role: RUOLO_BASE });
    return { ok: true };
  } catch (e) {
    if (!(e instanceof HttpsError)) await reportError(e, "demoteAdmin");
    throw e instanceof HttpsError ? e : new HttpsError("internal", "Errore durante la rimozione");
  }
});

// Cambia il ruolo di un account (o lo riporta a "operatore normale" con
// role:null). Sostituisce demoteAdmin per l'uso quotidiano dal pannello -
// demoteAdmin resta comunque disponibile, usata solo internamente se serve.
exports.setAccountRole = onCall({ region: "europe-west1" }, async (request) => {
  _requireAdmin(request);
  const uid = String((request.data && request.data.uid) || "");
  // Il menu del pannello manda stringa vuota per "Operatore": vale il ruolo
  // base, non la cancellazione del claim.
  const role = normalizzaRuolo(request.data && request.data.role);
  if (!uid) throw new HttpsError("invalid-argument", "uid mancante");
  if (!VALID_ROLES.includes(role)) throw new HttpsError("invalid-argument", "Ruolo non valido");
  if (uid === request.auth.uid && role !== "admin") {
    throw new HttpsError("failed-precondition", "Non puoi rimuovere il ruolo admin a te stesso");
  }

  try {
    const user = await admin.auth().getUser(uid);
    if (_isOwnerEmail(user.email) && role !== "admin") {
      throw new HttpsError("failed-precondition", "L'account principale deve restare admin");
    }
    await admin.auth().setCustomUserClaims(uid, { ...(user.customClaims || {}), role });
    _ruoliCache = null;
    return { ok: true };
  } catch (e) {
    if (!(e instanceof HttpsError)) await reportError(e, "setAccountRole");
    throw e instanceof HttpsError ? e : new HttpsError("internal", "Errore nel cambio ruolo");
  }
});

// Fa scattare l'allarme su UN solo dispositivo di postazione, per verificare
// l'ultimo tratto della catena: invio FCM, OmniaMessagingService, allarme a
// schermo intero. Con l'allarme vero non si puo' provare senza coinvolgere
// nessuno - sendStationEmergency raggiunge le 2 postazioni piu' vicine e i
// contatti di emergenza, e mai la postazione da cui parte.
// ---- Riempie il ruolo mancante sugli account che esistono gia' ----
//
// Prima di questa modifica un operatore normale non aveva nessun claim, e le
// regole del database gli aprivano su "auth != null". Ora chiedono un ruolo
// riconosciuto: gli account nati prima resterebbero fuori. Questa callable
// scrive "operator" su tutti quelli che non hanno un ruolo, e si puo'
// rilanciare quante volte si vuole senza cambiare niente a chi ce l'ha gia'.
//
// Va eseguita DOPO il deploy delle funzioni e PRIMA del deploy delle regole
// nuove: in mezzo gli account senza ruolo funzionano ancora come prima.
// L'admin la lancia dal pannello (tab Admin), e l'elenco degli account mostra
// chi e' ancora senza ruolo, cosi' si vede quando non ne resta nessuno.
exports.assegnaRuoloBase = onCall({ region: "europe-west1" }, async (request) => {
  _requireAdmin(request);
  try {
    const list = { users: await tuttiGliAccount() };
    const senzaRuolo = list.users.filter((u) => !ruoloOperatore(u.customClaims && u.customClaims.role));
    for (const u of senzaRuolo) {
      await admin.auth().setCustomUserClaims(u.uid, { ...(u.customClaims || {}), role: RUOLO_BASE });
    }
    console.log("Ruolo base assegnato a " + senzaRuolo.length + " account su " + list.users.length);
    return { ok: true, aggiornati: senzaRuolo.length, totale: list.users.length };
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    await reportError(e, "assegnaRuoloBase");
    throw new HttpsError("internal", "Errore nell'assegnazione del ruolo base");
  }
});

exports.ricostruisciCopiePostazioni = onCall({ region: "europe-west1" }, async (request) => {
  _requireAdmin(request);
  try {
    const reports = (await admin.database().ref("reports").once("value")).val();
    const copiate = await ricostruisciCopie(reports);
    console.log("Copie per postazione ricostruite: " + copiate + " segnalazioni");
    return { ok: true, copiate };
  } catch (e) {
    await reportError(e, "ricostruisciCopiePostazioni");
    throw new HttpsError("internal", "Errore nella ricostruzione delle copie");
  }
});

exports.sendStationTestAlert = onCall({ region: "europe-west1" }, async (request) => {
  _requireAdmin(request);
  const deviceId = String((request.data && request.data.deviceId) || "");
  if (!idDispositivoValido(deviceId)) throw new HttpsError("invalid-argument", "deviceId mancante o non valido");

  try {
    const snap = await admin.database().ref("stationDevices/" + deviceId).once("value");
    const d = snap.val();
    if (!d) throw new HttpsError("not-found", "Dispositivo non trovato");
    if (!d.enabled) throw new HttpsError("failed-precondition", "Dispositivo non ancora attivato");
    if (!d.pushToken) {
      throw new HttpsError("failed-precondition", "Questo dispositivo non ha un token push: non può ricevere allarmi");
    }
    const station = String(d.station || "?");
    // Stessa forma dell'allarme vero (solo dati, type station_emergency): e'
    // quella che OmniaMessagingService riconosce per svegliare AlarmService.
    // Titolo e testo dicono che e' una prova, per chi ha il tablet in mano.
    const messageId = await admin.messaging().send({
      token: d.pushToken,
      data: {
        type: "station_emergency",
        station,
        title: "PROVA ALLARME - P." + station,
        body: "Prova richiesta dal centro operativo. Nessuna emergenza in corso.",
      },
      android: { priority: "high" },
    });
    console.log("Prova allarme inviata a P." + station + " (" + deviceId + "), messageId " + messageId);
    return { ok: true, station, pushKind: d.pushKind || null };
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    // Il codice FCM e' la parte utile: dice se il token e' scaduto, non
    // registrato o rifiutato, invece di un generico "errore interno".
    const code = (e && e.code) ? String(e.code) : "";
    await reportError(e, "sendStationTestAlert");
    throw new HttpsError("internal", code ? ("Invio fallito (" + code + ")") : "Errore nell'invio della prova");
  }
});

exports.listOperatorAccounts = onCall({ region: "europe-west1" }, async (request) => {
  _requireAdmin(request);
  try {
    const list = { users: await tuttiGliAccount() };
    return {
      accounts: list.users.map((u) => ({
        uid: u.uid,
        email: u.email,
        role: (u.customClaims && u.customClaims.role) || null,
        owner: _isOwnerEmail(u.email),
        createdAt: u.metadata.creationTime,
        lastSignIn: u.metadata.lastSignInTime,
        disabled: u.disabled,
      })),
    };
  } catch (e) {
    await reportError(e, "listOperatorAccounts");
    throw new HttpsError("internal", "Errore nel recupero dell'elenco");
  }
});

exports.createOperatorAccount = onCall({ region: "europe-west1" }, async (request) => {
  _requireAdmin(request);
  const email = String((request.data && request.data.email) || "").trim();
  const password = String((request.data && request.data.password) || "");
  const role = normalizzaRuolo(request.data && request.data.role);
  if (!email || !email.includes("@")) throw new HttpsError("invalid-argument", "Email non valida");
  if (password.length < 6) throw new HttpsError("invalid-argument", "Password troppo corta (minimo 6 caratteri)");
  if (!VALID_ROLES.includes(role)) throw new HttpsError("invalid-argument", "Ruolo non valido");

  try {
    const user = await admin.auth().createUser({ email, password });
    // Il claim si scrive sempre, anche per un operatore senza ruolo speciale:
    // e' quello che distingue un account creato qui da uno che si e'
    // registrato da solo.
    await admin.auth().setCustomUserClaims(user.uid, { role });
    return { ok: true, uid: user.uid };
  } catch (e) {
    if (e.code === "auth/email-already-exists") throw new HttpsError("already-exists", "Email già registrata");
    await reportError(e, "createOperatorAccount");
    throw new HttpsError("internal", "Errore nella creazione dell'account");
  }
});

exports.deleteOperatorAccount = onCall({ region: "europe-west1" }, async (request) => {
  _requireOperatorAuth(request);
  if (request.auth.token.role !== "admin") {
    throw new HttpsError("permission-denied", "Solo un admin può eliminare account");
  }
  const uid = String((request.data && request.data.uid) || "");
  if (!uid) throw new HttpsError("invalid-argument", "uid mancante");
  if (uid === request.auth.uid) throw new HttpsError("failed-precondition", "Non puoi eliminare il tuo stesso account");

  try {
    const target = await admin.auth().getUser(uid);
    if (_isOwnerEmail(target.email)) {
      throw new HttpsError("failed-precondition", "L'account principale non può essere eliminato");
    }
    await admin.auth().deleteUser(uid);
    // Anche i dispositivi su cui quell'account aveva attivato le notifiche:
    // senza, continuerebbero a ricevere le segnalazioni (vedi tokenOperatori.js).
    // L'account e' gia' eliminato: se la pulizia fallisce lo si registra e
    // basta, ci pensa comunque il filtro in destinatariSegnalazione.
    try {
      const righe = (await admin.database().ref("operatorTokens").once("value")).val();
      const chiavi = chiaviDiUid(righe, uid);
      await Promise.all(chiavi.map((k) => admin.database().ref("operatorTokens/" + k).remove()));
      if (chiavi.length) console.log("Account", uid, "eliminato con", chiavi.length, "token di notifica");
    } catch (e) {
      await reportError(e, "deleteOperatorAccount: pulizia token");
    }
    _ruoliCache = null;
    return { ok: true };
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    await reportError(e, "deleteOperatorAccount");
    throw new HttpsError("internal", "Errore nell'eliminazione dell'account");
  }
});

/* ===================== TURNI: CHI E' IN POSTAZIONE OGGI =====================

I turni vivono in un altro progetto Firebase (omnia-turni): questo database non
li ha e i tablet non possono leggerli, perché sono autenticati qui e non là.

Invece di dare a un progetto i permessi sull'altro, questa funzione va a
chiederli ogni cinque minuti e ne deposita una copia in `config/turniOggi`, che
e' un nodo di questo database come tutti gli altri: il pannello di postazione lo
legge senza sapere che i turni esistono altrove, e se il ponte cade il pannello
continua a mostrare l'ultimo dato buono invece di rompersi.

La copia contiene solo i nomi di battesimo di chi e' in servizio - nient'altro
dell'anagrafica del personale attraversa il ponte.
*/

const PONTE_TURNI_KEY = defineSecret("PONTE_TURNI_KEY");
const TURNI_ENDPOINT = "https://europe-west1-omnia-turni.cloudfunctions.net/turniInCorso";

exports.sincronizzaTurni = onSchedule(
  {
    schedule: "*/5 * * * *",
    timeZone: "Europe/Rome",
    region: "europe-west1",
    secrets: [PONTE_TURNI_KEY],
  },
  async () => {
    let risposta;
    try {
      const r = await fetch(TURNI_ENDPOINT + "?citta=roseto", {
        headers: { "x-ponte-key": PONTE_TURNI_KEY.value() },
        signal: AbortSignal.timeout(20000),
      });
      if (!r.ok) throw new Error("HTTP " + r.status + " " + (await r.text()).slice(0, 200));
      risposta = await r.json();
    } catch (e) {
      // Un ponte caduto non deve svuotare quello che il pannello sta gia'
      // mostrando: meglio un turno di cinque minuti fa che nessun nome.
      await reportError(e, "sincronizzaTurni");
      return;
    }

    if (!risposta || typeof risposta.data !== "string") {
      await reportError(new Error("risposta inattesa: " + JSON.stringify(risposta).slice(0, 200)), "sincronizzaTurni");
      return;
    }

    // La data finisce anche dentro ogni postazione, ripetuta. Serve perche' un
    // tablet non puo' leggere l'intero nodo - i nomi delle altre postazioni non
    // lo riguardano - quindi legge solo la propria riga, e li' dentro deve
    // trovare tutto quello che gli serve per capire se il dato e' di oggi.
    const postazioni = {};
    Object.entries(risposta.postazioni || {}).forEach(([num, v]) => {
      postazioni[num] = Object.assign({}, v, { data: risposta.data });
    });

    try {
      await admin.database().ref("config/turniOggi").set({
        data: risposta.data,
        fasciaCorrente: risposta.fasciaCorrente || null,
        postazioni,
        aggiornato: Date.now(),
      });
    } catch (e) {
      // Per esempio un numero di postazione con caratteri non ammessi come
      // chiave: senza questo l'errore restava solo nei log di Cloud Functions.
      await reportError(e, "sincronizzaTurni:scrittura");
    }
  }
);
