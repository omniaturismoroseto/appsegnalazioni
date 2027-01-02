// Non ridisegnare la pagina sotto le dita di chi la sta usando.
//
// Ogni dato che arriva dal database ridisegna la schermata da zero: una
// segnalazione nuova cancellava il messaggio di chat a meta', la registrazione
// in corso, il numero appena scritto in un modulo. Qui si capisce se c'e'
// qualcosa da non perdere; se c'e', l'aggiornamento aspetta che si finisca.
//
// Dimenticata aperta, una bozza non deve pero' tenere ferma la schermata per
// sempre: dopo dieci minuti senza toccarla gli aggiornamenti riprendono.
const BOZZA_MS=10*60*1000;
const CAMPI="input[type=text],input[type=tel],input[type=email],input[type=password],input[type=number],input[type=date],textarea";

let _inAttesa=null;

function _bozzaViva(campo){
  return !!campo._toccato&&!!campo.value&&Date.now()-campo._toccato<BOZZA_MS;
}

export function staUsando(pagina){
  if(!pagina)return false;
  const attivo=document.activeElement;
  if(attivo&&pagina.contains(attivo)&&attivo.matches(CAMPI)
    &&(!attivo._toccato||Date.now()-attivo._toccato<BOZZA_MS))return true;
  // I menu delle bandiere salvano da soli appena si sceglie: non sono bozze.
  // Lo sono solo quelli che aspettano un pulsante di conferma (data-bozza).
  if(Array.prototype.some.call(pagina.querySelectorAll(CAMPI+",select[data-bozza]"),_bozzaViva))return true;
  const rec=pagina.querySelector(".chat-rec");
  if(rec&&rec.style.display!=="none")return true;
  return Array.prototype.some.call(pagina.querySelectorAll("audio"),function(a){return !a.paused&&!a.ended;});
}

// Quello che c'era scritto e' stato salvato: non e' piu' una bozza.
export function bozzaSalvata(contenitore){
  contenitore.querySelectorAll(CAMPI+",select").forEach(function(c){c._toccato=0;c.blur();});
}

// Ridisegna subito, oppure appena chi sta scrivendo ha finito.
export function ridisegnaQuandoPuoi(ridisegna){
  if(!staUsando(document.getElementById("page"))){_inAttesa=null;ridisegna();return;}
  _inAttesa=ridisegna;
}

function _riprova(){
  // Un attimo di pazienza: lasciare un campo per toccare "Invia" non deve
  // far sparire il pulsante prima che il tocco arrivi.
  setTimeout(function(){
    if(!_inAttesa||staUsando(document.getElementById("page")))return;
    const r=_inAttesa;_inAttesa=null;r();
  },400);
}
// La pagina e' stata ricostruita per un altro motivo: niente piu' da recuperare.
export function ridisegnata(){_inAttesa=null;}

function _segna(e){if(e.target&&e.target.closest&&e.target.closest("#page"))e.target._toccato=Date.now();}
document.addEventListener("input",_segna,true);
document.addEventListener("change",_segna,true);
document.addEventListener("focusout",_riprova);
document.addEventListener("pointerup",_riprova);
document.addEventListener("ended",_riprova,true);
document.addEventListener("pause",_riprova,true);
setInterval(_riprova,30000);
