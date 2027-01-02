import { renderStationPanel, renderAttivazione } from "./pages-station.js";
import { ridisegnaQuandoPuoi, ridisegnata } from "./bozza.js";
import { renderSegnalazioniAperte } from "./station-segnalazioni.js";
import { _chatDeviceId, _chatMsgAddressedToMe, _onIncomingChatAudio, aggiornaListaChat } from "./chat.js";

// Quanto resta disponibile la foto di un minore prima della cancellazione
// automatica. Vive qui e non tra le pagine pubbliche perche' e' una regola di
// conservazione dei dati, non un dettaglio di una schermata.
// Nomi leggibili dei ruoli. Stanno nelle fondamenta perche' li usano sia il
// pannello admin sia la chat, e non sono un pezzo di nessuna delle due.
export const ROLE_LABELS={
  // "operator" e' il ruolo di chi non ne ha uno speciale, e si scrive per
  // esteso nel claim come tutti gli altri: un account senza claim non e' piu'
  // un operatore, e' un account che le regole del database non riconoscono
  // (vedi functions/ruoli.js).
  operator:"Operatore",
  admin:"Admin",
  coordinator:"Coordinatore",
  cp:"Capitaneria di Porto",
  forze_ordine:"Forze dell'ordine"
};

export const CHILD_PHOTO_TTL_MS=6*60*60*1000;   // foto minore cancellata 6h dopo la chiusura del caso

// ---- Cornice e schermate: le mette chi avvia l'app, non core.js ----
// L'app pubblica ha mappa, intestazione e una ventina di pagine; l'app di
// postazione non ha nulla di tutto questo e non deve nemmeno scaricarlo. Invece
// di importare qui i moduli di entrambe, core.js espone un registro: chi parte
// (boot.js o boot-postazione.js) dichiara cosa esiste. Cio' che non e' stato
// dichiarato semplicemente non fa nulla, invece di far esplodere il render.
const chrome={
  renderHeader:function(){},
  renderMapLegend:function(){},
  refreshMarkers:function(){},
  initMap:function(){},
  resizeMap:function(){}
};
export function registerChrome(parts){
  Object.keys(parts||{}).forEach(function(k){
    if(typeof parts[k]==="function")chrome[k]=parts[k];
  });
}
export function refreshMarkers(){chrome.refreshMarkers();}
// La legenda racconta i simboli delle postazioni: quando l'elenco in servizio
// cambia (stagione aperta o chiusa, ultima postazione sospesa) va ridisegnata
// insieme ai segnaposti, altrimenti resta a spiegare una mappa che non c'e'.
export function renderMapLegend(){chrome.renderMapLegend();}
export function renderHeader(){chrome.renderHeader();}

const screens={};
export function registerScreens(map){
  Object.keys(map||{}).forEach(function(k){
    if(typeof map[k]==="function")screens[k]=map[k];
  });
}
// Le schermate che entrambe le app hanno sempre: il pannello di postazione, la
// richiesta di attivazione e l'elenco delle segnalazioni aperte, che dal
// pannello si raggiunge con un tocco.
registerScreens({station:renderStationPanel,attivazione:renderAttivazione,"segnalazioni-aperte":renderSegnalazioniAperte});

  // Il pacchetto Sentry vero si carica in modo differito (per non rallentare
  // l'avvio): nei primissimi istanti window.Sentry esiste già come "guscio"
  // ma alcuni metodi (setTag) potrebbero non esserci ancora — un try/catch
  // evita che questo blocchi l'esecuzione del resto dell'app.
  _sentrySetTag("role","public"); // valore di default, aggiornato al login/attivazione postazione
  history.replaceState({screen:"home"}, "", "");
// Sblocca AudioContext al primo tocco utente (richiesto da browser mobile)
export function _unlockAudio(){
  if(_alertCtx){try{if(_alertCtx.state==="suspended")_alertCtx.resume();}catch(e){}return;}
  try{
    _alertCtx=new(window.AudioContext||window.webkitAudioContext)();
    // Test tone silenzioso per sbloccare
    var o=_alertCtx.createOscillator();var g=_alertCtx.createGain();
    g.gain.value=0;o.connect(g);g.connect(_alertCtx.destination);
    o.start();o.stop(_alertCtx.currentTime+0.001);
  }catch(e){}
}
document.addEventListener("touchstart",_unlockAudio,{once:true,passive:true});
document.addEventListener("click",_unlockAudio,{once:true,passive:true});

// Debug: mostra subito che startApp è partito
export var dbg=document.getElementById("page");
if(dbg)dbg.innerHTML='<p style="padding:10px;font-size:12px;color:#888">Avvio app...</p>';

export const firebaseConfig={
  apiKey:"AIzaSyDcLeex_9o0BqgAs2lEEXTiVYG_zRSiXQA",
  authDomain:"app-segnalazioni-omnia-roseto.firebaseapp.com",
  databaseURL:"https://app-segnalazioni-omnia-roseto-default-rtdb.europe-west1.firebasedatabase.app",
  projectId:"app-segnalazioni-omnia-roseto",
  storageBucket:"app-segnalazioni-omnia-roseto.firebasestorage.app",
  messagingSenderId:"699028105579",
  appId:"1:699028105579:web:cdc0a432083b7fe18d442e"
};
export const FCM_VAPID_KEY = "BHJrW95NpOuHuRHcx9uLFrAxOfL6mhhM8JsuYycCFfY0Y9F8LB9skDgKfZ2nYzSjxs_qsgVziMe9zADuH0kvB_E";

// App Check (reCAPTCHA v3): allega un token di attestazione a ogni richiesta
// verso Realtime Database e Cloud Functions, così l'infrastruttura può
// distinguere i client legittimi (questa app) da bot/script. Va attivato UNA
// volta, subito dopo initializeApp e prima di qualsiasi uso di Auth/DB, quindi
// lo chiamiamo dentro _getRealDb/_getAuth. Finché non si attiva "Enforce" in
// Firebase Console il token viene solo raccolto (modalità osservazione): se il
// caricamento fallisse, l'app continua a funzionare identica.
const APP_CHECK_SITE_KEY = "6LePypQtAAAAAE8ssXg685Ai7ThaUivjhxfAQLUZ";
var _appCheckActivated = false;
function _activateAppCheckOnce(fbSdk){
  if(_appCheckActivated) return;
  _appCheckActivated = true;
  try{
    if(fbSdk && typeof fbSdk.appCheck === "function"){
      var ac=fbSdk.appCheck();
      ac.activate(APP_CHECK_SITE_KEY, true); // true = refresh automatico del token
      console.log("App Check attivato (reCAPTCHA v3)");
      // Diagnosi prima di attivare il blocco in console: le metriche di App
      // Check mostrano molte richieste arrivate SENZA lasciapassare, ma non da
      // quale dispositivo. Se qui il lasciapassare non arriva lo si dice a
      // Sentry (console.error ci finisce da solo): tipo di errore e, nei dati
      // dell'evento, browser e dispositivo. Mai il token. Il token e' quello
      // che l'SDK chiede comunque, quindi nessuna richiesta in piu' a Google.
      // Se reCAPTCHA non si carica (rete lenta, google.com bloccato) la
      // richiesta del token resta in sospeso senza mai rispondere: anche
      // questo va saputo, e' il caso in cui il blocco lascerebbe fuori la
      // persona.
      setTimeout(function(){
        try{
          var risposto=false;
          setTimeout(function(){if(!risposto)console.error("App Check: nessuna risposta dopo 20 s (reCAPTCHA non raggiungibile?)");},20000);
          Promise.resolve(ac.getToken(false)).then(function(r){
            risposto=true;
            if(!r||!r.token)console.error("App Check: lasciapassare assente"+(r&&r.error?" ("+((r.error.code||r.error.message||r.error)+"").slice(0,120)+")":""));
          },function(e){
            risposto=true;
            console.error("App Check: lasciapassare non ottenuto ("+(((e&&(e.code||e.message))||e)+"").slice(0,120)+")");
          });
        }catch(e){ console.error("App Check: controllo non riuscito", e); }
      },3000);
    }
  }catch(e){ console.warn("App Check non attivato:", e); }
}

// Firebase Auth - inizializzazione diretta
export var auth=null;
export function _getAuth(){
  if(auth)return auth;
  // firebaseSdk catturato prima della sovrascrittura del wrapper
  var fbSdk=firebaseSdk;
  if(!fbSdk||typeof fbSdk.auth!=="function"){
    // Fallback: prova window.firebase se firebaseSdk non funziona
    fbSdk=window.firebase;
  }
  if(!fbSdk||typeof fbSdk.auth!=="function"){
    console.error("Firebase SDK non disponibile");
    return null;
  }
  try{
    // Usa app già inizializzata o creane una nuova
    var app=fbSdk.apps&&fbSdk.apps.length>0?fbSdk.apps[0]:fbSdk.initializeApp(firebaseConfig);
    _activateAppCheckOnce(fbSdk);
    auth=fbSdk.auth(app);
    console.log("Firebase Auth inizializzato OK");
    return auth;
  }catch(e){
    console.error("Errore init Firebase Auth:",e);
    return null;
  }
}


export var _realDbInstance=null;
export function _getRealDb(){
  if(_realDbInstance)return _realDbInstance;
  var fbSdk=firebaseSdk;
  if(!fbSdk||typeof fbSdk.database!=="function")fbSdk=window.firebase;
  if(!fbSdk||typeof fbSdk.database!=="function"){console.error("Firebase Database SDK non disponibile");return null;}
  try{
    var app=fbSdk.apps&&fbSdk.apps.length>0?fbSdk.apps[0]:fbSdk.initializeApp(firebaseConfig);
    _activateAppCheckOnce(fbSdk);
    _realDbInstance=fbSdk.database(app);
    return _realDbInstance;
  }catch(e){console.error("Errore init Firebase Database:",e);return null;}
}

// ---- Modalità postazione: scambia il deviceId abilitato con una sessione Auth reale ----
// (custom token rilasciato dalla Cloud Function getStationToken, scoped alla propria postazione)
// Chiamata diretta via fetch (protocollo "callable" v2) invece dell'SDK Functions:
// l'SDK risultava inaffidabile nel rispettare la regione europe-west1 in questo contesto.
export async function _activateStationMode(deviceId,station){
  try{
    var resp=await fetch("https://europe-west1-app-segnalazioni-omnia-roseto.cloudfunctions.net/getStationToken",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({data:{deviceId:deviceId}})
    });
    var j=await resp.json();
    if(j.error)throw new Error(j.error.message||"Errore attivazione dispositivo");
    var token=j.result&&j.result.token;
    if(!token)throw new Error("Token mancante nella risposta");
    var _a=_getAuth();
    if(!_a)throw new Error("Auth non disponibile");
    await _a.signInWithCustomToken(token);
    stationMode=String((j.result&&j.result.station)||station);
    _sentrySetTag("role","station");_sentrySetTag("station",stationMode);
    _ascoltaTurni();
    render("station");
    _registerStationPush(deviceId);
    _battitoPostazione(deviceId);
    _sorvegliaDispositivo(deviceId);
  }catch(e){
    console.error("Errore attivazione modalità postazione:",e);
    stationMode=null;
    render(window.currentRole==="operator"?"dashboard":"home");
  }
}

// ---- Segue la propria scheda: disattivato, eliminato o spostato ----
//
// Il pannello restava aperto com'era anche dopo che il centro operativo aveva
// disattivato il tablet o lo aveva assegnato a un'altra postazione: le regole
// del database gli negano l'accesso, e senza questo resterebbe a schermo un
// pulsante EMERGENZA che non puo' funzionare. Si esce e si riparte da capo:
// l'avvio rilegge la scheda e apre l'attivazione, oppure la postazione nuova.
export function _schedaCambiata(d,postazione){
  return !d||d.enabled!==true||String(d.station||"")!==String(postazione);
}
var _schedaAscolto=null;
function _sorvegliaDispositivo(deviceId){
  if(_schedaAscolto)_schedaAscolto.off();
  _schedaAscolto=stationDevicesRef.child(deviceId);
  _ascolta(_schedaAscolto,"scheda di questo dispositivo",function(snap){
    if(!stationMode||!_schedaCambiata(snap.val(),stationMode))return;
    _schedaAscolto.off();_schedaAscolto=null;
    var riparti=function(){location.reload();};
    var a=_getAuth();
    if(a)a.signOut().then(riparti,riparti);else riparti();
  });
}

// ---- Dice ogni tanto come sta questo dispositivo ----
//
// Prima "l'ultimo accesso" si scriveva una volta sola, quando l'app registrava
// le notifiche: un tablet acceso da tre giorni risultava visto tre giorni fa, e
// dalla pagina di gestione era indistinguibile da uno spento in un cassetto.
//
// Batteria e versione servono per la stessa ragione: sui dispositivi con il
// kiosk quei dati li racconta lui, su tutti gli altri non li raccontava nessuno.
// Un elenco dove meta' delle righe sono vuote non lo guarda piu' nessuno.
//
// La versione e' l'impronta dei pacchetti che la pagina sta usando: Vite ne
// cambia il nome a ogni pubblicazione, quindi due dispositivi con impronte
// diverse stanno facendo girare codice diverso - che e' esattamente cio' che si
// vuole sapere dopo un aggiornamento.
function _versioneWeb(){
  try{
    var nodi=document.querySelectorAll("script[src], link[href]");
    var trovati=[];
    Array.prototype.forEach.call(nodi,function(n){
      var u=n.getAttribute("src")||n.getAttribute("href")||"";
      var i=u.indexOf("assets/");
      if(i>=0&&/[.]js$/.test(u))trovati.push(u.slice(i+7));
    });
    return trovati.sort().join(",").slice(0,90);
  }catch(e){return "";}
}

async function _batteria(){
  try{
    if(!navigator.getBattery)return null;
    var b=await navigator.getBattery();
    return Math.round((b.level||0)*100);
  }catch(e){return null;}
}

export function _battitoPostazione(deviceId){
  if(!deviceId)return;
  async function scrivi(){
    try{
      var dati={lastSeen:Date.now(),versioneWeb:_versioneWeb()};
      var liv=await _batteria();
      if(liv!==null)dati.batteria=liv;
      await stationDevicesRef.child(deviceId).update(dati);
    }catch(e){ /* rete assente: si riprova al giro dopo */ }
  }
  scrivi();
  setInterval(scrivi,5*60*1000);
}

// ---- Gestisce una push ricevuta ad app aperta (schermo acceso): banner + suono in loop ----
// Funziona per i dispositivi di postazione destinatari dell'allarme mirato E per
// admin/coordinatore se hanno attivato le notifiche sul proprio telefono.
export function _handleStationPush(payload){
  var d=(payload&&payload.data)||{};
  if(d.type!=="station_emergency")return;
  var origin=String(d.station||"");
  _startAlertSound({_key:"stEm_"+origin+"_"+Date.now(),type:"emergenza",sub:"Allarme rapido postazione",zone:"P."+origin});
}
export function _ensureStationPushForegroundHandler(){
  if(window._stFgMsgHandlerSet||!_fcmMessaging)return;
  window._stFgMsgHandlerSet=true;
  _fcmMessaging.onMessage(_handleStationPush);
}

// Plugin push nativo, disponibile solo dentro l'app Android (Capacitor lo inietta
// nella WebView anche quando questa carica il sito remoto). Fuori dall'app - PWA
// o browser - restituisce null e si usa la via web.
function _capacitorPush(){
  try{
    var C=window.Capacitor;
    if(!C||typeof C.isNativePlatform!=="function"||!C.isNativePlatform())return null;
    return (C.Plugins&&C.Plugins.PushNotifications)||null;
  }catch(e){return null;}
}

// Chiede permesso e token FCM al plugin nativo. Il token non torna dal register():
// arriva sull'evento "registration", quindi si aspetta quello, con un tetto di
// tempo per non restare appesi in silenzio se non arriva mai.
async function _stationPushTokenNative(PN){
  var perm=await PN.checkPermissions();
  if(!perm||perm.receive!=="granted")perm=await PN.requestPermissions();
  if(!perm||perm.receive!=="granted")throw new Error("permesso notifiche negato");
  var handles=[];
  try{
    return await new Promise(function(resolve,reject){
      var done=false;
      var timer=setTimeout(function(){
        if(done)return;done=true;
        reject(new Error("nessun token FCM entro 20 secondi"));
      },20000);
      function finish(fn,arg){if(done)return;done=true;clearTimeout(timer);fn(arg);}
      Promise.resolve(PN.addListener("registration",function(t){
        finish(resolve,t&&t.value);
      })).then(function(h){handles.push(h);}).catch(function(){});
      Promise.resolve(PN.addListener("registrationError",function(e){
        finish(reject,new Error((e&&(e.error||e.message))||"registrazione FCM fallita"));
      })).then(function(h){handles.push(h);}).catch(function(){});
      Promise.resolve(PN.register()).catch(function(e){finish(reject,e);});
    });
  }finally{
    handles.forEach(function(h){try{if(h&&h.remove)h.remove();}catch(e){}});
  }
}

// ---- Registra il token push del dispositivo di postazione (dopo il sign-in col custom token) ----
// Senza pushToken la postazione e' esclusa dagli allarmi: sendStationEmergency
// sceglie i destinatari con "enabled && pushToken", quindi un dispositivo senza
// token viene saltato in silenzio. Dentro l'app il token va chiesto al plugin
// nativo, perche' la WebView di Android non implementa le Web Push (non esiste
// PushManager) e getToken() con vapidKey fallisce sempre.
// pushKind registra da quale strada e' arrivato il token, cosi' si puo' capire
// dal database cosa e' successo su un dispositivo senza doverci mettere le mani.
export async function _registerStationPush(deviceId){
  try{
    var PN=_capacitorPush();
    if(PN){
      var nativeToken=await _stationPushTokenNative(PN);
      if(!nativeToken)throw new Error("token nativo vuoto");
      await stationDevicesRef.child(deviceId).update({ pushToken: nativeToken, pushKind: "native", chatDeviceId: _chatDeviceId(), lastSeen: Date.now() });
      console.log("✅ Push postazione registrata (nativa)");
      return;
    }
    if (!("serviceWorker" in navigator) || !("Notification" in window)) return;
    if (!_fcmApp){
      try{_fcmApp = firebaseSdk.initializeApp(firebaseConfig, "fcmApp");}
      catch(e){_fcmApp = firebaseSdk.app("fcmApp");}
    }
    if (!_fcmMessaging) _fcmMessaging = firebaseSdk.messaging(_fcmApp);
    _ensureStationPushForegroundHandler();
    let permission = Notification.permission;
    if (permission !== "granted") permission = await Notification.requestPermission();
    if (permission !== "granted"){console.log("Notifiche postazione: permesso negato");return;}
    const registration = await navigator.serviceWorker.register(
      "/appsegnalazioni/sw.js", { scope: "/appsegnalazioni/" }
    );
    const token = await _fcmMessaging.getToken({ vapidKey: FCM_VAPID_KEY, serviceWorkerRegistration: registration });
    if (!token) return;
    await stationDevicesRef.child(deviceId).update({ pushToken: token, pushKind: "web", chatDeviceId: _chatDeviceId(), lastSeen: Date.now() });
    console.log("✅ Push postazione registrata (web)");
  }catch(e){
    console.error("Errore registrazione push postazione:",e);
    _sentryCapture(e);
  }
}

// ---- Registra il token push di un contatto emergenza (admin/coordinatore) sul dispositivo corrente ----
export async function _registerContactPush(roleKey,btnEl){
  if (!("serviceWorker" in navigator) || !("Notification" in window)) { alert("Notifiche non supportate su questo browser/dispositivo."); return; }
  if(btnEl){btnEl.disabled=true;btnEl.textContent="Attivazione…";}
  try{
    if (!_fcmApp){
      try{_fcmApp = firebaseSdk.initializeApp(firebaseConfig, "fcmApp");}
      catch(e){_fcmApp = firebaseSdk.app("fcmApp");}
    }
    if (!_fcmMessaging) _fcmMessaging = firebaseSdk.messaging(_fcmApp);
    _ensureStationPushForegroundHandler();
    let permission = Notification.permission;
    if (permission !== "granted") permission = await Notification.requestPermission();
    if (permission !== "granted"){ alert("Permesso notifiche negato."); return; }
    const registration = await navigator.serviceWorker.register(
      "/appsegnalazioni/sw.js", { scope: "/appsegnalazioni/" }
    );
    const token = await _fcmMessaging.getToken({ vapidKey: FCM_VAPID_KEY, serviceWorkerRegistration: registration });
    if (!token){ alert("Impossibile ottenere il token di notifica."); return; }
    await emergencyContactsRef.child(roleKey).update({ pushToken: token });
    alert("Notifiche di emergenza attivate su questo dispositivo.");
  }catch(e){
    alert("Errore: "+e.message);
  }finally{
    if(btnEl){btnEl.disabled=false;btnEl.textContent="🔔 Attiva su questo dispositivo";}
  }
}
export const _realDb=_getRealDb();
export const reportsRef=_realDb.ref("reports");
// Copia pubblica e ripulita (solo type/zone/status) alimentata dalla Cloud
// Function mirrorReportPublic: e' l'UNICA fonte di segnalazioni leggibile dai
// visitatori non autenticati, per la mappa. /reports vero contiene dati
// personali ed e' ora riservato agli operatori/postazioni autenticati.
export const reportsPublicRef=_realDb.ref("reportsPublic");
// Le segnalazioni della sola postazione, ridotte ai campi che il pannello usa
// (niente telefono, nome di chi segnala, GPS): un tablet legge solo questa,
// non /reports. La tiene aggiornata il server (copiaSegnalazionePostazione).
export const reportsPostazioneRef=_realDb.ref("reportsPostazione");
export const flagsRef=_realDb.ref("flags");
export const stationNotesRef=_realDb.ref("stationNotes");
// Chi e' in turno oggi, postazione per postazione. Il dato nasce nell'app dei
// turni, che e' un altro progetto Firebase: qui arriva una copia depositata dal
// server (vedi sincronizzaTurni nelle Cloud Function). Per il client e' un nodo
// come gli altri, e se il ponte si interrompe resta l'ultima copia buona.
export const turniOggiRef=_realDb.ref("config/turniOggi");
export const stationDevicesRef=_realDb.ref("stationDevices");
export const stationEmergenciesRef=_realDb.ref("stationEmergencies");
export const emergencyContactsRef=_realDb.ref("config/emergencyContacts");
export const chatRef=_realDb.ref("chat/messages");
// Canale separato per admin/coordinatore/CP/forze dell'ordine: mai
// raggiungibile da postazioni o operatori normali (vedi database.rules.json,
// e window.userRole lato client per nascondere anche il tab).
export const chatEsternaRef=_realDb.ref("chatEsterna/messages");
export let _fcmApp = null;
export let _fcmMessaging = null;
export let _fcmToken = null;

export function _safeTokenKey(token){
  return btoa(token).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
}

// L'utente Firebase, aspettando che la sessione salvata sia stata ripristinata:
// subito dopo il caricamento auth.currentUser e' ancora null anche per chi ha
// fatto l'accesso ieri, e una riga in operatorTokens scritta in quel momento
// avrebbe uid null - le regole la rifiutano, e il telefono non riceverebbe
// niente.
function _utenteAutenticato(){
  return new Promise(function(resolve){
    var a=_getAuth();
    if(!a)return resolve(null);
    if(a.currentUser)return resolve(a.currentUser);
    var off=a.onAuthStateChanged(function(u){off();resolve(u);});
  });
}

export async function enableOperatorPush(){
  const user=await _utenteAutenticato();
  if(!user){console.log("Push operatore: nessuna sessione");return;}
  if (!("serviceWorker" in navigator) || !("Notification" in window)) {
    console.log("Push non supportate");
    return;
  }

  if (!_fcmApp){
    _fcmApp = firebaseSdk.initializeApp(firebaseConfig, "fcmApp");
  }

  if (!_fcmMessaging){
    _fcmMessaging = firebaseSdk.messaging(_fcmApp);
  }

  let permission = Notification.permission;
  if (permission !== "granted"){
    permission = await Notification.requestPermission();
  }

  if (permission !== "granted"){
    console.log("Permesso negato");
    return;
  }

  const registration = await navigator.serviceWorker.register(
    "/appsegnalazioni/sw.js",
    { scope: "/appsegnalazioni/" }
  );

  const token = await _fcmMessaging.getToken({
    vapidKey: FCM_VAPID_KEY,
    serviceWorkerRegistration: registration
  });

  if (!token){
    console.log("Token non ottenuto");
    return;
  }

  _fcmToken = token;
  localStorage.setItem("omnia_fcm_token", token);

  const tokenKey = _safeTokenKey(token);

  await _realDb.ref("operatorTokens/" + tokenKey).set({
    token: token,
    enabled: true,
    role: "operator",
    uid: user.uid,
    // Identita' con cui questo dispositivo firma i messaggi in chat: serve al
    // server per non rimandargli la push di un vocale che ha mandato lui.
    chatDeviceId: _chatDeviceId(),
    lastSeen: Date.now()
  });

  console.log("✅ PUSH ATTIVO");
}

export async function disableOperatorPush(){
  try{
    if(!_fcmToken){
      const savedToken = localStorage.getItem("omnia_fcm_token");
      if(savedToken) _fcmToken = savedToken;
    }

    if(!_fcmToken) return;

    const tokenKey = _safeTokenKey(_fcmToken);

    await _realDb.ref("operatorTokens/" + tokenKey).update({
      enabled: false,
      lastDisabled: Date.now()
    });

    console.log("🔕 PUSH DISATTIVATO");
  }catch(e){
    console.log("Errore disableOperatorPush", e);
  }
}

export const PHONE="+393284769641";
export const WA_NOTIFY="393284769641";
export const WA_CHANNEL="https://whatsapp.com/channel/0029VbCewQeCMY0PyZ6v5P3z";
// PIN removed - using Firebase Authentication
export const RED="#D62B1F",NAVY="#1A3B8C";
export const FLAG_COLORS={verde:"#27ae60",gialla:"#F5C800",rossa:"#e74c3c"};
export const ALERT_COLORS={emergenza:"#D81B8C",pericolo:"#1a1a1a"};
export const LOGO_SRC=null;

// Elenco delle postazioni. Chi comanda e' /config/postazioni, che l'admin
// gestisce dalla dashboard (tab "Postazioni", vedi admin-postazioni.js).
// public/stations-data.js resta come riserva: e' cio' che si vede finche' il
// nodo non esiste (la prima volta, prima che un admin salvi) o mentre il
// primo caricamento non e' ancora arrivato e non c'e' una copia in cache.
// STATIONS e ZONES si aggiornano SUL POSTO (stesso array, contenuto nuovo):
// mezza app li ha importati per riferimento e deve vedere il cambio.
export const STATIONS=STATIONS_DATA;
const _STATIONS_FILE=STATIONS_DATA.slice();
// Note permanenti di pericolo — non eliminabili dall'operatore
export const PERMANENT_STATION_NOTES={"10":"⚠️Zona soggetta a correnti che trascinano verso il Pontile. Prestare sempre la massima attenzione ed ascolta i richiami del personale ALS⚠️"};
export const ZONES=[];
export const postazioniRef=_realDb.ref("config/postazioni");
export const stagioneRef=_realDb.ref("config/stagione");
// Vero quando l'elenco in uso viene dal database e non dal file di riserva:
// il pannello admin lo usa per sapere se al primo salvataggio deve copiare
// nel database l'intero elenco o solo la postazione toccata.
export let postazioniDaDb=false;

// Tutte le postazioni, comprese quelle sospese. STATIONS tiene solo quelle in
// servizio oggi: una postazione sospesa sparisce da mappa, elenchi e
// segnalazioni, ma il suo nome serve ancora a chi guarda indietro (una
// segnalazione vecchia, un messaggio in chat, un tablet assegnato).
export const POSTAZIONI=[];
export function postazionePerNumero(num){
  const n=String(num);
  return POSTAZIONI.find(function(s){return String(s.num)===n;})||null;
}

// Da {"10":{name,lat,lng,sospensioni?}, ...} a [{num,name,lat,lng,sospensioni},
// ...] ordinato per numero. Le voci malformate si scartano: una riga sbagliata
// non deve togliere la mappa a tutti.
export function postazioniDaNodo(raw){
  if(!raw||typeof raw!=="object")return [];
  return Object.keys(raw).map(function(k){
    const v=raw[k]||{};
    const num=parseInt(k,10);
    const lat=Number(v.lat),lng=Number(v.lng);
    if(!(num>0)||typeof v.name!=="string"||!v.name||!isFinite(lat)||!isFinite(lng))return null;
    return {num:num,name:v.name,lat:lat,lng:lng,sospensioni:_sospensioniDaNodo(v.sospensioni)};
  }).filter(Boolean).sort(function(a,b){return a.num-b.num;});
}
function _sospensioniDaNodo(raw){
  if(!raw||typeof raw!=="object")return [];
  return Object.keys(raw).map(function(id){
    const p=raw[id]||{};
    if(typeof p.dal!=="string"||!p.dal)return null;
    return {id:id,dal:p.dal,al:(typeof p.al==="string"&&p.al)?p.al:null};
  }).filter(Boolean).sort(function(a,b){return a.dal<b.dal?-1:1;});
}

// Una postazione chiusa per un periodo non si cancella: si sospende. Cosi'
// bandiere, note, tablet e turni restano legati al suo numero e tornano tali e
// quali alla riapertura. Periodo senza fine = sospesa finche' l'admin non la
// riattiva.
export function sospesaIl(postazione,data){
  const periodi=(postazione&&postazione.sospensioni)||[];
  return periodi.some(function(p){
    if(!p.dal||data<p.dal)return false;
    if(p.al&&data>p.al)return false;
    return true;
  });
}
// Periodo di attivazione del servizio: {inizio:"AAAA-MM-GG", fine:"AAAA-MM-GG",
// messaggio?}. Fuori dal periodo la home mostra il banner di fine stagione e
// il servizio risulta non attivo. Senza periodo impostato la stagione e'
// sempre aperta: e' il comportamento di prima che il periodo esistesse.
export let stagioneData=null;
try{stagioneData=JSON.parse(localStorage.getItem("fb_stagione")||"null");}catch(e){}
export function inStagione(stagione,data){
  if(!stagione)return true;
  if(stagione.inizio&&data<stagione.inizio)return false;
  if(stagione.fine&&data>stagione.fine)return false;
  return true;
}

export function postazioniAttive(lista,data){
  return lista.filter(function(s){return !sospesaIl(s,data);});
}

// Chi e' in servizio oggi: nessuno fuori dal periodo di balneazione, altrimenti
// tutte tranne le sospese. Fuori stagione le postazioni non esistono per
// nessuno - niente segnaposti sulla mappa, niente zone da scegliere, niente
// postazione piu' vicina: sulla spiaggia non c'e' nessuno, e mostrarle
// lascerebbe credere il contrario.
export function postazioniInServizio(lista,stagione,data){
  if(!inStagione(stagione,data))return [];
  return postazioniAttive(lista,data);
}

function _applicaPostazioni(lista){
  const copia=lista.slice();
  POSTAZIONI.length=0;
  copia.forEach(function(s){POSTAZIONI.push(s);});
  STATIONS.length=0;
  postazioniInServizio(copia,stagioneData,romeNow().date).forEach(function(s){STATIONS.push(s);});
  ZONES.length=0;
  STATIONS.forEach(function(s){ZONES.push(`P.${s.num} \u2013 ${s.name}`);});
  ZONES.push("Spiaggia libera / Area non concessionata");
}
(function(){
  var cache=null;
  try{cache=postazioniDaNodo(JSON.parse(localStorage.getItem("fb_postazioni")||"null"));}catch(e){}
  if(cache&&cache.length){_applicaPostazioni(cache);postazioniDaDb=true;}
  else _applicaPostazioni(_STATIONS_FILE);
})();

export const TYPES={
  emergenza:{label:"Emergenza",sub:["Annegamento / soccorso","Persona dispersa","Infortunio","Malore in spiaggia"]},
  pericolo: {label:"Pericolo", sub:["Vento Forte","Correnti pericolose","Mare molto mosso","Cane libero senza padrone","Oggetti pericolosi in acqua o spiaggia"]},

};

export let suppressHistory=false;

// Lunghezza massima di una nota di postazione: le regole del database
// (stationNotes) accettano meno di 500 caratteri.
const NOTA_MAX=500;

// Modal globale per inserimento note — non distrutto dal re-render
export function _openNoteModal(stationNum, stationName, existingNote){
  var existing=document.getElementById("_noteModal");
  if(existing)existing.remove();
  var overlay=document.createElement("div");
  overlay.className="note-modal-overlay";
  overlay.id="_noteModal";
  var modal=document.createElement("div");
  modal.className="note-modal";
  modal.innerHTML='<h3>\u26a0\ufe0f Nota pericolo &mdash; P.'+_escapeHtml(stationNum)+'</h3>'
    +'<p>'+_escapeHtml(stationName||"")+'</p>';
  var ta=document.createElement("textarea");
  ta.placeholder="Es: Secca pericolosa, corrente laterale...";
  ta.value=existingNote||"";
  ta.maxLength=NOTA_MAX-1;
  modal.appendChild(ta);
  var btns=document.createElement("div");
  btns.className="note-modal-btns";
  var cancelBtn=document.createElement("button");
  cancelBtn.textContent="Annulla";
  cancelBtn.style.cssText="padding:12px;border-radius:var(--radius);border:1px solid var(--border2);background:var(--bg2);font-size:14px;cursor:pointer";
  cancelBtn.addEventListener("click",function(){overlay.remove();});
  var saveBtn=document.createElement("button");
  saveBtn.style.cssText="padding:12px;border-radius:var(--radius);border:none;background:#1a1a1a;color:white;font-size:14px;font-weight:700;cursor:pointer";
  saveBtn.textContent="Salva nota";
  saveBtn.addEventListener("click",function(){
    var txt=ta.value.trim();
    if(!txt){alert("Scrivi una nota prima di salvare.");return;}
    if(txt.length>=NOTA_MAX){alert("La nota è troppo lunga: massimo "+(NOTA_MAX-1)+" caratteri.");return;}
    stationNotesData[String(stationNum)]=txt; // aggiorna locale immediatamente
    // Scrivi SOLO questa nota. Senza il catch un rifiuto del database restava
    // muto: la nota compariva salvata qui e non arrivava a nessun altro.
    stationNotesRef.child(String(stationNum)).set(txt).catch(function(e){
      // Il valore vero lo rimette l'ascolto su stationNotes: l'SDK annulla
      // la scrittura rifiutata e lo richiama con il dato del server.
      alert("Nota NON salvata: "+((e&&e.message)||e));
    });
    try{var _sn=JSON.parse(localStorage.getItem("fb_stationNotes")||"{}");_sn[String(stationNum)]=txt;localStorage.setItem("fb_stationNotes",JSON.stringify(_sn));}catch(e){}
    overlay.remove();
    refreshMarkers();
    if(currentScreen==="home")renderPage();
    if(currentScreen==="dashboard"&&window.activeDashTab==="note")ridisegnaQuandoPuoi(renderPage);
  });
  btns.appendChild(cancelBtn);
  btns.appendChild(saveBtn);
  modal.appendChild(btns);
  overlay.appendChild(modal);
  overlay.addEventListener("click",function(e){if(e.target===overlay)overlay.remove();});
  document.body.appendChild(overlay);
  setTimeout(function(){ta.focus();},80);
}

export function _openAnnegamentoAlert(){
  var existing=document.getElementById("_annModal");
  if(existing)existing.remove();
  var overlay=document.createElement("div");
  overlay.className="ann-overlay";
  overlay.id="_annModal";
  var modal=document.createElement("div");
  modal.className="ann-modal";
  modal.innerHTML=
    '<div style="font-size:48px;margin-bottom:12px">\uD83D\uDEA8</div>'
    +'<h2>VAI SUBITO DAL BAGNINO PI\u00d9 VICINO!!!</h2>';
  var callBtn=document.createElement("a");
  callBtn.href="tel:+393284769641";
  callBtn.className="ann-call";
  callBtn.innerHTML="\uD83D\uDCDE CHIAMA OMNIA";
  callBtn.addEventListener("click",function(){setTimeout(function(){overlay.remove();},300);});
  var closeBtn=document.createElement("button");
  closeBtn.className="ann-close";
  closeBtn.textContent="Chiudi";
  closeBtn.addEventListener("click",function(){overlay.remove();});
  modal.appendChild(callBtn);
  modal.appendChild(closeBtn);
  overlay.appendChild(modal);
  overlay.addEventListener("click",function(e){if(e.target===overlay)overlay.remove();});
  document.body.appendChild(overlay);
}

export function _refreshNotePanel(){
  // Aggiorna solo i dot e badge senza toccare eventuali modal aperti
  var panel=document.getElementById("_notePanelRows");
  if(!panel)return;
  STATIONS.forEach(function(s){
    var dot=document.getElementById("_noteDot_"+s.num);
    var badge=document.getElementById("_noteBadge_"+s.num);
    var addBtn=document.getElementById("_noteAddBtn_"+s.num);
    var delBtn=document.getElementById("_noteDelBtn_"+s.num);
    var permNote=PERMANENT_STATION_NOTES[String(s.num)];
    var note=stationNotesData[String(s.num)];
    if(dot)dot.style.background=note?"#1a1a1a":FLAG_COLORS[flagsData[s.num]||"verde"];
    if(badge){badge.textContent=note?String(note).substring(0,40)+(note.length>40?"...":""):"";
      badge.style.display=note?"inline-block":"none";}
    if(addBtn)addBtn.style.display=note?"none":"inline-block";
    if(delBtn)delBtn.style.display=note?"inline-block":"none";
  });
}

export let currentScreen="home";
export let stationMode=null;

// L'APK di postazione carica il sito con ?app=postazione. Un tablet in
// dotazione a una postazione non e' un telefono qualunque: non deve mai
// mostrare l'app pubblica - niente mappa, niente segnalazioni del bagnante,
// niente login operatori. Prima dell'attivazione mostra solo la richiesta di
// abilitazione, dopo soltanto il pannello di postazione. Il flag vale per la
// sessione anche se un giro di navigazione perdesse il parametro dall'URL.
// Vero solo dentro l'APK: fuori (browser, PWA) il ponte nativo non esiste.
export const IS_NATIVE_APP=(function(){
  try{
    return !!(window.Capacitor&&typeof window.Capacitor.isNativePlatform==="function"&&window.Capacitor.isNativePlatform());
  }catch(e){return false;}
})();

export const STATION_APP=(function(){
  try{
    if(window.__OMNIA_STATION_APP__===true)return true;
    if(new URLSearchParams(location.search).get("app")==="postazione"){
      try{sessionStorage.setItem("omnia_station_app","1");}catch(e){}
      return true;
    }
    return sessionStorage.getItem("omnia_station_app")==="1";
  }catch(e){return false;}
})();

// Il foglio di stile si aggancia a questa classe per dare al pannello tutta la
// larghezza dello schermo e togliere il pie di pagina, che su un apparato di
// servizio non ha destinatario. Va messa QUI e non piu' in alto: STATION_APP
// non esiste ancora prima di questo punto, e un riferimento anticipato
// falliva in silenzio dentro un try/catch, lasciando il pannello incolonnato
// come su un telefono.
if(STATION_APP&&document.body)document.body.classList.add("postazione");
export var _savedAuth=false;try{_savedAuth=localStorage.getItem("omnia_op_auth")==="1";}catch(e){}
window.currentRole=_savedAuth?"operator":null;
if(_savedAuth)_sentrySetTag("role","operator");
if(_savedAuth){if(window._requestNotifPermission)setTimeout(function(){try{_requestNotifPermission();}catch(e){}},500);}
if(_savedAuth){setTimeout(function(){enableOperatorPush().catch(console.error);},1200);}
// Se già autenticato, rimanda alla dashboard dopo init variabili

window.onpopstate=function(event){
  suppressHistory=true;
  currentScreen=(event.state&&event.state.screen)?event.state.screen:"home";
  render(currentScreen);
  suppressHistory=false;
};
window.activeFilter="aperte";
window.activeStation=null;
window.activeDashTab="segnalazioni";
window._stationChatOpen=false;
window.isAdmin=false;
window.userRole=null;
window.mapObj=null;
window.mapMarkers=[];
export let userMarker=null;
window.locamareMarker=null;
export let nearestStation=null,nearestDist=null;
window.fbReady=false;
window.newReportCount=0;
window.reportsData={};        // segnalazioni COMPLETE (solo utenti autenticati)
window.reportsPublicData={};  // copia ripulita per la mappa dei visitatori pubblici
export let flagsData={},stationNotesData={},stationDevicesData={};
window.meteoData=null;
window.meteoLoading=false;
window.meteoError="";
window.meteoLastFetch=0;
export const DAE_POINTS=[
  {name:"DAE Palazzo del Mare",lat:42.66946,lng:14.02375,avail:"\uD83D\uDFE2 Disponibile sempre — area pubblica"},
  {name:"DAE Lido La Paranzella",lat:42.67685,lng:14.01753,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Pineta della Stazione",lat:42.67823,lng:14.01595,avail:"\uD83D\uDFE2 Disponibile sempre — area pubblica"},
  {name:"DAE Lido Azzurra",lat:42.68292,lng:14.01305,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Lido Lauretta",lat:42.6821083,lng:14.0138762,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Circolo Velico Roseto \u2018Azzurra\u2019",lat:42.68371300961265,lng:14.01269821440046,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Marisella Beach",lat:42.67985958963062,lng:14.015282689815031,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Camping Surabaja",lat:42.6991711,lng:13.9995760,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Lido Aragosta",lat:42.68732,lng:14.00986,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Camping Nino",lat:42.72520,lng:13.98673,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Piscina Comunale",lat:42.662819177556976,lng:14.024564011122939,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Marina Portorose",lat:42.65608600443248,lng:14.035242756582138,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Stadio F. Dell'Olmo",lat:42.66077666015441,lng:14.023894393468256,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Palasport \"Palamaggetti\"",lat:42.66403739190729,lng:14.021786505098797,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Campo Sportivo Patrizi",lat:42.66543467452833,lng:14.022759241487085,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Caserma P.M. Carabinieri",lat:42.66927068547406,lng:14.020179243873345,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Biblioteca Comunale",lat:42.67465964197287,lng:14.015204520771245,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Piazza Dante",lat:42.6779620311171,lng:14.01313855322865,avail:"\uD83D\uDFE2 Disponibile sempre — area pubblica"},
  {name:"DAE Municipio",lat:42.67980800645777,lng:14.01138374685731,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Palestra Scuola D'Annunzio",lat:42.68092052485413,lng:14.009747107159825,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Palestra Comunale C. Spiaggia",lat:42.725137403043696,lng:13.979321332221287,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Impianto Sportivo Silvino D'Ascanio Cologna Spiaggia",lat:42.7264785549411,lng:13.970143208634301,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Stadio Comunale Cologna Paese",lat:42.692374913751216,lng:13.95068608107302,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
  {name:"DAE Campo Sportivo S. Lucia",lat:42.64889647136678,lng:13.976121201716504,avail:"\uD83D\uDFE1 Disponibile durante gli orari di apertura della struttura"},
];
window.daeMarkers=[];
// Boe cantiere Ordinanza 23/2026 — Realizzazione/Ripristino Scogliere
export var boeCantiereMarkers=[];
export const BOE_CANTIERE_23_2026=[
  {area:"AREA 1",pres:"13-26-TA",boa:1,lat:42.6655,lng:14.0323},
  {area:"AREA 1",pres:"13-26-TA",boa:2,lat:42.6594,lng:14.0376},
  {area:"AREA 2",pres:"16-26-TA",boa:1,lat:42.7090,lng:14.0012},
  {area:"AREA 2",pres:"16-26-TA",boa:2,lat:42.6962,lng:14.0090},
  {area:"AREA 3",pres:"15-26-TA",boa:1,lat:42.7331,lng:13.9867},
  {area:"AREA 3",pres:"15-26-TA",boa:2,lat:42.7204,lng:13.9938},
];
export const CC_POINT={name:"Carabinieri - Comando Stazione di Roseto degli Abruzzi",lat:42.6690839,lng:14.0202191};
export const PL_POINT={name:"Polizia Locale - Roseto degli Abruzzi",lat:42.66890816262959,lng:14.020188423768815};
export const COMUNE_POINT={name:"Comune di Roseto degli Abruzzi",lat:42.6796819,lng:14.0110622};
export const IAT_POINT={name:"IAT Roseto degli Abruzzi",lat:42.6775099,lng:14.0139231};
window.iatMarker=null;
window.comuneMarker=null;
window.rosetanaMarker=null;
window.portoroseMarker=null;
export const PORTOROSE_POINT={name:"Porto Marina Portorose",lat:42.6565304172608,lng:14.035017344909056};

export const ZONE_VIETATE=[
  {
    name:"Zona vietata — Foce Fiume Tordino",
    latlngs:[
      [42.74011111111111,13.98053055555556],
      [42.73835833333334,13.98111388888889],
      [42.73894026756044,13.98471909490045],
      [42.74090363248578,13.98410427675384]
    ],
    desc:"Acque non adibite alla balneazione — area ufficiale foce Fiume Tordino."
  },
  {
    name:"Zona vietata — Foce Fiume Vomano",
    latlngs:[
      [42.65720000000000,14.03630000000000],
      [42.65477222222222,14.03790833333333],
      [42.65582173682781,14.04131048524463],
      [42.65842631760071,14.03956013632299]
    ],
    desc:"Acque non adibite alla balneazione — area ufficiale foce Fiume Vomano."
  }
];
window.zoneVietateMarkers=[];
export const ROSETANA_POINT={name:"A.S.D. Rosetana Nuoto",lat:42.662512393390266,lng:14.024429076819649};
window.ccMarker=null;
window.plMarker=null;
window.finanzaMarker=null;
window.guardiaMedicaMarker=null;
window.vvfMarker=null;
export const VVF_POINT={lat:42.660998759620824,lng:14.026752032971247};
export const FINANZA_POINT={name:"Guardia di Finanza - Comando Tenenza Roseto degli Abruzzi",lat: 42.6623998529502,lng: 14.027125530549077};
export const GM_POINT={name:"Guardia Medica - Roseto degli Abruzzi",lat: 42.68070522681696,lng: 14.00866337714191};
export const SPECIAL_POINTS = [
  GM_POINT,
  FINANZA_POINT,
  CC_POINT,
  COMUNE_POINT,
  IAT_POINT
];
  
window.prevReportKeys=new Set();
window._reportsPrimed=false; // true dopo il primo snapshot del listener /reports (vedi _onReportsSnapshot)
export var _alertInterval=null;
export var _alertCtx=null;
export var _alertBanner=null;
export var _alertReportKey=null;


export const METEO_POINT={lat:42.68657,lng:14.01179,name:"Roseto degli Abruzzi"};
export function _purgeExpiredChildPhotos(){
  try{
    Object.keys(window.reportsData||{}).forEach(function(k){
      var r=window.reportsData[k];
      if(r&&r.childCase&&r.photo&&r.childResolvedAt){
        if(Date.now()-new Date(r.childResolvedAt).getTime()>CHILD_PHOTO_TTL_MS){
          reportsRef.child(k).update({photo:null});
        }
      }
    });
  }catch(e){}
}
// Avanzamento automatico dei timer dei casi minore aperti nella dashboard
setInterval(function(){
  if(currentScreen!=="dashboard"||window.currentRole!=="operator")return;
  if((window.activeDashTab||"segnalazioni")!=="segnalazioni")return; // i cronometri stanno solo li'
  var hasOpenChild=Object.values(window.reportsData||{}).some(function(r){return r&&r.childCase&&r.status==="aperta";});
  if(hasOpenChild)ridisegnaQuandoPuoi(renderPage);
},30000);
// Chi ascolta cosa, e non e' un dettaglio tecnico: il nome del bagnino lo
// vedono solo il centro operativo e il coordinatore. Una postazione legge una
// riga sola, la propria - il nome di chi e' in servizio due chilometri piu' in
// la' non la riguarda, e le regole del database non glielo lasciano leggere
// nemmeno se qualcuno cambiasse questo file.
//
// Su window come window.reportsData: e' un dato che le schermate leggono, non
// un pezzo di logica condivisa fra moduli.
var _turniAscolto=null;
// ---- Un rifiuto del database non deve piu' essere muto ----
//
// Le regole possono dire di no a una lettura - per esempio a un dispositivo il
// cui token ha perso il claim "station". Senza una callback d'errore l'SDK di
// Firebase si limita a un console.warn, e Sentry raccoglie solo i console.error:
// il dispositivo resta zitto, e da fuori sembra soltanto che non arrivi niente.
//
// E' successo davvero: chat vuota e invio bloccato su un telefono, e in Sentry
// nemmeno una riga in quattordici giorni. Il silenzio non voleva dire che il
// dispositivo stesse bene, voleva dire che nessuno stava ascoltando.
//
// I tag "role" e "station" li mette gia' _activateStationMode, quindi in Sentry
// l'errore arriva con scritto sopra di quale postazione si tratta.
function _rifiutoLettura(nome){
  return function(e){
    const testo="Lettura rifiutata dal database ("+nome+"): "+((e&&e.message)||e);
    // Un rifiuto ATTESO non e' un guasto. Gli ascolti partono per tutti, anche
    // sull'app pubblica, e a chi non ha un ruolo il database dice giustamente
    // di no: era cosi' anche prima, in silenzio. Segnalarli tutti come errori
    // ha riempito Sentry di quattro righe per ogni bagnante che apriva la
    // pagina - un rumore che avrebbe sepolto proprio i guasti veri che questa
    // callback esiste per far vedere.
    //
    // Si alza la voce solo quando l'accesso ci si aspettava di averlo: un
    // dispositivo di postazione, o chi ha fatto l'accesso come operatore.
    // Li' un permission_denied e' un guasto, ed e' esattamente il caso da
    // scoprire.
    const dovrebbeAvereAccesso = !!stationMode
      || window.userRole === "admin"
      || window.userRole === "coordinator"
      || window.currentRole === "operator";
    if(dovrebbeAvereAccesso) console.error(testo);
    else console.warn(testo);
  };
}

// Registra un ascolto dandogli sempre la callback d'errore. Si passa di qui
// invece di scrivere .on("value", ...) a mano, cosi' non si puo' dimenticare:
// erano dieci ascolti, e tutti e dieci erano muti.
export function _ascolta(ref,nome,callback){
  ref.on("value",callback,_rifiutoLettura(nome));
}

export function _ascoltaTurni(){
  var percorso=stationMode
    ? "postazioni/"+String(stationMode)
    : ((window.userRole==="admin"||window.userRole==="coordinator") ? "" : null);
  if(percorso===null||_turniAscolto===percorso)return;
  _turniAscolto=percorso;
  var ref=percorso?turniOggiRef.child(percorso):turniOggiRef;
  _ascolta(ref,"turni",function(snap){
    var v=snap.val()||null;
    // Il tablet riceve solo la propria riga: la si incarta nella stessa forma
    // che vede il centro operativo, cosi' chi legge non deve sapere da quale
    // dei due punti di vista sta guardando.
    window.turniOggiData=(stationMode&&v)
      ? {data:v.data||null,postazioni:_unaRiga(String(stationMode),v)}
      : v;
    if(currentScreen==="station")ridisegnaQuandoPuoi(renderPage);
    if(currentScreen==="dashboard")ridisegnaQuandoPuoi(renderPage);
  },function(){ /* non autorizzato o offline: nessun nome, il resto funziona */ });
}
function _unaRiga(num,v){var o={};o[num]=v;return o;}

_ascolta(stationNotesRef,"note di postazione",function(snap){
  var raw=snap.val()||{};
  stationNotesData={};
  Object.keys(raw).forEach(function(k){stationNotesData[k]=raw[k];});
  try{localStorage.setItem("fb_stationNotes",JSON.stringify(raw));}catch(e){}
  refreshMarkers();
  if(currentScreen==="home")renderPage();
  if(currentScreen==="station")ridisegnaQuandoPuoi(renderPage);
  // Note tab: no auto-rerender to avoid losing keyboard/input
  if(currentScreen==="dashboard"&&window.activeDashTab==="note")_refreshNotePanel();
});

// Ultimo /flags ricevuto: serve a ricalcolare flagsData quando cambia
// l'elenco delle postazioni senza che cambino le bandiere.
var _ultimeBandiere={};
function _ricalcolaBandiere(){
  flagsData={};
  STATIONS.forEach(s=>{flagsData[s.num]=_ultimeBandiere[String(s.num)]||_ultimeBandiere[s.num]||"verde";});
}
_ascolta(flagsRef,"bandiere",snap=>{
  _ultimeBandiere=snap.val()||{};
  _ricalcolaBandiere();
  refreshMarkers();
  renderMapLegend();
  if(currentScreen==="home")renderPage();
  if(currentScreen==="station")ridisegnaQuandoPuoi(renderPage);
  if(currentScreen==="dashboard"&&window.activeDashTab==="bandiere")ridisegnaQuandoPuoi(renderPage);
});

_ascolta(postazioniRef,"postazioni",function(snap){
  var raw=snap.val();
  var lista=postazioniDaNodo(raw);
  postazioniDaDb=lista.length>0;
  _applicaPostazioni(postazioniDaDb?lista:_STATIONS_FILE);
  try{
    if(postazioniDaDb)localStorage.setItem("fb_postazioni",JSON.stringify(raw));
    else localStorage.removeItem("fb_postazioni");
  }catch(e){}
  _ricalcolaBandiere();
  refreshMarkers();
  renderMapLegend();
  if(currentScreen==="home"||currentScreen==="station")ridisegnaQuandoPuoi(renderPage);
  // Sul tab Postazioni ci pensa il pannello stesso: ridisegnarlo qui
  // butterebbe via una modifica a meta'.
  if(currentScreen==="dashboard"&&window.activeDashTab!=="postazioni")ridisegnaQuandoPuoi(renderPage);
});

// Una sospensione che inizia o finisce stanotte deve valere domattina anche
// sugli apparecchi che nessuno spegne mai - i tablet di postazione restano
// accesi per settimane, e l'elenco lo calcola la data di oggi. Ogni dieci
// minuti si guarda se la giornata e' cambiata, e in quel caso si rifa' il
// conto delle postazioni in servizio (e si ridisegna: cambia anche il banner
// di fine stagione, che dipende dalla stessa data).
var _giornoCorrente=romeNow().date;
setInterval(function(){
  var oggi=romeNow().date;
  if(oggi===_giornoCorrente)return;
  _giornoCorrente=oggi;
  _applicaPostazioni(POSTAZIONI);
  _ricalcolaBandiere();
  refreshMarkers();
  renderMapLegend();
  renderPage();
},10*60*1000);

_ascolta(stagioneRef,"stagione",function(snap){
  stagioneData=snap.val()||null;
  try{
    if(stagioneData)localStorage.setItem("fb_stagione",JSON.stringify(stagioneData));
    else localStorage.removeItem("fb_stagione");
  }catch(e){}
  // Il periodo decide anche chi e' in servizio: cambiarlo dal pannello admin
  // fa sparire (o ricomparire) le postazioni senza ricaricare niente.
  _applicaPostazioni(POSTAZIONI);
  _ricalcolaBandiere();
  refreshMarkers();
  renderMapLegend();
  if(currentScreen==="dashboard"&&window.activeDashTab==="postazioni")return;
  renderPage();
});

// Il riferimento delle segnalazioni ascoltato adesso: /reports per gli
// operatori, reportsPostazione/<numero> per un tablet.
var _segnalazioniAscolto=null;

// Segnalazioni COMPLETE (con dati personali): leggibili solo da operatori/
// postazioni autenticati (vedi database.rules.json). Il listener /reports e'
// percio' attaccato/staccato in base allo stato di autenticazione, dentro
// onAuthStateChanged piu' sotto — NON qui a livello globale, altrimenti per un
// visitatore pubblico fallirebbe con permission_denied.
function _onReportsSnapshot(snap){
  const snapData=snap.val()||{};
  const newKeys=new Set(Object.keys(snapData));
  // Conta i "nuovi" arrivi solo DOPO il primo snapshot di questo listener,
  // altrimenti al primo caricamento tutte le segnalazioni gia' aperte
  // verrebbero contate come nuove (la copia pubblica puo' aver gia' messo
  // window.fbReady a true prima, quindi non ci si puo' basare su quello).
  if(window._reportsPrimed&&window.currentRole==="operator"){
    let added=0;
    newKeys.forEach(k=>{if(!window.prevReportKeys.has(k)&&snapData[k]&&snapData[k].status==="aperta")added++;});
    if(added>0)window.newReportCount+=added;
  }
  window.prevReportKeys=newKeys;
  window._reportsPrimed=true;
  window.reportsData=snapData;
  window.fbReady=true;
  if(window.currentRole==="operator"){
    _purgeExpiredChildPhotos();
    renderHeader();
    // Controlla SEMPRE se c'è un'emergenza/pericolo aperto e fa partire l'allarme:
    // così suona anche se l'operatore è entrato DOPO la creazione della segnalazione
    // (non dipende dal rilevarla come "appena aggiunta").
    _checkForActiveAlerts();
  }
  refreshMarkers();
  if(currentScreen==="dashboard")ridisegnaQuandoPuoi(renderPage);
  if(currentScreen==="home")renderPage();
  if(currentScreen==="station")ridisegnaQuandoPuoi(renderPage);
  // Anche l'elenco della postazione: e' li' che si chiudono le segnalazioni, e
  // una scheda appena chiusa (da qui o dal centro operativo) deve sparire da
  // sola invece di restare a dire "aperta".
  if(currentScreen==="segnalazioni-aperte")renderPage();
  renderHeader();
}

// Copia pubblica ripulita (solo type/zone/status): SEMPRE leggibile, alimenta
// la mappa dei visitatori non autenticati. Per operatore/postazione la mappa
// usa invece i dati completi di window.reportsData (vedi map.js).
_ascolta(reportsPublicRef,"segnalazioni pubbliche",function(snap){
  window.reportsPublicData=snap.val()||{};
  window.fbReady=true;
  refreshMarkers();
  if(currentScreen==="home")renderPage();
});

export let chatMessages={};
var _seenChatIds=null; // null finche' non arriva il primo snapshot: evita di "riprodurre" tutto lo storico al caricamento
function _onChat(snap){
  const val=snap.val()||{};
  const ids=Object.keys(val);
  if(_seenChatIds===null){
    _seenChatIds=new Set(ids);
  }else{
    ids.forEach(function(id){
      if(_seenChatIds.has(id))return;
      _seenChatIds.add(id);
      const m=val[id];
      // Walkie-talkie: un nuovo messaggio vocale non mio si riproduce da
      // solo (vedi _onIncomingChatAudio in chat.js) - ma solo se non e'
      // il mio stesso messaggio appena inviato (deviceId, non l'autorLabel,
      // che due persone potrebbero condividere) e solo se e' indirizzato a
      // me: un vocale mandato da admin/coordinatore a una sola postazione
      // (campo "to") non deve partire da solo sugli altri dispositivi,
      // nemmeno su quello di chi lo vede comunque in elenco.
      if(m&&m.type==="audio"&&m.deviceId!==_chatDeviceId()&&_chatMsgAddressedToMe(m))_onIncomingChatAudio(m,id);
    });
  }
  chatMessages=val;
  // Ridisegna solo se la chat e' davvero la schermata visibile in questo
  // momento (tab "chat" in dashboard, o pannello chat aperto in postazione):
  // stesso schema degli altri listener qui sopra, per non ridisegnare pagine
  // che non c'entrano ad ogni nuovo messaggio.
  const chatVisible=(currentScreen==="dashboard"&&window.activeDashTab==="chat")
    ||(currentScreen==="station"&&window._stationChatOpen);
  // Prima si prova ad aggiornare la sola lista: ridisegnare tutta la pagina
  // ricostruirebbe anche i lettori audio, interrompendo un vocale in ascolto.
  // renderPage() resta come ripiego, se la chat non e' quella a schermo.
  if(chatVisible&&!aggiornaListaChat())ridisegnaQuandoPuoi(renderPage);
}

// Ogni sera (vedi resetChatSerale in functions/index.js) la chat riparte
// pulita: i messaggi restano tutti nello storico (non vengono cancellati),
// ma di default se ne mostrano solo quelli successivi a questo momento.
export const chatResetAtRef=_realDb.ref("chat/resetAt");
export let chatResetAt=0;
function _onChatResetAt(snap){
  chatResetAt=snap.val()||0;
  const chatVisible=(currentScreen==="dashboard"&&window.activeDashTab==="chat")
    ||(currentScreen==="station"&&window._stationChatOpen);
  if(chatVisible&&!aggiornaListaChat())ridisegnaQuandoPuoi(renderPage);
}

// Chat esterna (solo testo): stesso schema della chat con le postazioni,
// ma reset alle 23:59 invece che alle 20:00 (vedi resetChatEsternaSerale).
export let chatEsternaMessages={};
function _onChatEsterna(snap){
  chatEsternaMessages=snap.val()||{};
  if(currentScreen==="dashboard"&&window.activeDashTab==="chatEsterna"&&!aggiornaListaChat())ridisegnaQuandoPuoi(renderPage);
}
export const chatEsternaResetAtRef=_realDb.ref("chatEsterna/resetAt");
export let chatEsternaResetAt=0;
function _onChatEsternaResetAt(snap){
  chatEsternaResetAt=snap.val()||0;
  if(currentScreen==="dashboard"&&window.activeDashTab==="chatEsterna"&&!aggiornaListaChat())ridisegnaQuandoPuoi(renderPage);
}

// Le chat si ascoltano quando si sa chi siamo, non al caricamento della pagina.
//
// Prima gli ascolti partivano subito: senza una sessione il database rispondeva
// di no, e un ascolto rifiutato e' finito, non riprova da solo dopo l'accesso.
// Un tablet appena attivato o un coordinatore appena entrato avevano la chat
// vuota e la radio muta finche' qualcuno non ricaricava la pagina.
export function _chatPerRuolo(ruolo){
  return {
    interna:["station","admin","coordinator"].indexOf(ruolo)>=0,
    esterna:["admin","coordinator","cp","forze_ordine"].indexOf(ruolo)>=0
  };
}
var _chatAscolti=[],_chatRuolo=null;
function _ascoltaChat(ruolo){
  if(ruolo===_chatRuolo)return;
  _chatAscolti.forEach(function(ref){ref.off();});
  _chatAscolti=[];_chatRuolo=ruolo;
  chatMessages={};chatEsternaMessages={};_seenChatIds=null;
  var apre=function(ref,nome,cb){_chatAscolti.push(ref);_ascolta(ref,nome,cb);};
  var quali=_chatPerRuolo(ruolo);
  if(quali.interna){
    apre(chatRef.limitToLast(200),"chat",_onChat);
    apre(chatResetAtRef,"azzeramento chat",_onChatResetAt);
  }
  if(quali.esterna){
    apre(chatEsternaRef.limitToLast(200),"chat esterna",_onChatEsterna);
    apre(chatEsternaResetAtRef,"azzeramento chat esterna",_onChatEsternaResetAt);
  }
}

// Valida sessione Firebase Auth in background al caricamento
// Se il token è scaduto o il localStorage è stato manipolato, revoca l'accesso
(function(){
  try{
    var _ao=_getAuth();
    if(_ao){
      _ao.onAuthStateChanged(function(user){
        if(!user&&window.currentRole==="operator"){
          // Nessuna sessione Firebase valida: localStorage non attendibile
          window.currentRole=null;
          try{localStorage.removeItem("omnia_op_auth");}catch(e){}
          console.warn("Sessione operatore non valida: accesso revocato");
          if(currentScreen==="dashboard")render("home");
          else renderHeader();
        }
        // Le segnalazioni COMPLETE (/reports, con dati personali) e l'elenco
        // dispositivi (stationDevices) sono leggibili solo con sessione valida:
        // ci si iscrive qui, mai per i visitatori pubblici (che usano la copia
        // ripulita /reportsPublic per la sola mappa).
        stationDevicesRef.off();
        if(_segnalazioniAscolto){_segnalazioniAscolto.off();_segnalazioniAscolto=null;}
        if(user){
          window._reportsPrimed=false; // nuova sessione: non contare come "nuove" le segnalazioni gia' aperte
          // Da dove leggere lo decide il claim, non stationMode: quando arriva
          // questa chiamata il pannello di postazione puo' non averlo ancora
          // impostato. Un tablet legge la copia della propria postazione, gli
          // operatori l'elenco completo (e l'elenco dei dispositivi, che a un
          // tablet le regole non danno comunque).
          user.getIdTokenResult().then(function(res){
            var a=_getAuth();
            if(!a||a.currentUser!==user)return; // nel frattempo la sessione e' cambiata
            var c=(res&&res.claims)||{};
            _ascoltaChat(c.role||null);
            if(c.role==="station"&&c.station){
              _segnalazioniAscolto=reportsPostazioneRef.child(String(c.station));
              _ascolta(_segnalazioniAscolto,"segnalazioni della postazione",_onReportsSnapshot);
              return;
            }
            _segnalazioniAscolto=reportsRef;
            _ascolta(reportsRef,"segnalazioni",_onReportsSnapshot);
            // L'elenco dei dispositivi contiene i codici con cui un tablet
            // ottiene l'accesso da postazione (getStationToken): chi li legge
            // puo' spacciarsi per qualunque postazione. Lo leggono solo admin
            // e coordinatore - gli unici con la scheda Dispositivi - e le
            // regole lo negano a tutti gli altri.
            if(c.role!=="admin"&&c.role!=="coordinator")return;
            _ascolta(stationDevicesRef,"dispositivi di postazione",function(snap){
              stationDevicesData=snap.val()||{};
              if(currentScreen==="dashboard"&&window.activeDashTab==="dispositivi")ridisegnaQuandoPuoi(renderPage);
            });
          }).catch(function(e){console.error("Lettura del ruolo non riuscita:",e);});
          // Ruolo vero: vive nel custom claim del token (role:"operator"/
          // "admin"/"coordinator"/"cp"/"forze_ordine"), non in una variabile
          // locale. Se e' assente l'account non e' stato creato dal pannello e
          // non ha accesso a niente - forceRefresh(true)
          // perché dopo una promozione/rimozione appena fatta il token in
          // cache potrebbe ancora avere il claim vecchio (dura fino a
          // un'ora altrimenti).
          user.getIdTokenResult(true).then(function(res){
            window.userRole=(res.claims&&res.claims.role)||null;
            window.isAdmin=window.userRole==="admin";
            _ascoltaChat(window.userRole);
            _ascoltaTurni();
            if(currentScreen==="dashboard")ridisegnaQuandoPuoi(renderPage);
          }).catch(function(){window.userRole=null;window.isAdmin=false;});
        }else{
          stationDevicesData={};
          _ascoltaChat(null);
          window.reportsData={};
          window._reportsPrimed=false;
          window.userRole=null;
          window.isAdmin=false;
          refreshMarkers(); // la mappa torna a usare la copia pubblica /reportsPublic
        }
      });
    }
  }catch(e){console.warn("onAuthStateChanged init error:",e);}
})();

export function onNewReport(){
  renderHeader();
  _checkForActiveAlerts();
  // La notifica push di sistema è ora inviata dalla Cloud Function (sendPushOnNewReport),
  // che funziona anche ad app chiusa e con il testo corretto. Qui NON generiamo più una
  // notifica locale, per evitare doppioni e messaggi datati. Resta solo l'allarme sonoro
  // gestito da _checkForActiveAlerts() quando l'app è in primo piano.
}

// DATA HELPERS
export function getReports(){
  return Object.entries(window.reportsData).map(([k,v])=>({...v,_key:k})).sort((a,b)=>b.id-a.id);
}
export function getFlags(){return{...flagsData};}
// L'etichetta della postazione non e' solo un titolo: e' la chiave con cui una
// segnalazione ritrova la propria postazione. Viene scritta dentro ogni
// segnalazione (campo "zone") e riconfrontata dal pannello e dall'elenco delle
// aperte. Finche' era ricalcolata in quattro file diversi bastava un trattino
// di differenza perche' una postazione smettesse di vedere le proprie.
export function zonaPostazione(num){
  const n=String((num===undefined||num===null)?(stationMode||""):num);
  const st=postazionePerNumero(n);
  return "P."+n+(st?" – "+st.name:"");
}
export function addReport(r){
  var newRef=reportsRef.push();
  return newRef.set(r).then(function(){return {key:newRef.key};});
}
export function resolveReport(key){
  if(_alertReportKey===key)_stopAlertSound();
  setTimeout(_checkForActiveAlerts,500);
  // Caso minore: alla chiusura azzera la foto (dato sensibile) e marca lo stato come "ricongiunto"
  var rep=window.reportsData&&window.reportsData[key];
  var upd={status:"risolta"};
  if(rep&&rep.childCase){
    upd.photo=null;
    upd.childResolvedAt=new Date().toISOString();
  }
  return reportsRef.child(key).update(upd);
}
// "L'ho vista": ferma la ripetizione dell'avviso senza chiudere niente.
//
// Sono due cose diverse e vanno tenute diverse: chiudere dice "e' finita",
// prendere in carico dice "me ne sto occupando io". Senza questa distinzione il
// telefono continuerebbe a suonare ogni minuto in tasca a chi sta gia'
// correndo sul posto - e chi impara a ignorare il telefono lo ignora anche la
// volta che arriva la sirena.
export function takeReport(key,chi){
  return reportsRef.child(key).child("presaInCarico").set({
    da:String(chi||"").slice(0,99),
    ts:new Date().toISOString()
  });
}
export function deleteReport(key){
  if(_alertReportKey===key)_stopAlertSound();
  setTimeout(_checkForActiveAlerts,500);
  return reportsRef.child(key).remove();
}
export function saveFlags(obj){
  const clean={};STATIONS.forEach(s=>{clean[String(s.num)]=obj[s.num]||"verde";});
  return flagsRef.set(clean);
}
export function setFlag(num,val){return flagsRef.child(String(num)).set(val);}

// UTILS
// Escaping HTML completo (& prima di tutti gli altri) per inserire testo utente
// dentro stringhe HTML costruite a mano (es. popup mappa) senza rischio XSS.
export function _escapeHtml(s){
  return String(s)
    .replace(/&/g,"&amp;")
    .replace(/</g,"&lt;")
    .replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;")
    .replace(/'/g,"&#39;");
}
export function fmt(iso){
  const d=new Date(iso);
  return d.toLocaleTimeString("it-IT",{hour:"2-digit",minute:"2-digit"})+" \u00b7 "+
         d.toLocaleDateString("it-IT",{day:"2-digit",month:"2-digit"});
}
export function fmtDist(m){return m<1000?m+"m":(m/1000).toFixed(1)+"km";}
export function resizeImg(file,cb){
  const i=new Image(),u=URL.createObjectURL(file);
  i.onload=()=>{
    const M=500;let w=i.width,h=i.height;
    if(w>M){h=Math.round(h*M/w);w=M;}
    const c=document.createElement("canvas");c.width=w;c.height=h;
    c.getContext("2d").drawImage(i,0,0,w,h);
    cb(c.toDataURL("image/jpeg",0.55));URL.revokeObjectURL(u);
  };i.src=u;
}
export function haversine(lat1,lng1,lat2,lng2){
  const R=6371000,dLat=(lat2-lat1)*Math.PI/180,dLng=(lng2-lng1)*Math.PI/180;
  const a=Math.sin(dLat/2)**2+Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLng/2)**2;
  return R*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
}
export function findNearest(lat,lng){
  let best=null,bestDist=Infinity;
  STATIONS.forEach(s=>{const d=haversine(lat,lng,s.lat,s.lng);if(d<bestDist){bestDist=d;best=s;}});
  // Nessuna postazione in servizio (tutte sospese, o fuori stagione): non
  // esiste una "piu' vicina", e una distanza infinita non si mostra a nessuno.
  if(!best)return{station:null,dist:null};
  return{station:best,dist:Math.round(bestDist)};
}
export function findNearestDAE(lat,lng){
  var best=null,bestDist=Infinity;
  DAE_POINTS.forEach(function(d){
    var dist=haversine(lat,lng,d.lat,d.lng);
    if(dist<bestDist){bestDist=dist;best=d;}
  });
  return{dae:best,dist:Math.round(bestDist)};
}
export var nearestDAE=null,nearestDAEDist=null;
window._gpsWatchId=null;
window._gpsError=false; // true se GPS negato o in timeout
window._refreshPending=false;
export var _userLat=null,_userLng=null,_userGpsAcc=null;

export function _checkServiceOrEmergency(callback){
  if(isServiceActive()){callback();return;}
  // Servizio non attivo: mostra popup con 112
  var overlay=document.createElement("div");
  overlay.style.cssText="position:fixed;inset:0;background:rgba(0,0,0,.7);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px";
  var box=document.createElement("div");
  box.style.cssText="background:#b91c1c;border-radius:16px;padding:28px 24px;max-width:320px;width:100%;text-align:center;box-shadow:0 8px 32px rgba(0,0,0,.4)";
  box.innerHTML=
    '<div style="font-size:48px;margin-bottom:12px">\uD83D\uDEA8</div>'
    +'<p style="font-size:17px;font-weight:900;color:white;margin-bottom:8px;letter-spacing:.02em">SERVIZIO NON ATTIVO</p>'
    +'<p style="font-size:13px;color:rgba(255,255,255,.85);margin-bottom:20px">Per emergenze chiama il 112</p>'
    +'<a href="tel:112" style="display:block;background:white;color:#b91c1c;font-size:20px;font-weight:900;padding:14px;border-radius:10px;text-decoration:none;margin-bottom:12px">\uD83D\uDCDE CHIAMA IL 112</a>'
    +'<button id="_svcPopupClose" style="background:rgba(255,255,255,.2);border:none;color:white;font-size:13px;padding:8px 18px;border-radius:8px;cursor:pointer">Annulla</button>';
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  document.getElementById("_svcPopupClose").addEventListener("click",function(){overlay.remove();});
  overlay.addEventListener("click",function(e){if(e.target===overlay)overlay.remove();});
}

// Ora e data correnti nel fuso orario di Roma (indipendente dal dispositivo)
export function romeNow(){
  try{
    var parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}).formatToParts(new Date());
    var o={};parts.forEach(function(p){o[p.type]=p.value;});
    return {h:parseInt(o.hour,10),m:parseInt(o.minute,10),date:o.year+"-"+o.month+"-"+o.day};
  }catch(e){
    var d=new Date();
    return {h:d.getHours(),m:d.getMinutes(),date:d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
  }
}
export function isStagioneAttiva(){return inStagione(stagioneData,romeNow().date);}
export function isServiceActive(){var h=romeNow().h;return isStagioneAttiva()&&h>=9&&h<19;}

// --- Bandiere automatiche: GESTITE LATO SERVER ---
// Il cambio automatico (tutte VERDI alle 09:00, tutte ROSSE alle 19:00, ora di Roma)
// è eseguito da un processo schedulato (GitHub Actions) che scrive direttamente su
// Firebase, INDIPENDENTEMENTE da qualsiasi dispositivo, cache o impostazione utente.
// Vedi il workflow ".github/workflows/bandiere.yml" nel repository.
// Il client si limita a LEGGERE e mostrare le bandiere; l'operatore può comunque
// modificarle manualmente durante la giornata dall'editor Bandiere.

export function playBeep(){
  try{
    const ctx=new(window.AudioContext||window.webkitAudioContext)();
    [880,1100].forEach((f,i)=>{
      const o=ctx.createOscillator(),g=ctx.createGain();
      o.connect(g);g.connect(ctx.destination);
      o.frequency.value=f;g.gain.value=0.25;
      o.start(ctx.currentTime+i*0.22);o.stop(ctx.currentTime+i*0.22+0.15);
    });
  }catch(e){}
}

export function _playAlertTone(type){
  try{
    if(!_alertCtx)_alertCtx=new(window.AudioContext||window.webkitAudioContext)();
    if(_alertCtx.state==="suspended")_alertCtx.resume();
    var freqs=type==="emergenza"?[880,1320,880,660]:[660,880,660];
    freqs.forEach(function(f,i){
      var o=_alertCtx.createOscillator(),g=_alertCtx.createGain();
      o.connect(g);g.connect(_alertCtx.destination);
      o.frequency.value=f;o.type=type==="emergenza"?"square":"triangle";
      g.gain.setValueAtTime(0.35,_alertCtx.currentTime+i*0.18);
      g.gain.exponentialRampToValueAtTime(0.001,_alertCtx.currentTime+i*0.18+0.15);
      o.start(_alertCtx.currentTime+i*0.18);o.stop(_alertCtx.currentTime+i*0.18+0.16);
    });
  }catch(e){}
}

// Vero quando sul dispositivo sta succedendo qualcosa che non va interrotta:
// un allarme che suona, una trasmissione radio in corso, un vocale in ascolto.
// La usa l'aggiornamento automatico per scegliere quando ricaricare.
export function _appOccupata(){
  try{
    if(_alertReportKey)return true;
    if(window._radioTransmitting)return true;
    if(document.getElementById("_chatIncomingPopup"))return true;
    if(window._anyPopupOpen)return true;
  }catch(e){}
  return false;
}

export function _stopAlertSound(){
  if(_alertInterval){clearInterval(_alertInterval);_alertInterval=null;}
  if(_alertBanner&&_alertBanner.parentNode){_alertBanner.parentNode.removeChild(_alertBanner);}
  _alertBanner=null;_alertReportKey=null;
}

export function _startAlertSound(report){
  if(_alertReportKey===report._key)return;
  _stopAlertSound();
  _alertReportKey=report._key;
  var type=report.type;
  // Resume AudioContext se sospeso (mobile)
  if(_alertCtx&&_alertCtx.state==="suspended")_alertCtx.resume().then(function(){_playAlertTone(type);});
  else _playAlertTone(type);
  _alertInterval=setInterval(function(){
    if(_alertCtx&&_alertCtx.state==="suspended")_alertCtx.resume().then(function(){_playAlertTone(type);});
    else _playAlertTone(type);
  },type==="emergenza"?4000:7000);
  var banner=document.createElement("div");
  banner.className="alert-banner "+type;banner.id="_alertBanner";
  var icon=type==="emergenza"?"\uD83D\uDEA8":"\u26A0\uFE0F";
  var label=type==="emergenza"?"EMERGENZA":"PERICOLO";
  // sub e zone arrivano da /reports, che chiunque puo' creare senza
  // autenticazione (vedi database.rules.json: ".write": "!data.exists() || ..."):
  // le regole ne limitano la lunghezza, non i caratteri. Senza escape questo
  // banner - che compare da solo su ogni dashboard operatore appena c'e' una
  // segnalazione aperta, senza che nessuno tocchi niente - eseguirebbe markup
  // scritto da un estraneo dentro la sessione di un operatore o dell'admin.
  banner.innerHTML='<span style="font-size:20px;flex-shrink:0">'+icon+'</span>'
    +'<span class="alert-banner-text">'+label+': '+_escapeHtml(report.sub||"")+' &mdash; '+_escapeHtml(report.zone||"")+'</span>';
  var stopBtn=document.createElement("button");stopBtn.className="alert-banner-btn";stopBtn.textContent="\u2714 Visto";
  stopBtn.addEventListener("click",function(e){e.stopPropagation();_stopAlertSound();});
  banner.appendChild(stopBtn);
  banner.addEventListener("click",function(){render("dashboard");});
  document.body.appendChild(banner);
  _alertBanner=banner;
}

export function _checkForActiveAlerts(){
  if(window.currentRole!=="operator")return;
  var open=getReports().filter(function(r){return r.status==="aperta";});
  var urgent=open.filter(function(r){return r.type==="emergenza"||r.type==="pericolo";});
  if(urgent.length===0){_stopAlertSound();return;}
  var top=urgent.find(function(r){return r.type==="emergenza";})||urgent[0];
  _startAlertSound(top);
}
export function sendWANotify(r){
  const em={emergenza:"\uD83D\uDEA8 EMERGENZA",pericolo:"\u26A0\uFE0F PERICOLO"};
  const photoNote=r.photo?"\n\uD83D\uDCF7 Foto allegata (visualizza in dashboard)":"";
  const gpsNote=r.gps?"\nPosizione: https://www.google.com/maps?q="+r.gps.lat.toFixed(6)+","+r.gps.lng.toFixed(6)+(r.gps.acc?" (~"+Math.round(r.gps.acc)+"m)":""):"";
  const txt=`${em[r.type]} \u2014 ${r.sub}\n\uD83D\uDCCD ${r.zone}\n${r.notes}${r.author?"\n\uD83D\uDC64 "+r.author:""}${r.phone?"\n\uD83D\uDCDE "+r.phone:""}${gpsNote}${photoNote}\n\uD83D\uDD50 ${fmt(r.ts)}\n\n\u2014 Omnia Adriatic Lifeguard Service`;
  window.open(`https://wa.me/${WA_NOTIFY}?text=${encodeURIComponent(txt)}`,"_blank");
}

// GPS
function _createUserMarker(lat,lng){
  var wrap=document.createElement("div");
  wrap.innerHTML='<div style="width:16px;height:16px;border-radius:50%;background:#1d4ed8;border:3px solid white;box-shadow:0 0 0 4px rgba(29,78,216,.3)"></div>';
  var m=new google.maps.marker.AdvancedMarkerElement({position:{lat,lng},map:window.mapObj,content:wrap.firstElementChild,zIndex:1000});
  m.addListener("gmp-click",function(){
    new google.maps.InfoWindow({content:"<b>Sei qui</b>"}).open({map:window.mapObj,anchor:m});
  });
  return m;
}
// Crea/aggiorna il marker "sei qui" e centra la mappa la prima volta.
// Richiamata sia da _onGPSPosition sia da initMap (vedi map.js): la mappa
// Google carica in modo asincrono, quindi una posizione GPS puo' arrivare
// prima che window.mapObj esista - senza questo secondo aggancio il pallino
// blu resterebbe "perso" finche' non arriva un altro fix GPS.
export function _syncUserMarker(){
  if(!window.mapObj||_userLat==null||_userLng==null)return;
  var lat=_userLat,lng=_userLng;
  if(userMarker){
    try{userMarker.position={lat,lng};}catch(e){
      try{userMarker.map=null;}catch(e2){}
      userMarker=_createUserMarker(lat,lng);
    }
  } else {
    userMarker=_createUserMarker(lat,lng);
    // Prima volta: centra la mappa sulla posizione + postazione vicina
    if(nearestStation){
      var bounds=new google.maps.LatLngBounds();
      bounds.extend({lat,lng});
      bounds.extend({lat:nearestStation.lat,lng:nearestStation.lng});
      window.mapObj.fitBounds(bounds,50);
      // Su mappa vettoriale fitBounds azzera heading e tilt (documentato da
      // Google): senza questa riga la mappa si raddrizzava verso nord da sola
      // appena il GPS agganciava. Rimessa qui, subito, e non al prossimo
      // fotogramma, cosi' non si vede nessun scatto. Vedi map.js.
      if(window._applyMapHeading)window._applyMapHeading();
      google.maps.event.addListenerOnce(window.mapObj,"bounds_changed",function(){
        if(window.mapObj.getZoom()>16)window.mapObj.setZoom(16);
      });
    }
  }
  // Aggiorna marcatore postazione più vicina (anello blu)
  refreshMarkers();
}
export function _onGPSPosition(pos){
  var lat=pos.coords.latitude,lng=pos.coords.longitude;
  _userLat=lat;_userLng=lng;_userGpsAcc=pos.coords.accuracy||null;
  var res=findNearest(lat,lng);
  nearestStation=res.station;nearestDist=res.dist;
  var daeResult=findNearestDAE(lat,lng);
  nearestDAE=daeResult.dae;nearestDAEDist=daeResult.dist;
  _syncUserMarker();
  if(currentScreen==="home"||currentScreen==="minore")renderPage();
}

export function requestGPS(){
  if(!navigator.geolocation)return;
  // Se già in ascolto, non riavviare
  if(window._gpsWatchId!==null)return;
  window._gpsError=false;
  window._gpsWatchId=navigator.geolocation.watchPosition(
    _onGPSPosition,
    function(e){
      // code 1=permesso negato, 2=non disponibile, 3=timeout
      if(e.code===3){
        // Timeout: segnale assente momentaneamente, riprova silenziosamente
        // window._gpsWatchId rimane attivo, watchPosition riproverà da solo
        return;
      }
      nearestStation=null;
      window._gpsError=true;
      if(currentScreen==="home"||currentScreen==="minore")renderPage();
    },
    {enableHighAccuracy:true,timeout:30000,maximumAge:30000}
  );
}



window._segnalaPostazione=function(zoneLabel){
  // Un operatore che segnala dalla mappa resta operatore: prima qui il ruolo
  // diventava "public", la dashboard rimandava al login e gli allarmi
  // sonori smettevano di suonare.
  _checkServiceOrEmergency(function(){if(window.currentRole!=="operator")window.currentRole="public";window.activeStation=zoneLabel||null;render("submit");});
};


export function callEmergency112(){
  var ok = confirm("Stai per chiamare il numero di emergenza 112. Vuoi continuare?");
  if(ok){
    window.location.href = "tel:112";
  }
}

// HEADER
// Diventa true solo a fine caricamento (impostato in js/boot.js, l'ultimo file
// caricato). I file .js esterni si caricano ognuno con una richiesta di rete,
// quindi tra un file e l'altro il browser può eseguire callback asincrone già
// in coda (es. un errore GPS) — questa guardia evita che provino a disegnare
// una schermata prima che tutte le funzioni di rendering siano definite.
window._appReady=false;
export function render(screen){
  if(!window._appReady)return;
  // Un dispositivo di postazione può usare i propri sotto-flussi (es. "Segnala"),
  // ma non può mai raggiungere l'home pubblica, il login operatori o la dashboard
  // generale: quelle vengono sempre rimandate al pannello di postazione.
  if(stationMode&&(screen==="home"||screen==="login"||screen==="dashboard"))screen="station";
  // Nell'app di postazione non ancora abilitata ogni strada porta alla
  // schermata di attivazione: e' l'unica cosa che quel dispositivo puo' fare
  // finche' il centro operativo non gli assegna una postazione. Vale anche per
  // i rientri di ripiego (boot.js, o un'attivazione fallita), che altrimenti
  // scaricherebbero l'utente sull'home pubblica.
  if(STATION_APP&&!stationMode)screen="attivazione";
  currentScreen=screen;
  if(!suppressHistory){
    try{
      if(!history.state || history.state.screen!==screen){
        history.pushState({screen:screen},"","");
      }
    }catch(e){}
  }
  renderHeader();
  const showMap=["home","dashboard","login"].includes(screen);
  const mapEl=document.getElementById("main-map");
  if(mapEl)mapEl.style.display=showMap?"block":"none";
  const legendEl=document.getElementById("map-legend");
  if(legendEl)legendEl.style.display=showMap?"flex":"none";
  if(showMap){
    if(!window.mapObj){chrome.initMap();}
    else{chrome.refreshMarkers();[200,600].forEach(function(t){setTimeout(function(){chrome.resizeMap();},t);});}
    chrome.renderMapLegend();
    if(!nearestStation)requestGPS();
  } else if(screen==="forecast"){
    // Richiedi GPS anche nella pagina meteo per la bandiera della postazione
    if(!nearestStation)requestGPS();
  }
  renderPage();
}
export function renderPage(){
  if(!window._appReady)return;
  ridisegnata();
  const page=document.getElementById("page");page.innerHTML="";
  const _emBar=document.getElementById("_stEmergencyBar");
  if(_emBar)_emBar.style.display=(currentScreen==="station")?"":"none";
  if(currentScreen==="dashboard"&&window.currentRole!=="operator"){render("login");return;}
  const disegna=screens[currentScreen];
  // Schermata non registrata: in questa app non esiste (l'app di postazione non
  // ha home, meteo o dashboard). Meglio non disegnare nulla che rompersi.
  if(disegna)disegna(page);
}

// HOME
