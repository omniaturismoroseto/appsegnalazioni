/* Omnia Segnalazioni — Service Worker per le notifiche push (FCM)
 * Questo file DEVE stare nella ROOT del percorso dell'app:
 *   https://omniaturismoroseto.github.io/appsegnalazioni/firebase-messaging-sw.js
 * Gestisce i messaggi push quando l'app è chiusa o in secondo piano.
 */

// Stessa versione del pacchetto npm "firebase" usato dalla pagina (vedi
// package.json e js/firebase-sdk.js): vanno aggiornate insieme. Un test lo
// controlla (test/firebase.versione.test.js).
importScripts("https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyDcLeex_9o0BqgAs2lEEXTiVYG_zRSiXQA",
  authDomain: "app-segnalazioni-omnia-roseto.firebaseapp.com",
  databaseURL: "https://app-segnalazioni-omnia-roseto-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "app-segnalazioni-omnia-roseto",
  storageBucket: "app-segnalazioni-omnia-roseto.firebasestorage.app",
  messagingSenderId: "699028105579",
  appId: "1:699028105579:web:cdc0a432083b7fe18d442e",
});

const messaging = firebase.messaging();

// Messaggi ricevuti mentre l'app NON è in primo piano
messaging.onBackgroundMessage(function (payload) {
  // Un messaggio con "notification" (segnalazioni, chat) lo mostra gia'
  // l'SDK da solo: mostrarlo anche qui produceva due notifiche uguali.
  // Arrivano qui da mostrare solo i messaggi di soli dati (allarme di
  // postazione, vocali della chat).
  if (payload.notification) return;
  // I messaggi station_emergency sono "solo dati" (niente campo "notification":
  // serve per far scattare sempre l'allarme nativo su Android anche con l'app
  // chiusa, vedi functions/index.js e OmniaMessagingService.java). Titolo e
  // testo arrivano quindi in payload.data, con payload.notification come
  // ripiego per gli altri tipi di push che lo usano ancora.
  const n = payload.notification || {};
  const d = payload.data || {};
  const isStationEmergency = d.type === "station_emergency";
  const isChatAudio = d.type === "chat_audio";
  // I messaggi vocali (walkie-talkie) sono anche loro "solo dati" (vedi
  // sendChatNotification): su web non possiamo forzare altoparlante/autoplay
  // ad app chiusa (limite del browser, non aggirabile) - qui ci limitiamo ad
  // avvisare, la riproduzione forte automatica funziona solo nell'app
  // Android nativa (OmniaMessagingService + ChatAudioService).
  const title = isChatAudio ? "🎙️ " + (d.authorLabel || "Chat interna") : (d.title || n.title || "🚨 Omnia — Nuova segnalazione");
  const options = {
    body: isChatAudio ? "Messaggio vocale — tocca per ascoltarlo" : (d.body || n.body || ""),
    icon: "/appsegnalazioni/icon-192-fixed.png",
    badge: "/appsegnalazioni/icon-192-fixed.png",
    tag: d.id ? "report_" + d.id : (isStationEmergency ? "station_emergency_" + d.station + "_" + Date.now() : (isChatAudio ? "omnia_chat" : "omnia_report")),
    requireInteraction: d.type === "emergenza" || isStationEmergency,
    vibrate: isStationEmergency ? [500, 200, 500, 200, 500] : [200, 100, 200, 100, 200],
    data: { url: d.url || "https://omniaturismoroseto.github.io/appsegnalazioni/" },
  };
  return self.registration.showNotification(title, options);
});

// Tocco sulla notifica: porta l'operatore all'app (o la mette in primo piano)
self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  const url =
    (event.notification.data && event.notification.data.url) ||
    "https://omniaturismoroseto.github.io/appsegnalazioni/";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (const c of list) {
        if (c.url.indexOf("/appsegnalazioni") !== -1 && "focus" in c) return c.focus();
      }
      if (clients.openWindow) return clients.openWindow(url);
    })
  );
});
