/* Omnia Segnalazioni — Service Worker PWA (cache offline + notifiche push)
 * Va nella cartella dell'app: /appsegnalazioni/sw.js
 *
 * UN SOLO service worker per la cartella. Prima erano due (questo per la
 * cache, firebase-messaging-sw.js per le push) registrati sullo stesso
 * percorso: il browser ne tiene uno per percorso, quindi a ogni apertura uno
 * scalzava l'altro. Con le notifiche attive vinceva quello delle push e la
 * cache offline spariva; nell'intervallo in cui tornava questo, una push
 * arrivava a un service worker che non sapeva mostrarla. Ora la parte push si
 * carica qui dentro (importScripts piu' sotto) e anche le registrazioni per
 * le push (js/core.js) puntano a questo file.
 *
 * Strategia della cache:
 *  • pagine (.html, navigazione) → prima la rete, la cache solo offline. Cosi'
 *    non si resta mai bloccati su una versione vecchia.
 *  • /assets/ (codice dell'app, con l'impronta della versione nel nome) →
 *    prima la cache, senza ricontrollare: un file con quel nome non cambia mai.
 *    Si tengono al massimo MAX_ASSETS file: le versioni vecchie escono da sole.
 *  • altri file del sito (icone, immagini, emoji, script) → cache con
 *    aggiornamento in background, al massimo MAX_STATICI file.
 *  • PDF (ordinanze, fino a 2 MB l'uno) → mai in cache: si scaricano quando
 *    servono.
 * Prima tutto si accumulava per sempre sotto un'unica versione ferma ad
 * agosto: ogni pubblicazione aggiungeva i file nuovi senza togliere i vecchi.
 */

// Parte push: firebase-messaging-sw.js resta un file a se' (i dispositivi che
// l'avevano registrato lo ritrovano), ma il suo codice gira qui. Se non si
// carica (rete assente durante l'installazione) la cache offline funziona lo
// stesso: le push torneranno al prossimo aggiornamento del service worker.
try {
  importScripts("/appsegnalazioni/firebase-messaging-sw.js");
} catch (e) {
  console.warn("Notifiche push non caricate nel service worker:", e);
}

const VERSIONE = "omnia-v2026-12-26b";
const CACHE_PAGINE = VERSIONE + "-pagine";
const CACHE_ASSETS = "omnia-assets";   // nomi con impronta: sopravvivono agli aggiornamenti
const CACHE_STATICI = VERSIONE + "-statici";
const CACHE_ATTUALI = [CACHE_PAGINE, CACHE_ASSETS, CACHE_STATICI];
const MAX_ASSETS = 30;   // 4-6 file per versione: restano le ultime versioni
const MAX_STATICI = 150; // icone, immagini della mappa, emoji, loghi
const APP_SHELL = "/appsegnalazioni/index.html";

self.addEventListener("install", function (event) {
  // Attiva subito la nuova versione senza aspettare la chiusura delle schede
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_PAGINE).then(function (cache) {
      return cache.add(APP_SHELL).catch(function () {});
    })
  );
});

self.addEventListener("activate", function (event) {
  // Elimina tutte le cache che non sono di questa versione (comprese quelle
  // vecchie "omnia-v2026-08-31b" piene di file accumulati)
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (k) { return CACHE_ATTUALI.indexOf(k) === -1; })
            .map(function (k) { return caches.delete(k); })
      );
    }).then(function () { return self.clients.claim(); })
  );
});

// Tiene al massimo "max" voci: toglie le piu' vecchie (l'ordine delle chiavi
// e' quello di inserimento).
function potaCache(nome, max) {
  return caches.open(nome).then(function (cache) {
    return cache.keys().then(function (keys) {
      const troppe = keys.length - max;
      if (troppe <= 0) return;
      return Promise.all(keys.slice(0, troppe).map(function (k) { return cache.delete(k); }));
    });
  });
}

function salva(nome, req, res, max) {
  const copia = res.clone();
  return caches.open(nome)
    .then(function (c) { return c.put(req, copia); })
    .then(function () { return max ? potaCache(nome, max) : null; })
    .catch(function () {});
}

self.addEventListener("fetch", function (event) {
  const req = event.request;
  if (req.method !== "GET") return;
  // Richieste parziali (audio, video): le gestisce il browser.
  if (req.headers.has("range")) return;

  const url = new URL(req.url);

  // Passano dal service worker solo le richieste della nostra origine. Quelle
  // verso Google Maps, Firebase o i CDN non finivano comunque in cache:
  // intercettarle aggiungeva soltanto un punto di rottura in piu' davanti al
  // caricamento dei moduli della mappa.
  if (url.origin !== self.location.origin) return;

  // PDF: grandi e consultati di rado, non valgono lo spazio sul dispositivo.
  if (/\.pdf$/i.test(url.pathname)) return;

  // Anche una pagina .html richiesta via fetch (non solo una navigazione vera)
  // va presa dalla rete: e' cosi' che l'app di postazione si accorge di essere
  // rimasta indietro, e da una copia in cache non lo scoprirebbe mai.
  const isNavigation =
    req.mode === "navigate" ||
    url.pathname.endsWith("/") ||
    url.pathname.endsWith(".html");

  if (isNavigation) {
    // Prima la rete, forzando il bypass della cache HTTP del browser
    // (altrimenti anche un fetch "di rete" puo' restituire una risposta
    // salvata li' sotto); la cache solo se offline.
    //
    // Ogni pagina si salva sotto il proprio indirizzo: le pagine sono due
    // (index.html per l'app segnalazioni, postazione.html per i dispositivi di
    // postazione) e con una chiave sola l'ultima visitata soppiantava l'altra,
    // servendo offline l'app sbagliata.
    event.respondWith(
      fetch(req, { cache: "no-store" })
        .then(function (res) {
          if (res && res.status === 200) event.waitUntil(salva(CACHE_PAGINE, req, res));
          return res;
        })
        .catch(function () {
          return caches.match(req).then(function (r) {
            return r || caches.match(APP_SHELL);
          });
        })
    );
    return;
  }

  // Codice dell'app con l'impronta nel nome: prima la cache, nessun controllo.
  if (url.pathname.indexOf("/appsegnalazioni/assets/") === 0) {
    event.respondWith(
      caches.match(req).then(function (cached) {
        if (cached) return cached;
        return fetch(req).then(function (res) {
          if (res && res.status === 200 && res.type === "basic") {
            event.waitUntil(salva(CACHE_ASSETS, req, res, MAX_ASSETS));
          }
          return res;
        });
      })
    );
    return;
  }

  // Altri file: cache subito, aggiornamento in background (stale-while-revalidate)
  event.respondWith(
    caches.match(req).then(function (cached) {
      const network = fetch(req)
        .then(function (res) {
          if (res && res.status === 200 && res.type === "basic") {
            event.waitUntil(salva(CACHE_STATICI, req, res, MAX_STATICI));
          }
          return res;
        })
        // Senza il fallback finale respondWith() riceverebbe undefined e il
        // browser mostrerebbe un errore di rete generico al posto della richiesta.
        .catch(function () { return cached || Response.error(); });
      return cached || network;
    })
  );
});
