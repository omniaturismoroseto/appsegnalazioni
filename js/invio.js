// Un invio che non arriva deve dirlo.
//
// Senza rete Firebase non da' errore: tiene la scrittura in coda e la promessa
// resta appesa finche' la connessione non torna. Chi aveva premuto "Invia" o
// EMERGENZA vedeva "invio in corso" per sempre, convinto che qualcuno stesse
// arrivando. Qui, se il server non conferma entro pochi secondi, compare un
// avviso con i numeri da chiamare: la voce passa spesso dove i dati no.
//
// La scrittura non si annulla e non si ripete: e' gia' in coda e parte da sola
// al ritorno della rete. Rimandarla creerebbe due segnalazioni.
import { PHONE } from "./core.js";

const ATTESA_MS=8000;          // rete lenta ma presente: non gridare al lupo
const ATTESA_SENZA_RETE_MS=600; // il dispositivo sa gia' di essere scollegato

function _attesa(){
  return (typeof navigator!=="undefined"&&navigator.onLine===false)?ATTESA_SENZA_RETE_MS:ATTESA_MS;
}

function _chiama(testo,tel){
  const a=document.createElement("a");
  a.className="inv-chiama";a.href="tel:"+tel;a.textContent=testo;
  return a;
}

function _mostra(cosa,inAlto){
  const box=document.createElement("div");
  box.className="inv-avviso"+(inAlto?" inv-avviso--alto":"");
  box.setAttribute("role","alert");
  const titolo=document.createElement("div");
  titolo.className="inv-titolo";titolo.textContent="⚠️ "+cosa+" NON ancora inviata";
  const testo=document.createElement("p");
  testo.className="inv-testo";
  testo.textContent="Manca la connessione. Se c'è pericolo telefona subito, non aspettare. Partirà da sola quando torna la rete: tieni aperta l'app.";
  const numeri=document.createElement("div");
  numeri.className="inv-numeri";
  numeri.appendChild(_chiama("📞 Chiama 112","112"));
  numeri.appendChild(_chiama("📞 Omnia "+PHONE.replace(/^\+39/,""),PHONE));
  box.appendChild(titolo);box.appendChild(testo);box.appendChild(numeri);
  document.body.appendChild(box);
  return box;
}

// Segue un invio. Risponde come la promessa ricevuta, con in piu' "tardi":
// true se l'avviso era comparso, cosi' chi chiama sa che l'utente nel
// frattempo puo' essere andato altrove.
//   cosa:   "Segnalazione", "Emergenza"...
//   inAlto: avviso in cima (sul pannello in fondo c'e' il pulsante EMERGENZA)
//   lento:  chiamata quando compare l'avviso
export function seguiInvio(promessa,opzioni){
  const o=opzioni||{};
  let box=null;
  const timer=setTimeout(function(){
    box=_mostra(o.cosa||"Segnalazione",o.inAlto);
    if(o.lento)o.lento();
  },_attesa());
  return promessa.then(function(valore){
    clearTimeout(timer);
    if(box){
      box.classList.add("inv-avviso--ok");
      box.textContent="✅ "+(o.cosa||"Segnalazione")+" inviata: la connessione è tornata.";
      setTimeout(function(){box.remove();},6000);
    }
    return {valore:valore,tardi:!!box};
  },function(e){
    clearTimeout(timer);
    if(box)box.remove();
    throw e;
  });
}
