// Due canali chat separati, stesso componente parametrizzato:
//
// - "stations" (default): postazioni + operatori + admin, come una radio
//   (vedi tile "Chat" nel pannello postazione, tab "Chat" in dashboard).
//   Supporta anche i messaggi vocali (walkie-talkie).
// - "external": solo admin/coordinatore/CP/forze dell'ordine (tab "Chat
//   esterna" in dashboard) - mai raggiungibile da postazioni/operatori
//   normali, ne' lato interfaccia ne' lato dati (vedi database.rules.json).
//   Solo testo.
//
// Lo stato/listener Firebase di entrambi i canali vive in core.js
// (chatRef/chatMessages/chatResetAt e chatEsternaRef/chatEsternaMessages/
// chatEsternaResetAt) insieme agli altri; qui c'e' solo il disegno del
// pannello.
//
// Destinatario (solo canale "stations"): admin e coordinatore possono
// indirizzare un messaggio - testo o vocale - a TUTTE le postazioni (come
// e' sempre stato: campo "to" assente o "all") oppure a UNA SOLA postazione
// (campo "to" col numero, es. "14"). Le postazioni non hanno il selettore:
// per loro la chat resta la radio di sempre, aperta a tutti.
// Chi riceve: solo la postazione indirizzata, piu' admin/coordinatore che
// dal proprio pannello continuano a seguire tutto il traffico. Il filtro e'
// coerente su tre livelli - elenco messaggi (_chatMsgVisibleToMe qui sotto),
// riproduzione automatica del vocale (_chatMsgAddressedToMe, usata dal
// listener chatRef in core.js) e push (getAllChatTokens in
// functions/index.js, che per un messaggio diretto sceglie i soli
// dispositivi di quella postazione).
// NB: e' un filtro operativo, non un muro di sicurezza - le regole del DB
// concedono la lettura sull'intero nodo /chat/messages (la chat e' una
// query limitToLast, non si puo' filtrare per singolo messaggio lato
// regole), quindi il contenuto resta tecnicamente leggibile da chi ha gia'
// accesso al canale. Serve a non disturbare le altre postazioni, non a
// nascondere segreti.
//
// Messaggi vocali (solo canale "stations"): registrati con MediaRecorder
// (funziona sia nel PWA da browser sia nella WebView Android di Capacitor,
// nessun plugin nativo necessario per la registrazione in se') e salvati
// come audio in base64 direttamente dentro il messaggio - stesso schema
// gia' usato per le foto delle segnalazioni (vedi addReport in core.js),
// invece di introdurre Firebase Storage. Durata massima 60s per restare
// ben sotto il limite di dimensione (vedi database.rules.json).
import { icona } from "./icone.js";
import { postazionePerNumero, IS_NATIVE_APP, ROLE_LABELS, STATIONS, _escapeHtml, resizeImg, chatEsternaMessages, chatEsternaRef, chatEsternaResetAt, chatMessages, chatRef, chatResetAt, render, stationMode, zonaPostazione } from "./core.js";


const MAX_RECORDING_S=60;

// Destinatario scelto per il prossimo invio: "all" (tutte le postazioni,
// comportamento storico) o il numero di una postazione. Vive a livello di
// modulo e non dentro renderChatPanel perche' il pannello viene ridisegnato
// da capo ad ogni nuovo messaggio (vedi il listener chatRef in core.js):
// tenuta solo nel DOM, la scelta si azzererebbe da sola appena qualcuno
// scrive. Resta invece "appiccicata" finche' non la si cambia - per questo
// la barra e' ben visibile e ha il pulsante di ritorno a "tutte".
let _chatTarget="all";

// Solo admin e coordinatore possono indirizzare un messaggio, e solo sulla
// chat con le postazioni (la chat esterna e' gia' un canale ristretto, non
// ha postazioni a cui indirizzare). Ricontrollato lato regole del DB.
function _canTarget(channel){
  return channel==="stations"&&(window.userRole==="admin"||window.userRole==="coordinator");
}

// "Questo messaggio e' indirizzato a me?" - senza campo "to" (o con "all")
// e' per tutti, come ogni messaggio scritto finora. Usata anche da core.js
// per decidere se far partire da solo un vocale in arrivo: un messaggio
// diretto a un'altra postazione non deve suonare qui.
export function _chatMsgAddressedToMe(m){
  const to=m&&m.to;
  if(!to||to==="all")return true;
  return !!stationMode&&String(to)===String(stationMode);
}

// In elenco, oltre al destinatario, i messaggi diretti restano visibili ad
// admin e coordinatore: sono loro a mandarli e devono vedere anche quelli
// mandati dall'altro.
function _chatMsgVisibleToMe(m){
  return _chatMsgAddressedToMe(m)||window.isAdmin||window.userRole==="coordinator";
}

function _stationLabel(num){
  const st=postazionePerNumero(num);
  return "P."+num+(st?" — "+st.name:"");
}

// Configurazione dei due canali: cosa leggere/scrivere e come firmare i
// messaggi. Tutto qui dentro sono FUNZIONI, non i valori diretti: sia
// perche' i binding importati vanno riletti ad ogni render per restare
// aggiornati con l'ultimo valore del listener in core.js, sia perche'
// core.js e chat.js si importano a vicenda (grafo circolare, come il resto
// dell'app) - leggere chatRef/chatEsternaRef gia' qui a livello di modulo
// (invece che dentro una funzione, richiamata solo piu' tardi) e' esattamente
// il tipo di riferimento "troppo presto" che in passato ha gia' causato un
// "Cannot access before initialization".
const CHANNELS={
  stations:{
    getRef:()=>chatRef,
    getMessages:()=>chatMessages,
    getResetAt:()=>chatResetAt,
    supportsAudio:true,
    supportsPhoto:true,
    emptyToday:"Nessun messaggio ancora oggi. Scrivi il primo!",
    headerLabel:"Chat interna — tutte le postazioni"
  },
  external:{
    getRef:()=>chatEsternaRef,
    getMessages:()=>chatEsternaMessages,
    getResetAt:()=>chatEsternaResetAt,
    supportsAudio:false,
    emptyToday:"Nessun messaggio ancora oggi.",
    headerLabel:"Chat esterna — admin, coordinatore, CP, forze dell'ordine"
  }
};

// Identificativo locale (non l'autorLabel, che due persone potrebbero
// condividere) per riconoscere "e' un messaggio mio": serve solo per non
// far ripartire da solo l'audio appena registrato da questo stesso
// dispositivo (vedi il listener chatRef in core.js).
export function _chatDeviceId(){
  try{
    let id=localStorage.getItem("omnia_chat_device_id");
    if(!id){
      id=(crypto&&crypto.randomUUID)?crypto.randomUUID():'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(c){
        const r=Math.random()*16|0,v=c==="x"?r:(r&0x3|0x8);return v.toString(16);
      });
      localStorage.setItem("omnia_chat_device_id",id);
    }
    return id;
  }catch(e){return "unknown";}
}


function _promptOwnName(){
  try{
    const saved=localStorage.getItem("omnia_chat_name");
    if(saved) return saved;
  }catch(e){}
  let name="";
  try{name=(prompt("Come vuoi firmarti in chat? (es. il tuo nome)")||"").trim();}catch(e){}
  if(!name) name="Operatore";
  name=name.slice(0,30);
  try{localStorage.setItem("omnia_chat_name",name);}catch(e){}
  return name;
}

// Firma del messaggio + valore del campo "role" salvato (diverso dal ruolo
// Firebase quando si tratta di postazione/operatore semplice, per
// compatibilita' con lo schema gia' in uso su /chat/messages).
function _chatAuthorAndRole(channel){
  if(channel==="external"){
    const roleLabel=ROLE_LABELS[window.userRole]||window.userRole||"?";
    return {authorLabel:_promptOwnName()+" ("+roleLabel+")", role:window.userRole||"operator"};
  }
  if(stationMode){
    // Nell'etichetta salvata va solo la postazione, mai il nome di chi c'e'
    // dentro: quel campo lo legge ogni tablet della costa, e il nome del
    // bagnino riguarda solo il centro operativo. Il nome lo aggiunge chi
    // legge, se ne ha diritto (vedi _etichettaMittente).
    //
    // Prima qui il cognome veniva chiesto con un prompt e tenuto in memoria
    // locale: finiva scritto nel messaggio, visibile a tutti, e dopo un cambio
    // turno restava quello di chi aveva risposto per primo.
    return {authorLabel:"P."+stationMode, role:"station"};
  }
  return {authorLabel:_promptOwnName(), role:"operator"};
}

// ---- Il nome del bagnino: chi lo vede, e da dove arriva ----
//
// Il nome non e' scritto nel messaggio (vedi _chatAuthorAndRole): nel database
// c'e' solo il numero di postazione, che tutti possono leggere. Il nome lo
// aggiunge qui chi legge, e solo se e' il centro operativo o il coordinatore -
// le altre postazioni vedono numero e nome della postazione, e basta.
//
// Non e' una tenda tirata sul client: le regole del database non lasciano a una
// postazione leggere la riga dei turni di un'altra, quindi anche cambiando
// questo file da un tablet non ci sarebbe niente da mostrare.
function _vedeNomiBagnini(){
  return window.userRole==="admin"||window.userRole==="coordinator";
}

function _oggiRoma(){
  return new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
}

// "Mario Rossi" diventa "M. Rossi": in una riga di chat conta riconoscere chi
// ha parlato, non registrarlo all'anagrafe.
function _nomeBreve(nome){
  const parti=String(nome||"").trim().split(/\s+/).filter(Boolean);
  if(parti.length<2)return parti[0]||"";
  return parti[0].charAt(0).toUpperCase()+". "+parti.slice(1).join(" ");
}

// Chi era in turno a quella postazione quando il messaggio e' partito. La chat
// si azzera alle 20, quindi i messaggi sono sempre della giornata in corso: per
// scegliere la fascia basta l'ora del messaggio.
function _bagninoDiTurno(num,ts){
  const t=window.turniOggiData;
  if(!t||!t.postazioni||t.data!==_oggiRoma())return null;
  const p=t.postazioni[String(num)];
  if(!p)return null;
  let ora=14;
  try{
    ora=Number(new Intl.DateTimeFormat("it-IT",{timeZone:"Europe/Rome",hour:"2-digit",hourCycle:"h23"}).format(new Date(ts||Date.now())));
  }catch(e){ /* meglio nessun nome che uno sbagliato */ return null; }
  return (ora<14?p.mattina:p.pomeriggio)||p.adesso||null;
}

// L'etichetta che si legge sopra il messaggio.
export function _etichettaMittente(m){
  if(!m||m.role!=="station")return (m&&m.authorLabel)||"?";
  const num=m.station?String(m.station):"";
  // I messaggi vecchi non portano il numero come dato: resta la loro etichetta.
  if(!num)return m.authorLabel||"?";
  const base=zonaPostazione(num);
  if(!_vedeNomiBagnini())return base;
  const nome=_bagninoDiTurno(num,m.ts);
  return nome?base+" · "+_nomeBreve(nome):base;
}

function _fmtChatTime(ts){
  try{return new Date(ts).toLocaleTimeString("it-IT",{hour:"2-digit",minute:"2-digit"});}catch(e){return "";}
}

function _visibleMessages(cfg){
  // Il filtro sui messaggi diretti vale prima di tutto il resto (sulla chat
  // esterna non ha effetto: li' nessun messaggio ha il campo "to").
  // Ogni messaggio si porta dietro la propria chiave: serve a riconoscere quelli
  // gia' a schermo e non ridisegnarli (vedi _renderMessages).
  const all=Object.entries(cfg.getMessages()||{})
    .map(function(e){return Object.assign({_id:e[0]},e[1]);})
    .filter(_chatMsgVisibleToMe).sort((a,b)=>a.ts-b.ts);
  // Per l'admin nessuna delle due chat si resetta mai: vede sempre tutto,
  // di default, senza bisogno di un pulsante per richiederlo.
  if(window.isAdmin)return all;
  return all.filter(m=>m.ts>=cfg.getResetAt());
}

// Portare la lista in fondo non e' una riga sola: al momento in cui i messaggi
// vengono inseriti, audio e foto non hanno ancora un'altezza (il file non e'
// caricato), quindi l'altezza totale e' sottostimata e lo scorrimento si ferma
// prima. Per questo si riprova dopo il primo disegno del browser e di nuovo
// quando ogni audio o immagine ha finito di caricarsi.
function _scorriInFondo(list){
  if(!list)return;
  const giu=function(){list.scrollTop=list.scrollHeight;};
  giu();
  requestAnimationFrame(function(){
    giu();
    requestAnimationFrame(giu);
  });
  // Terzo tentativo poco dopo: caratteri e riquadri elastici possono assestarsi
  // dopo i primi due fotogrammi, e in quel caso l ultimo messaggio resterebbe
  // di nuovo fuori dallo schermo.
  setTimeout(giu,150);
}

// Lista dei messaggi attualmente a schermo, se la chat e' aperta. Serve per
// aggiornarla senza ricostruire tutto il pannello: e' l'unico modo perche' un
// vocale in ascolto non venga interrotto da un messaggio in arrivo.
let _listaAperta=null;
let _cfgAperta=null;

// Chiamata dal listener dei messaggi (core.js). Restituisce true se ha
// aggiornato la lista da sola: in quel caso non serve ridisegnare la pagina.
export function aggiornaListaChat(){
  if(!_listaAperta||!_cfgAperta)return false;
  if(!_listaAperta.isConnected){_listaAperta=null;_cfgAperta=null;return false;}
  _renderMessages(_listaAperta,_cfgAperta);
  return true;
}

function _bollaHtml(m){
  return (function(m){
    const isStation=m.role==="station";
    // audioData e' un data-URI: va ESCAPATO come tutto il resto prima di finire
    // in innerHTML, altrimenti un valore malevolo (le regole del DB ne limitano
    // lunghezza e prefisso, ma non i caratteri) potrebbe chiudere l'attributo
    // src e iniettare markup — XSS memorizzato verso gli altri operatori.
    // Messaggio diretto a una sola postazione: chi lo riceve legge "solo
    // per te", chi lo supervisiona (admin/coordinatore) vede a quale
    // postazione era indirizzato.
    const directTo=(m.to&&m.to!=="all")?String(m.to):"";
    const directBadge=directTo
      ? '<span class="chat-badge">'
        +(String(stationMode||"")===directTo?"\uD83D\uDD12 solo per te":"\uD83D\uDD12 solo P."+_escapeHtml(directTo))
        +'</span>'
      : "";
    // La durata la scriviamo noi: un file registrato dal browser non la porta
    // nell'intestazione, quindi il lettore mostra 0:00 finche' non lo si
    // riproduce - e chi guarda non sa se sono due secondi o un minuto.
    const durata=(function(){
      const sec=Math.max(0,Math.round(Number(m.audioDuration)||0));
      if(!sec)return "";
      return Math.floor(sec/60)+":"+String(sec%60).padStart(2,"0");
    })();
    // Foto e vocali si cancellano dopo qualche giorno (functions/puliziaChat.js):
    // il messaggio resta, l'allegato no.
    const body=m.allegatoScaduto&&(m.type==="audio"||m.type==="photo")
      ? '<div class="chat-testo chat-scaduto">'+(m.type==="audio"?"🎤 Vocale":"📷 Foto")+' non più disponibile (cancellata in automatico)</div>'
      : m.type==="audio"
      ? '<div class="chat-audio">'
        +(m.audioData||!m.media
          ?'<audio controls preload="metadata" src="'+_escapeHtml(m.audioData||"")+'"></audio>'
          :'<audio controls preload="metadata" data-media="1"></audio>')
        +(durata?'<span class="chat-durata">'+durata+'</span>':'')
        +'</div>'
      : m.type==="photo"
      ? (m.photoData||!m.media
        ?'<img class="chat-foto" src="'+_escapeHtml(m.photoData||"")+'" alt="Foto"/>'
        :'<img class="chat-foto" data-media="1" alt="Foto"/>')
      : '<div class="chat-testo">'+_escapeHtml(m.text||"")+'</div>';
    return '<div class="chat-bolla'+(isStation?" chat-bolla--postazione":"")+(directTo?" chat-bolla--diretto":"")+'">'
      +'<div class="chat-autore'+(isStation?" chat-autore--postazione":"")+'">'+_escapeHtml(_etichettaMittente(m))+directBadge+'</div>'
      +body
      +'<div class="chat-ora">'+_fmtChatTime(m.ts)+'</div>'
      +'</div>';
  })(m);
}

// Crea l'elemento di un messaggio. Gli audio e le immagini appena inseriti
// riportano la lista in fondo quando finiscono di caricarsi: e' in quel momento
// che l'altezza cambia, e senza questo lo scorrimento si fermerebbe prima.
function _creaBolla(m,list){
  const t=document.createElement("div");
  t.innerHTML=_bollaHtml(m);
  const el=t.firstElementChild;
  el.setAttribute("data-mid",m._id);
  el.querySelectorAll("img,audio").forEach(function(media){
    media.addEventListener("load",function(){_scorriInFondo(list);},{once:true});
    media.addEventListener("loadedmetadata",function(){_scorriInFondo(list);},{once:true});
    // Allegato nel nodo a parte: si scarica ora che il messaggio e' a schermo.
    if(media.hasAttribute("data-media")){
      _caricaMedia(m._id).then(function(d){
        if(typeof d==="string"&&/^data:(audio|image)\//.test(d))media.src=d;
      });
    }
  });
  return el;
}

// Aggiorna la lista invece di ricostruirla. Prima ogni messaggio in arrivo
// rifaceva tutto da capo, e questo distruggeva il lettore di un vocale in
// ascolto: chi stava riascoltando un messaggio se lo vedeva interrompere a
// meta' - proprio la funzione per cui i vocali restano in chat. I messaggi gia'
// a schermo restano ora gli stessi elementi; si aggiungono solo i nuovi.
// Esportata per i test: e la funzione che deve preservare gli elementi gia'
// disegnati, e senza poterla chiamare da sola non c'e modo di dimostrarlo.
export function _renderMessages(list,cfg){
  const msgs=_visibleMessages(cfg);
  if(!msgs.length){
    list.innerHTML='<div data-vuoto="1" style="text-align:center;color:var(--text3);font-size:12px;padding:20px">'+cfg.emptyToday+'</div>';
    return;
  }
  const vuoto=list.querySelector("[data-vuoto]");
  if(vuoto)vuoto.remove();

  const presenti=new Map();
  list.querySelectorAll("[data-mid]").forEach(function(n){presenti.set(n.getAttribute("data-mid"),n);});
  const attesi=new Set(msgs.map(function(m){return m._id;}));
  presenti.forEach(function(n,id){
    // Sparito dall'elenco (azzeramento serale, o messaggio non piu' visibile)
    if(!attesi.has(id)){n.remove();presenti.delete(id);}
  });

  let precedente=null;
  msgs.forEach(function(m){
    let nodo=presenti.get(m._id);
    if(!nodo)nodo=_creaBolla(m,list);
    const posto=precedente?precedente.nextSibling:list.firstChild;
    if(nodo!==posto)list.insertBefore(nodo,posto);
    precedente=nodo;
  });

  _scorriInFondo(list);
}

// Invia un messaggio nella chat interna da fuori del pannello: la usa il
// protocollo persona smarrita, che compone il testo e lo diffonde a tutte le
// postazioni senza far riscrivere niente a mano a chi ha una famiglia in
// panico davanti.
export function inviaInChat(fields,onDone){
  _sendChatEntry(CHANNELS.stations,"stations",fields,onDone||function(){});
}

// ---- Audio e foto stanno fuori dall'elenco dei messaggi ----
//
// Un vocale o una foto pesano fino a 450 KB. Finche' stavano dentro il
// messaggio, aprire la chat voleva dire scaricare gli ultimi 200 messaggi con
// tutti i loro allegati - decine di MB su un tablet in spiaggia con la rete
// del telefono, e di nuovo a ogni riapertura. Ora il messaggio porta solo
// "media: true", l'allegato sta in chat/media/<stesso id> e si scarica quando
// il messaggio compare a schermo, una volta sola. I messaggi vecchi, con
// l'allegato dentro, si leggono come prima.
function _mediaRef(){return chatRef.parent.child("media");}
const _mediaCache=new Map();
export function _caricaMedia(id){
  if(!_mediaCache.has(id)){
    _mediaCache.set(id,_mediaRef().child(id).child("data").once("value")
      .then(function(snap){return snap.val();})
      .catch(function(e){_mediaCache.delete(id);console.error("Allegato chat non caricato:",(e&&e.message)||e);return null;}));
  }
  return _mediaCache.get(id);
}

function _sendChatEntry(cfg,channel,fields,onDone){
  const {authorLabel,role}=_chatAuthorAndRole(channel);
  const base={
    authorLabel,
    role,
    deviceId: _chatDeviceId(),
    ts: Date.now()
  };
  // Il numero come dato a se': chi legge ricostruisce da solo nome della
  // postazione e - se ne ha diritto - bagnino in turno, senza dover
  // interpretare una stringa.
  if(role==="station"&&stationMode)base.station=String(stationMode);
  // Destinatario: il campo "to" si scrive solo quando serve davvero, cosi'
  // i messaggi a tutti restano identici a prima. Le regole del DB
  // ricontrollano il claim di chi scrive.
  if(_canTarget(channel)&&_chatTarget!=="all")base.to=String(_chatTarget);
  const msg=Object.assign(base,fields);
  const campo=channel==="stations"?(msg.audioData?"audioData":(msg.photoData?"photoData":null)):null;
  let invio;
  if(campo){
    // Prima l'allegato, poi il messaggio con lo stesso id: le regole
    // accettano "media: true" solo se l'allegato c'e' gia'.
    const nuovo=cfg.getRef().push();
    const dati=msg[campo];
    delete msg[campo];
    msg.media=true;
    invio=_mediaRef().child(nuovo.key).set({data:dati,ts:msg.ts}).then(function(){return nuovo.set(msg);});
  }else{
    invio=cfg.getRef().push(msg);
  }
  invio.then(function(){
    onDone(null);
  }).catch(function(e){
    // Anche l'invio rifiutato dalle regole va detto ad alta voce: finiva solo
    // nell'interfaccia di chi stava scrivendo, e da fuori era indistinguibile
    // da "non ha ancora scritto niente".
    console.error("Invio in chat rifiutato:",(e&&e.message)||e);
    onDone(e);
  });
}

// ---- Radio premi-e-parla: registratore senza interfaccia ----
// L'interfaccia la costruisce chi lo usa (il pannello di postazione). Vive qui
// perche' un messaggio radio E' un messaggio della chat: stesso invio, stessi
// limiti di durata e di peso, e resta nella chat da riascoltare se non lo si e'
// sentito bene. Chi lo riceve lo sente da solo, dall'altoparlante, anche ad app
// chiusa (vedi ChatAudioService.java, che riproduce sul canale ALARM).
export function createRadioRecorder(handlers){
  handlers=handlers||{};
  const cfg=CHANNELS.stations;
  var rec=null,chunks=[],stream=null,startedAt=0,timerId=null,discard=false,busy=false;
  var rilascioArmato=false;

  function fire(name,arg){try{if(handlers[name])handlers[name](arg);}catch(e){}}

  // Il dito si alza dove capita: fuori dal pulsante, o su un pulsante che nel
  // frattempo e' stato ridisegnato (il pannello di postazione si ridisegna da
  // solo quando cambiano bandiere, note o segnalazioni). Ascoltando solo
  // sull'elemento, in quei casi il rilascio non arrivava mai e la trasmissione
  // restava aperta senza partire.
  function suRilascio(){ if(rec) api.stopAndSend(); }
  function suAnnulla(){ if(rec) api.cancel(); }
  function armaRilascio(){
    if(rilascioArmato)return;
    rilascioArmato=true;
    window.addEventListener("pointerup",suRilascio);
    window.addEventListener("pointercancel",suAnnulla);
  }
  function disarmaRilascio(){
    if(!rilascioArmato)return;
    rilascioArmato=false;
    window.removeEventListener("pointerup",suRilascio);
    window.removeEventListener("pointercancel",suAnnulla);
  }
  function supported(){return !!(navigator.mediaDevices&&window.MediaRecorder);}
  function cleanup(){
    if(timerId){clearInterval(timerId);timerId=null;}
    if(stream){stream.getTracks().forEach(function(t){t.stop();});stream=null;}
    rec=null;
  }

  const api={
    supported:supported,
    isRecording:function(){return !!rec;},
    start:function(){
      if(rec||busy)return;
      if(!supported()){fire("onError","Microfono non disponibile su questo dispositivo");return;}
      busy=true;
      navigator.mediaDevices.getUserMedia({audio:true}).then(function(s){
        // Il dito puo' essere gia' stato alzato mentre Android chiedeva il
        // permesso del microfono: in quel caso non si apre una trasmissione
        // fantasma che nessuno ha voluto.
        if(!busy){s.getTracks().forEach(function(t){t.stop();});return;}
        stream=s;chunks=[];discard=false;
        const mime=(window.MediaRecorder.isTypeSupported&&window.MediaRecorder.isTypeSupported("audio/webm;codecs=opus"))?"audio/webm;codecs=opus":"";
        try{rec=mime?new MediaRecorder(s,{mimeType:mime,audioBitsPerSecond:32000}):new MediaRecorder(s);}
        catch(e){rec=new MediaRecorder(s);}
        rec.addEventListener("dataavailable",function(e){if(e.data&&e.data.size>0)chunks.push(e.data);});
        rec.addEventListener("stop",function(){
          const mimeType=(rec&&rec.mimeType)||"audio/webm";
          const elapsed=Date.now()-startedAt;
          window._radioTransmitting=false;
          disarmaRilascio();
          cleanup();
          const parts=chunks;chunks=[];
          if(discard){busy=false;fire("onIdle");return;}
          // Sotto il mezzo secondo e' un tocco per sbaglio, non una chiamata.
          if(elapsed<700){busy=false;fire("onTooShort");return;}
          fire("onSending");
          const durationS=Math.max(1,Math.round(elapsed/1000));
          const reader=new FileReader();
          reader.onload=function(){
            const dataUri=reader.result;
            if(!dataUri||dataUri.length>440000){
              busy=false;fire("onError","Messaggio troppo lungo");return;
            }
            _sendChatEntry(cfg,"stations",{type:"audio",audioData:dataUri,audioDuration:durationS},function(err){
              busy=false;
              if(err)fire("onError","Invio fallito");
              else fire("onSent",durationS);
            });
          };
          reader.onerror=function(){busy=false;fire("onError","Errore nella registrazione");};
          reader.readAsDataURL(new Blob(parts,{type:mimeType}));
        });
        rec.start();
        startedAt=Date.now();
        window._radioTransmitting=true;
        armaRilascio();
        fire("onStart");
        timerId=setInterval(function(){
          const el=Math.floor((Date.now()-startedAt)/1000);
          fire("onTick",el);
          if(el>=MAX_RECORDING_S){try{rec.stop();}catch(e){}}
        },250);
      }).catch(function(e){
        busy=false;
        // Distinguere il rifiuto dal guasto: sono due problemi diversi e
        // mandano a cercare in due posti diversi.
        var nome=(e&&e.name)||"";
        fire("onError",nome==="NotAllowedError"
          ? "Permesso microfono negato"
          : "Microfono non disponibile"+(nome?" ("+nome+")":""));
      });
    },
    stopAndSend:function(){
      if(!rec){busy=false;fire("onIdle");return;}
      try{rec.stop();}catch(e){cleanup();busy=false;fire("onIdle");}
    },
    cancel:function(){
      discard=true;
      if(rec){try{rec.stop();}catch(e){cleanup();busy=false;fire("onIdle");}}
      else{disarmaRilascio();cleanup();busy=false;fire("onIdle");}
    }
  };
  return api;
}

// opts.isStation: true quando richiamata dal pannello di postazione (mostra
// il controllo "bagnino in turno"). opts.channel: "stations" (default) o
// "external" - vedi CHANNELS sopra.
export function renderChatPanel(page,opts){
  opts=opts||{};
  const channel=opts.channel==="external"?"external":"stations";
  const cfg=CHANNELS[channel];

  const wrap=document.createElement("div");
  wrap.className="chat-wrap";

  const header=document.createElement("div");
  header.className="chat-testata";
  const headerTop=document.createElement("div");
  headerTop.className="chat-testata__riga";
  const titolo=document.createElement("span");
  titolo.className="chat-testata__titolo";
  titolo.appendChild(icona("chat","chat-testata__ico"));
  titolo.appendChild(document.createTextNode(cfg.headerLabel));
  headerTop.appendChild(titolo);
  if(window.isAdmin){
    const nota=document.createElement("span");
    nota.className="chat-testata__nota";
    nota.textContent="storico completo, mai azzerato";
    headerTop.appendChild(nota);
  }
  // La firma si chiedeva una volta sola e poi restava per sempre: su un
  // telefono passato di mano, o dopo un errore di battitura, non c'era modo
  // di cambiarla. Sui tablet non serve: li' firma il numero di postazione.
  if(!stationMode){
    let firmaAttuale="";
    try{firmaAttuale=localStorage.getItem("omnia_chat_name")||"";}catch(e){}
    const firma=document.createElement("button");
    firma.type="button";
    firma.className="chat-testata__nota";
    firma.style.cssText="background:none;border:none;cursor:pointer;text-decoration:underline;padding:0";
    firma.textContent=firmaAttuale?"firma: "+firmaAttuale+" (cambia)":"scegli la firma";
    firma.addEventListener("click",function(){
      let nuovo=null;
      try{nuovo=prompt("Come vuoi firmarti in chat?",firmaAttuale);}catch(e){}
      if(nuovo===null)return;
      nuovo=nuovo.trim().slice(0,30);
      if(!nuovo)return;
      try{localStorage.setItem("omnia_chat_name",nuovo);}catch(e){}
      firmaAttuale=nuovo;
      firma.textContent="firma: "+nuovo+" (cambia)";
    });
    headerTop.appendChild(firma);
  }
  header.appendChild(headerTop);
  wrap.appendChild(header);

  const list=document.createElement("div");
  list.className="chat-lista";
  wrap.appendChild(list);

  if(opts.isStation){
    // Chi e' in turno qui, secondo l'app dei turni. Prima era un campo da
    // riempire a mano con un "cambia" accanto: nessuno lo aggiornava al cambio
    // turno, e il nome restava quello di chi aveva risposto per primo al
    // prompt. Ora e' un dato che arriva da solo, quindi non c'e' piu' niente
    // da premere - e se manca, non si mostra una riga che dice "non impostato".
    const nome=_bagninoDiTurno(stationMode,Date.now());
    if(nome){
      const shiftRow=document.createElement("div");
      shiftRow.style.cssText="font-size:11px;color:var(--text3)";
      shiftRow.textContent="In turno: "+nome;
      header.appendChild(shiftRow);
    }
  }

  _listaAperta=list;
  _cfgAperta=cfg;
  _renderMessages(list,cfg);

  // ---- Barra destinatario (solo admin/coordinatore, canale postazioni) ----
  // Resta visibile anche durante la registrazione di un vocale (che nasconde
  // solo inputRow): vale per il testo e per l'audio allo stesso modo.
  if(_canTarget(channel)){
    const targetRow=document.createElement("div");
    const targetLbl=document.createElement("span");
    targetLbl.style.cssText="font-size:11px;font-weight:700;flex-shrink:0";
    const targetSel=document.createElement("select");
    targetSel.style.cssText="flex:1;min-width:0;font-size:12px;padding:5px 8px";
    let optsHtml='<option value="all">\uD83D\uDCE2 Tutte le postazioni</option>';
    STATIONS.slice().sort(function(a,b){return a.num-b.num;}).forEach(function(s){
      optsHtml+='<option value="'+s.num+'">\uD83C\uDFAF Solo '+_escapeHtml(_stationLabel(s.num))+'</option>';
    });
    targetSel.innerHTML=optsHtml;
    targetSel.value=_chatTarget;
    // Postazione sparita dall'elenco (STATIONS_DATA modificato): torna a
    // "tutte" invece di restare su un valore che il <select> non ha piu'.
    if(targetSel.value!==_chatTarget){_chatTarget="all";targetSel.value="all";}
    const resetTargetBtn=document.createElement("button");resetTargetBtn.type="button";
    resetTargetBtn.title="Torna a inviare a tutte le postazioni";
    resetTargetBtn.style.cssText="flex-shrink:0;width:auto;font-size:11px;padding:4px 9px;color:var(--warning-text);background:var(--bg);border-color:transparent";
    resetTargetBtn.textContent="✕ tutte";
    const paintTargetRow=function(){
      const directed=_chatTarget!=="all";
      targetRow.style.cssText="display:flex;align-items:center;gap:8px;padding:8px 10px;border-top:1px solid var(--border);background:"
        +(directed?"var(--warning-bg)":"var(--bg2)");
      targetLbl.textContent=directed?"\uD83D\uDD12 Invia solo a:":"Invia a:";
      targetLbl.style.color=directed?"var(--warning-text)":"var(--text2)";
      resetTargetBtn.style.display=directed?"inline-block":"none";
    };
    targetSel.addEventListener("change",function(){
      _chatTarget=targetSel.value||"all";
      paintTargetRow();
    });
    resetTargetBtn.addEventListener("click",function(){
      _chatTarget="all";targetSel.value="all";paintTargetRow();
    });
    paintTargetRow();
    targetRow.appendChild(targetLbl);targetRow.appendChild(targetSel);targetRow.appendChild(resetTargetBtn);
    wrap.appendChild(targetRow);
  }

  // ---- Riga di scrittura, e sotto i pulsanti affiancati ----
  // Il campo di testo si prende tutta la larghezza; microfono, foto e invio
  // stanno sotto, grandi e in fila. Su un tablet usato in piedi tre bersagli
  // larghi valgono piu' di tre pulsantini stretti accanto al testo.
  const inputRow=document.createElement("div");
  inputRow.className="chat-inputrow";
  const input=document.createElement("input");
  input.type="text";input.placeholder="Scrivi un messaggio...";input.maxLength=500;
  input.className="chat-input";
  inputRow.appendChild(input);
  const azioniRow=document.createElement("div");
  azioniRow.className="chat-azioni";

  let micBtn=null;
  if(cfg.supportsAudio){
    micBtn=document.createElement("button");micBtn.type="button";
    micBtn.title="Registra messaggio vocale";
    micBtn.appendChild(icona("radio","chat-azioni__icona"));
    micBtn.appendChild(document.createElement("span")).textContent="Vocale";
    azioniRow.appendChild(micBtn);
  }

  if(cfg.supportsPhoto){
    // Sempre scatto diretto, mai galleria: la chat interna serve a mostrare
    // cosa si ha davanti adesso, e cosi' non si allegano per sbaglio immagini
    // vecchie del dispositivo. La foto viene rimpicciolita prima di partire
    // (resizeImg), altrimenti un solo scatto pesa piu' di tutta la chat.
    const camInput=document.createElement("input");
    camInput.type="file";camInput.accept="image/*";
    camInput.setAttribute("capture","environment");
    camInput.style.display="none";
    const camBtn=document.createElement("button");camBtn.type="button";
    camBtn.title="Scatta una foto";
    camBtn.appendChild(icona("fotocamera","chat-azioni__icona"));
    camBtn.appendChild(document.createElement("span")).textContent="Foto";
    camInput.addEventListener("change",function(){
      const f=camInput.files&&camInput.files[0];
      camInput.value="";
      if(!f)return;
      camBtn.disabled=true;
      resizeImg(f,function(dataUri){
        if(!dataUri||dataUri.length>440000){
          camBtn.disabled=false;
          alert("Foto troppo grande, riprova.");
          return;
        }
        _sendChatEntry(cfg,channel,{type:"photo",photoData:dataUri},function(err){
          camBtn.disabled=false;
          if(err)alert("Errore invio foto: "+err.message);
        });
      });
    });
    camBtn.addEventListener("click",function(){camInput.click();});
    azioniRow.appendChild(camBtn);
    azioniRow.appendChild(camInput);
  }

  const sendBtn=document.createElement("button");
  sendBtn.className="btn-primary";
  sendBtn.appendChild(icona("invia","chat-azioni__icona"));
  sendBtn.appendChild(document.createElement("span")).textContent="Invia";
  azioniRow.appendChild(sendBtn);
  wrap.appendChild(inputRow);
  wrap.appendChild(azioniRow);


  page.appendChild(wrap);
  // Ora che il pannello e' nel documento le altezze sono reali: la lista viene
  // riempita prima di essere appesa, e a quel punto scrollHeight vale zero.
  _scorriInFondo(list);
  input.focus();

  function send(){
    const text=input.value.trim();
    if(!text)return;
    input.value="";
    input.disabled=true;sendBtn.disabled=true;
    _sendChatEntry(cfg,channel,{text:text.slice(0,500)},function(err){
      input.disabled=false;sendBtn.disabled=false;
      if(err){alert("Errore invio messaggio: "+err.message);return;}
      input.focus();
    });
  }
  sendBtn.addEventListener("click",send);
  input.addEventListener("keydown",function(e){if(e.key==="Enter")send();});

  if(!cfg.supportsAudio)return;

  // ---- Riga di registrazione in corso (sostituisce inputRow mentre attiva) ----
  const recRow=document.createElement("div");
  recRow.className="chat-rec";recRow.style.display="none";
  const recDot=document.createElement("span");recDot.className="chat-rec__punto";
  const recTimer=document.createElement("span");recTimer.className="chat-rec__timer";
  recTimer.textContent="0:00";
  const cancelRecBtn=document.createElement("button");cancelRecBtn.type="button";
  cancelRecBtn.className="chat-rec__annulla";
  cancelRecBtn.appendChild(icona("chiudi","chat-azioni__icona"));
  cancelRecBtn.appendChild(document.createElement("span")).textContent="Annulla";
  const stopRecBtn=document.createElement("button");stopRecBtn.type="button";
  stopRecBtn.className="btn-primary chat-rec__invia";
  stopRecBtn.appendChild(icona("stop","chat-azioni__icona"));
  stopRecBtn.appendChild(document.createElement("span")).textContent="Invia";
  recRow.appendChild(recDot);recRow.appendChild(recTimer);recRow.appendChild(cancelRecBtn);recRow.appendChild(stopRecBtn);
  wrap.appendChild(recRow);

  if(!(navigator.mediaDevices&&window.MediaRecorder)){
    micBtn.disabled=true;
    micBtn.title="Registrazione audio non supportata su questo browser";
    micBtn.style.opacity=".4";
  }

  // ---- Registrazione vocale ----
  let mediaRecorder=null,recChunks=[],recStream=null,recStartedAt=0,recTimerId=null,recCancelled=false;

  function _fmtRecTime(sec){
    const m=Math.floor(sec/60),s=sec%60;
    return m+":"+String(s).padStart(2,"0");
  }

  function _stopStream(){
    if(recStream){recStream.getTracks().forEach(function(t){t.stop();});recStream=null;}
  }

  function startRecording(){
    navigator.mediaDevices.getUserMedia({audio:true}).then(function(stream){
      recStream=stream;recChunks=[];recCancelled=false;
      const mime=(window.MediaRecorder.isTypeSupported&&window.MediaRecorder.isTypeSupported("audio/webm;codecs=opus"))?"audio/webm;codecs=opus":"";
      try{
        mediaRecorder=mime?new MediaRecorder(stream,{mimeType:mime,audioBitsPerSecond:32000}):new MediaRecorder(stream);
      }catch(e){
        mediaRecorder=new MediaRecorder(stream);
      }
      mediaRecorder.addEventListener("dataavailable",function(e){if(e.data&&e.data.size>0)recChunks.push(e.data);});
      mediaRecorder.addEventListener("stop",function(){
        _stopStream();
        if(recCancelled){recChunks=[];return;}
        const durationS=Math.max(1,Math.round((Date.now()-recStartedAt)/1000));
        const blob=new Blob(recChunks,{type:mediaRecorder.mimeType||"audio/webm"});
        recChunks=[];
        const reader=new FileReader();
        reader.onload=function(){
          const dataUri=reader.result;
          if(!dataUri||dataUri.length>440000){
            alert("Messaggio vocale troppo lungo, riprova con uno più breve.");
            return;
          }
          _sendChatEntry(cfg,channel,{type:"audio",audioData:dataUri,audioDuration:durationS},function(err){
            if(err)alert("Errore invio messaggio vocale: "+err.message);
          });
        };
        reader.readAsDataURL(blob);
      });
      mediaRecorder.start();
      recStartedAt=Date.now();
      inputRow.style.display="none";azioniRow.style.display="none";recRow.style.display="flex";
      recTimer.textContent=_fmtRecTime(0);
      recTimerId=setInterval(function(){
        const elapsed=Math.floor((Date.now()-recStartedAt)/1000);
        recTimer.textContent=_fmtRecTime(elapsed);
        if(elapsed>=MAX_RECORDING_S)stopRecording(false);
      },250);
    }).catch(function(e){
      alert("Impossibile accedere al microfono: "+e.message);
    });
  }

  function stopRecording(cancelled){
    recCancelled=!!cancelled;
    if(recTimerId){clearInterval(recTimerId);recTimerId=null;}
    if(mediaRecorder&&mediaRecorder.state!=="inactive")mediaRecorder.stop();
    else _stopStream();
    inputRow.style.display="flex";azioniRow.style.display="grid";recRow.style.display="none";
  }

  micBtn.addEventListener("click",function(){startRecording();});
  stopRecBtn.addEventListener("click",function(){stopRecording(false);});
  cancelRecBtn.addEventListener("click",function(){stopRecording(true);});
}

// ---- Walkie-talkie: arrivo di un messaggio vocale altrui ad app aperta ----
// Solo canale "stations" (l'unico con audio). Chiamata da core.js (listener
// chatRef) per ogni nuovo messaggio audio non mandato da questo stesso
// dispositivo. Lo riproduce subito da solo (come una radio) e mostra un
// popup con riascolta/rispondi/chiudi, come da richiesta. Su web funziona
// solo ad app aperta (in primo piano o in una scheda ancora attiva): un
// browser non puo' forzare altoparlante/autoplay ad app completamente
// chiusa, quello lo fa solo l'app Android nativa (vedi
// OmniaMessagingService.java + ChatAudioService.java).
export function _onIncomingChatAudio(msg,msgId){
  try{
    const old=document.getElementById("_chatIncomingPopup");
    if(old)old.remove();

    const overlay=document.createElement("div");
    overlay.id="_chatIncomingPopup";
    overlay.style.cssText="position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9997;display:flex;align-items:flex-end;justify-content:center";

    const modal=document.createElement("div");
    modal.style.cssText="background:var(--bg);border-radius:16px 16px 0 0;padding:20px 18px calc(20px + env(safe-area-inset-bottom));width:100%;max-width:480px;box-shadow:0 -4px 24px rgba(0,0,0,.25)";
    const directTo=(msg.to&&msg.to!=="all")?String(msg.to):"";
    modal.innerHTML='<div style="font-size:15px;font-weight:700;margin-bottom:4px">🎙️ Messaggio vocale'
      +(directTo?' <span style="font-size:11px;background:var(--warning-bg);color:var(--warning-text);border-radius:5px;padding:2px 6px">\uD83D\uDD12 solo per te</span>':'')
      +'</div>'
      +'<div style="font-size:13px;color:var(--text2);margin-bottom:14px">da '+_escapeHtml(_etichettaMittente(msg))+'</div>';

    const audio=document.createElement("audio");
    audio.src=msg.audioData||("https://europe-west1-app-segnalazioni-omnia-roseto.cloudfunctions.net/getChatAudio?id="+encodeURIComponent(msgId));
    audio.style.display="none";
    modal.appendChild(audio);

    // Risposta a voce senza uscire dal popup. Prima l'unico modo di rispondere
    // era "Rispondi", che chiude e riporta al pannello: chi ha appena sentito
    // una chiamata radio deve poter rispondere subito, non navigare.
    const radioBtn=document.createElement("button");radioBtn.type="button";
    radioBtn.style.cssText="width:100%;min-height:92px;padding:16px 12px;font-size:15px;font-weight:700;border:none;"
      +"border-radius:12px;background:#4a4a46;color:#fff;margin-bottom:10px;cursor:pointer;"
      +"touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;transition:background .12s";
    function facciaRadio(bg,testo){radioBtn.style.background=bg;radioBtn.textContent=testo;}
    function radioPronta(testo){facciaRadio("#4a4a46",testo||"🎙️ RISPONDI VIA RADIO — tieni premuto");}
    function radioProntaTraUnPo(testo,ms){
      radioPronta(testo);
      setTimeout(function(){if(!rispostaRadio.isRecording())radioPronta();},ms||2500);
    }
    radioPronta();
    const rispostaRadio=createRadioRecorder({
      onStart:function(){facciaRadio("#c0392b","🔴 STAI RISPONDENDO — rilascia per inviare · 0:00");},
      onTick:function(sec){
        const mm=Math.floor(sec/60),ss=sec%60;
        facciaRadio("#c0392b","🔴 STAI RISPONDENDO — rilascia per inviare · "+mm+":"+String(ss).padStart(2,"0"));
      },
      onSending:function(){radioPronta("invio in corso…");},
      onSent:function(){
        radioPronta("✓ risposta inviata");
        // Chi ha risposto ha finito: il popup si toglie di mezzo da solo.
        setTimeout(close,1200);
      },
      onTooShort:function(){radioProntaTraUnPo("tieni premuto mentre parli");},
      onError:function(msg){radioProntaTraUnPo(msg,4000);},
      onIdle:function(){radioPronta();}
    });
    radioBtn.addEventListener("pointerdown",function(e){e.preventDefault();rispostaRadio.start();});
    radioBtn.addEventListener("contextmenu",function(e){e.preventDefault();});
    modal.appendChild(radioBtn);

    // Bersagli grandi, non pulsantini in fila: si usa in piedi, spesso con le
    // mani bagnate. Icona sopra e parola sotto, come i riquadri del pannello.
    const btnRow=document.createElement("div");
    btnRow.className="popup-azioni";
    function azione(icona,parola){
      const b=document.createElement("button");b.type="button";
      b.innerHTML='<span style="font-size:22px;line-height:1">'+icona+'</span><span>'+parola+'</span>';
      return b;
    }
    const replayBtn=azione("🔁","Riascolta");
    const replyBtn=azione("💬","Chat");
    const closeBtn=azione("✕","Chiudi");
    btnRow.appendChild(replayBtn);btnRow.appendChild(replyBtn);btnRow.appendChild(closeBtn);
    modal.appendChild(btnRow);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    function close(){try{audio.pause();}catch(e){}overlay.remove();}
    replayBtn.addEventListener("click",function(){audio.currentTime=0;audio.play().catch(function(){});});
    closeBtn.addEventListener("click",close);
    replyBtn.addEventListener("click",function(){
      close();
      if(stationMode){window._stationChatOpen=true;render("station");}
      else{window.currentRole="operator";window.activeDashTab="chat";render("dashboard");}
    });

    // Dentro l'app la riproduzione la fa il servizio nativo (ChatAudioService,
    // canale ALARM: altoparlante, e funziona anche ad app chiusa). Suonare
    // anche qui farebbe sentire lo stesso messaggio due volte, sfasato. Il
    // popup resta comunque, con "Riascolta" per chi non ha capito bene.
    // Sul web invece si riproduce qui: l'autoplay passa quasi sempre, perche'
    // a questa schermata si arriva solo dopo login o attivazione, quindi un
    // tocco c'e' gia' stato. Se venisse bloccato resta il pulsante.
    if(!IS_NATIVE_APP)audio.play().catch(function(){});
  }catch(e){
    _sentryCapture(e);
  }
}

// Nota sul reset serale: i messaggi non vengono MAI cancellati dal database
// in nessuno dei due canali (vedi resetChatSerale e resetChatEsternaSerale
// in functions/index.js, che aggiornano solo un timestamp condiviso a
// testa). Postazioni/operatori/coordinatore/CP/forze dell'ordine vedono
// sempre e solo i messaggi da quel momento in poi nei canali a cui hanno
// accesso; SOLO l'admin (window.isAdmin, claim Firebase role:"admin") vede
// sempre tutto lo storico di entrambe, senza filtro e senza bisogno di
// premere nulla.
