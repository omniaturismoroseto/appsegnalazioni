// Prova delle regole del database contro l'emulatore Firebase: attacchi che
// devono fallire e flussi dell'app che devono continuare a funzionare.
//
// Non gira con "npm test" (serve Java e l'emulatore). Per lanciarlo:
//   npm i --no-save firebase-tools @firebase/rules-unit-testing firebase
//   npx firebase emulators:exec --only database --project demo-omnia \
//     "node test/emulatore/regole.emulatore.mjs"
// Esce con codice 1 se anche un solo caso non va come previsto. Con le regole
// precedenti all'esame di novembre 2026 fallivano 15 dei primi 36 casi.
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { ref, set, update, remove, get } from "firebase/database";
import { readFileSync } from "node:fs";
const rules = readFileSync(process.argv[2] || new URL("../../database.rules.json", import.meta.url), "utf8");
const env = await initializeTestEnvironment({ projectId: "demo-omnia", database: { rules, host: "127.0.0.1", port: 9000 } });
const anon = env.unauthenticatedContext().database();
const as = (uid, claims) => env.authenticatedContext(uid, claims).database();
const admin = as("adm", { role: "admin" }), coord = as("coo", { role: "coordinator" });
const op = as("op1", { role: "operator" }), cp = as("cp1", { role: "cp" });
const st = as("dev12", { role: "station", station: "12" });
const base = () => ({ id: Date.now(), type: "emergenza", sub: "x", zone: "P.12 – Lido La Vela", ts: new Date().toISOString(), status: "aperta", notes: "n" });
let ok = 0, ko = 0;
async function t(name, p) { try { await p; ok++; console.log("OK  ", name); } catch (e) { ko++; console.log("FAIL", name, e.message.slice(0, 150)); } }
await env.withSecurityRulesDisabled(async (c) => {
  await set(ref(c.database(), "reports/old"), { ...base(), childCase: { direction: "perso", inAcqua: true }, photo: "data:image/jpeg;base64,AA" });
  await set(ref(c.database(), "stationDevices/dev12"), { requestedAt: 1, enabled: true, station: "12" });
  await set(ref(c.database(), "operatorTokens/kadm"), { token: "tadm", enabled: true, role: "operator", uid: "adm" });
  await set(ref(c.database(), "config/emergencyContacts"), { admin: { name: "A", phone: "1", pushToken: "p" }, coordinator: { name: "C", phone: "2" } });
});
// reports
await t("pubblico crea segnalazione normale", assertSucceeds(set(ref(anon, "reports/a1"), { ...base(), phone: "333", role: "public", photo: "data:image/jpeg;base64,AA", gps: { lat: 1, lng: 2, acc: 5 } })));
await t("pubblico crea minore smarrito (non in acqua)", assertSucceeds(set(ref(anon, "reports/a2"), { ...base(), childCase: { direction: "perso", age: "5", matchedKey: null } })));
await t("pubblico NON fa scattare la sirena (inAcqua)", assertFails(set(ref(anon, "reports/a3"), { ...base(), childCase: { direction: "perso", inAcqua: true } })));
await t("pubblico NON crea quickAlert", assertFails(set(ref(anon, "reports/a4"), { ...base(), quickAlert: true })));
await t("pubblico NON crea con presaInCarico", assertFails(set(ref(anon, "reports/a5"), { ...base(), presaInCarico: { da: "x", ts: "y" } })));
await t("foto javascript: rifiutata", assertFails(set(ref(anon, "reports/a6"), { ...base(), photo: "javascript:alert(1)" })));
await t("foto URL esterno rifiutata", assertFails(set(ref(anon, "reports/a7"), { ...base(), photo: "https://evil/x.png" })));
await t("campo estraneo rifiutato", assertFails(set(ref(anon, "reports/a8"), { ...base(), spazzatura: "x" })));
await t("postazione crea minore in acqua", assertSucceeds(set(ref(st, "reports/s1"), { ...base(), role: "station", childCase: { direction: "perso", inAcqua: true, matchedKey: null } })));
await t("postazione crea quickAlert", assertSucceeds(set(ref(st, "reports/s2"), { ...base(), quickAlert: true, role: "station" })));
await t("operatore chiude minore in acqua (foto azzerata)", assertSucceeds(update(ref(op, "reports/old"), { status: "risolta", photo: null, childResolvedAt: new Date().toISOString() })));
await t("postazione prende in carico", assertSucceeds(set(ref(st, "reports/a1/presaInCarico"), { da: "P.12", ts: "t" })));
await t("postazione chiude la sua", assertSucceeds(update(ref(st, "reports/a1"), { status: "risolta" })));
await t("operatore elimina", assertSucceeds(remove(ref(op, "reports/a2"))));
// operatorTokens
await t("operatore registra il proprio token", assertSucceeds(set(ref(op, "operatorTokens/k1"), { token: "t1", enabled: true, role: "operator", uid: "op1", chatDeviceId: "c", lastSeen: 1 })));
await t("operatore disattiva il proprio token", assertSucceeds(update(ref(op, "operatorTokens/k1"), { enabled: false, lastDisabled: 2 })));
await t("operatore NON scrive uid altrui", assertFails(set(ref(cp, "operatorTokens/k2"), { token: "t2", enabled: true, role: "operator", uid: "adm" })));
await t("operatore NON riprende riga altrui spacciandosi", assertFails(update(ref(cp, "operatorTokens/kadm"), { enabled: false })));
await t("stesso dispositivo, nuovo utente sovrascrive con il proprio uid", assertSucceeds(set(ref(cp, "operatorTokens/k1"), { token: "t1", enabled: true, role: "operator", uid: "cp1" })));
await t("cp NON cancella riga altrui", assertFails(remove(ref(cp, "operatorTokens/kadm"))));
await t("admin cancella riga altrui", assertSucceeds(remove(ref(admin, "operatorTokens/k1"))));
// stationDevices
await t("chiunque richiede attivazione", assertSucceeds(set(ref(anon, "stationDevices/new1"), { requestedAt: 1, enabled: false, userAgent: "x" })));
await t("operatore NON attiva un dispositivo", assertFails(update(ref(op, "stationDevices/new1"), { enabled: true, station: "12" })));
await t("cp NON attiva un dispositivo", assertFails(update(ref(cp, "stationDevices/new1"), { enabled: true, station: "12" })));
await t("coordinatore attiva", assertSucceeds(update(ref(coord, "stationDevices/new1"), { enabled: true, station: "12" })));
await t("postazione aggiorna battito e token", assertSucceeds(update(ref(st, "stationDevices/dev12"), { lastSeen: 5, pushToken: "pt", pushKind: "native", batteria: 80, versioneWeb: "x" })));
await t("operatore NON legge l'elenco dispositivi", assertFails(get(ref(op, "stationDevices"))));
await t("cp NON legge l'elenco dispositivi", assertFails(get(ref(cp, "stationDevices"))));
await t("coordinatore legge l'elenco dispositivi", assertSucceeds(get(ref(coord, "stationDevices"))));
await t("admin legge l'elenco dispositivi", assertSucceeds(get(ref(admin, "stationDevices"))));
await t("postazione legge la propria scheda", assertSucceeds(get(ref(st, "stationDevices/dev12"))));
await t("admin disattiva", assertSucceeds(update(ref(admin, "stationDevices/new1"), { enabled: false })));
// emergencyContacts
await t("operatore NON legge il nodo contatti (pushToken)", assertFails(get(ref(op, "config/emergencyContacts"))));
await t("operatore legge telefono coordinatore", assertSucceeds(get(ref(op, "config/emergencyContacts/coordinator/phone"))));
await t("postazione legge telefono admin", assertSucceeds(get(ref(st, "config/emergencyContacts/admin/phone"))));
await t("operatore NON cambia telefono admin", assertFails(update(ref(op, "config/emergencyContacts/admin"), { phone: "999" })));
await t("cp NON registra pushToken admin", assertFails(update(ref(cp, "config/emergencyContacts/admin"), { pushToken: "rubato" })));
await t("coordinatore NON tocca riga admin", assertFails(update(ref(coord, "config/emergencyContacts/admin"), { pushToken: "x" })));
await t("coordinatore registra la propria push", assertSucceeds(update(ref(coord, "config/emergencyContacts/coordinator"), { pushToken: "x", name: "C", phone: "3" })));
await t("admin aggiorna riga admin", assertSucceeds(update(ref(admin, "config/emergencyContacts/admin"), { pushToken: "y" })));
await t("admin legge tutto", assertSucceeds(get(ref(admin, "config/emergencyContacts"))));
// copia per postazione
await env.withSecurityRulesDisabled(async (c) => {
  await set(ref(c.database(), "reportsPostazione/12/x"), { zone: "P.12 – Lido La Vela", status: "aperta" });
  await set(ref(c.database(), "reportsPostazione/13/y"), { zone: "P.13 – Bagni Marini", status: "aperta" });
});
await t("postazione NON legge l'elenco completo", assertFails(get(ref(st, "reports"))));
await t("postazione legge la propria copia", assertSucceeds(get(ref(st, "reportsPostazione/12"))));
await t("postazione NON legge la copia di un'altra", assertFails(get(ref(st, "reportsPostazione/13"))));
await t("operatore legge l'elenco completo", assertSucceeds(get(ref(op, "reports"))));
await t("nessuno scrive le copie dal client", assertFails(set(ref(admin, "reportsPostazione/12/z"), { zone: "x" })));

// chat interna
const msg = (o) => ({ ts: Date.now(), deviceId: "d", text: "ciao", ...o });
await t("postazione scrive in chat col proprio numero", assertSucceeds(set(ref(st, "chat/messages/m1"), msg({ authorLabel: "P.12", role: "station", station: "12" }))));
await t("postazione NON si firma come un'altra", assertFails(set(ref(st, "chat/messages/m2"), msg({ authorLabel: "P.13", role: "station", station: "13" }))));
await t("postazione NON si firma come centro operativo", assertFails(set(ref(st, "chat/messages/m3"), msg({ authorLabel: "Centrale", role: "operator" }))));
await t("admin scrive in chat", assertSucceeds(set(ref(admin, "chat/messages/m4"), msg({ authorLabel: "Mario", role: "operator", to: "12" }))));
await t("admin NON si spaccia per postazione", assertFails(set(ref(admin, "chat/messages/m5"), msg({ authorLabel: "P.12", role: "station", station: "12" }))));
await t("postazione manda un vocale", assertSucceeds(set(ref(st, "chat/messages/m6"), { authorLabel: "P.12", role: "station", station: "12", deviceId: "d", ts: 1, type: "audio", audioData: "data:audio/webm;base64,AA", audioDuration: 3 })));
await t("campo estraneo in chat rifiutato", assertFails(set(ref(st, "chat/messages/m7"), msg({ authorLabel: "P.12", role: "station", x: 1 }))));
// allegati della chat in un nodo a parte
await t("postazione carica l'allegato", assertSucceeds(set(ref(st, "chat/media/m8"), { data: "data:audio/webm;base64,AA", ts: 1 })));
await t("...e poi il messaggio che lo indica", assertSucceeds(set(ref(st, "chat/messages/m8"), { authorLabel: "P.12", role: "station", station: "12", deviceId: "d", ts: 1, type: "audio", media: true, audioDuration: 3 })));
await t("messaggio 'media' senza allegato rifiutato", assertFails(set(ref(st, "chat/messages/m9"), { authorLabel: "P.12", role: "station", station: "12", deviceId: "d", ts: 1, type: "audio", media: true, audioDuration: 3 })));
await t("foto che punta a un allegato audio rifiutata", assertFails(set(ref(st, "chat/messages/m8b"), { authorLabel: "P.12", role: "station", station: "12", deviceId: "d", ts: 1, type: "photo", media: true })));
await t("allegato che non e' audio o immagine rifiutato", assertFails(set(ref(st, "chat/media/m10"), { data: "javascript:alert(1)", ts: 1 })));
await t("allegato non si sovrascrive", assertFails(set(ref(st, "chat/media/m8"), { data: "data:audio/webm;base64,BB", ts: 2 })));
await t("operatore semplice NON scrive allegati", assertFails(set(ref(op, "chat/media/m11"), { data: "data:image/jpeg;base64,AA", ts: 1 })));
await t("postazione legge un allegato", assertSucceeds(get(ref(st, "chat/media/m8"))));
await t("cp NON legge allegati della chat interna", assertFails(get(ref(cp, "chat/media/m8"))));

// chat esterna
await t("cp scrive in chat esterna col proprio ruolo", assertSucceeds(set(ref(cp, "chatEsterna/messages/e1"), msg({ authorLabel: "Rossi (CP)", role: "cp" }))));
await t("cp NON si firma admin in chat esterna", assertFails(set(ref(cp, "chatEsterna/messages/e2"), msg({ authorLabel: "Rossi", role: "admin" }))));
// dispositivi: campi
await t("dispositivo: campo estraneo rifiutato", assertFails(set(ref(anon, "stationDevices/new2"), { requestedAt: 1, enabled: false, x: 1 })));
// scheda creata da un estraneo: niente oggetti annidati che imitino una scheda attiva
await t("versioneWeb annidata rifiutata", assertFails(set(ref(anon, "stationDevices/new3"), { requestedAt: 1, enabled: false, versioneWeb: { enabled: true, station: "12" } })));
await t("batteria annidata rifiutata", assertFails(set(ref(anon, "stationDevices/new4"), { requestedAt: 1, enabled: false, batteria: { enabled: true, station: "12" } })));
// un tablet disattivato, eliminato o spostato perde l'accesso subito, anche se ha ancora il token
const perde = async (caso) => {
  await t(caso + ": NON legge la chat", assertFails(get(ref(st, "chat/messages"))));
  await t(caso + ": NON legge gli allegati", assertFails(get(ref(st, "chat/media/m8"))));
  await t(caso + ": NON legge le segnalazioni", assertFails(get(ref(st, "reportsPostazione/12"))));
  await t(caso + ": NON legge i turni", assertFails(get(ref(st, "config/turniOggi/postazioni/12"))));
  await t(caso + ": NON cambia la bandiera", assertFails(set(ref(st, "flags/12"), "rossa")));
  await t(caso + ": NON fa scattare l'allarme", assertFails(set(ref(st, "stationEmergencies/" + Date.now()), { station: "12", ts: 1 })));
  await t(caso + ": NON crea quickAlert", assertFails(set(ref(st, "reports/q" + Date.now()), { ...base(), quickAlert: true })));
};
await t("tablet attivo cambia la bandiera", assertSucceeds(set(ref(st, "flags/12"), "gialla")));
await t("tablet attivo fa scattare l'allarme", assertSucceeds(set(ref(st, "stationEmergencies/a1"), { station: "12", ts: 1 })));
await t("tablet attivo legge i turni", assertSucceeds(get(ref(st, "config/turniOggi/postazioni/12"))));
await update(ref(admin, "stationDevices/dev12"), { enabled: false });
await perde("disattivato");
await update(ref(admin, "stationDevices/dev12"), { enabled: true, station: "13" });
await perde("spostato");
await remove(ref(admin, "stationDevices/dev12"));
await perde("eliminato");
// chi avesse gia' un token ottenuto con un identificativo-percorso resta fuori
await env.withSecurityRulesDisabled(async (c) => {
  await set(ref(c.database(), "stationDevices/falso"), { requestedAt: 1, enabled: false, versioneWeb: { enabled: true, station: "12" } });
});
const falso = as("falso/versioneWeb", { role: "station", station: "12" });
await t("token con identificativo-percorso NON legge la chat", assertFails(get(ref(falso, "chat/messages"))));

console.log(`\n${ok} ok, ${ko} falliti`);
await env.cleanup();
process.exit(ko ? 1 : 0);
