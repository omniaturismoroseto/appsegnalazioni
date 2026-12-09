// Pannello "🛠️ Admin" nella dashboard operatori: gestione account (elenco,
// crea, cambia ruolo, elimina). Visibile solo se window.isAdmin e' vero
// (claim Firebase role:"admin" - vedi core.js). Ruoli disponibili oltre al
// normale "Operatore": admin, coordinator, cp (Capitaneria di Porto),
// forze_ordine - vedi setAccountRole/listOperatorAccounts/
// createOperatorAccount/deleteOperatorAccount in functions/index.js.
// promoteToAdmin resta solo per il bootstrap del primissimo admin (vedi
// _promoteSelfBootstrap sotto).
import { ROLE_LABELS, _escapeHtml, _getAuth, renderPage } from "./core.js";

const FN_BASE="https://europe-west1-app-segnalazioni-omnia-roseto.cloudfunctions.net/";

// Le Cloud Function "onCall" usano un protocollo preciso ma documentato e
// richiamabile anche con un fetch semplice (senza SDK Functions, che
// questa app non carica - vedi _activateStationMode per lo stesso schema):
// corpo {data:...}, header Authorization col token dell'utente per le
// funzioni che controllano request.auth (qui serve sempre, sono tutte
// riservate agli admin).
export async function _callAdminFn(name,data){
  const a=_getAuth();
  const user=a&&a.currentUser;
  if(!user)throw new Error("Sessione non valida, rifai il login");
  const idToken=await user.getIdToken();
  const resp=await fetch(FN_BASE+name,{
    method:"POST",
    headers:{"Content-Type":"application/json","Authorization":"Bearer "+idToken},
    body:JSON.stringify({data:data||{}})
  });
  const j=await resp.json();
  if(j.error)throw new Error(j.error.message||"Errore");
  return j.result;
}

// Bootstrap del primo admin (vedi bottone "Diventa admin" in
// renderDashboard, pages-operator.js): promuove SE STESSI, funziona solo
// se non esiste ancora nessun admin (controllo lato server). Dopo il
// successo, aggiorna subito window.isAdmin forzando un refresh del token -
// altrimenti la sessione corrente resterebbe col claim vecchio in cache
// fino a un'ora.
export function _promoteSelfBootstrap(email){
  return _callAdminFn("promoteToAdmin",{email}).then(function(res){
    return _refreshAdminClaim().then(function(){return res;});
  });
}

export function _refreshAdminClaim(){
  const a=_getAuth();
  const user=a&&a.currentUser;
  if(!user)return Promise.resolve();
  return user.getIdTokenResult(true).then(function(res){
    window.userRole=(res.claims&&res.claims.role)||null;
    window.isAdmin=window.userRole==="admin";
    renderPage();
  });
}

function _fmtDate(iso){
  if(!iso)return "mai";
  try{return new Date(iso).toLocaleString("it-IT",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"});}catch(e){return iso;}
}

// Tipi di account oltre al normale "Operatore" (nessun ruolo speciale).
// Le funzioni specifiche per ciascuno restano da definire; per ora l'unica
// regola gia' attiva e' che CP e forze dell'ordine non vedono mai la chat
// (ne' testo ne' vocali) - vedi database.rules.json e pages-operator.js.
// ROLE_LABELS vive ora in core.js: la usa anche la chat, e tenerla qui
// obbligava l'app di postazione a caricarsi il pannello di gestione account.
// "Operatore" non e' piu' la voce vuota del menu: e' un ruolo come gli altri
// (ROLE_LABELS.operator). La voce vuota voleva dire "nessun claim", che ora
// non da' accesso a niente - lasciarla nel menu avrebbe permesso di
// disabilitare un account per sbaglio credendo di declassarlo.
function _roleOptionsHtml(selected){
  let html="";
  const sel=selected||"operator";
  Object.keys(ROLE_LABELS).forEach(function(k){
    html+='<option value="'+k+'"'+(sel===k?" selected":"")+'>'+_escapeHtml(ROLE_LABELS[k])+'</option>';
  });
  return html;
}

export function renderAdminPanel(page){
  const wrap=document.createElement("div");

  const newBox=document.createElement("div");
  newBox.style.cssText="background:var(--bg2);border-radius:var(--radius-lg);padding:14px;margin-bottom:14px";
  newBox.innerHTML='<h3 style="font-size:13px;font-weight:700;margin-bottom:10px">➕ Nuovo account operatore</h3>';
  const emailInput=document.createElement("input");
  emailInput.type="email";emailInput.placeholder="email@esempio.it";
  emailInput.style.cssText="margin-bottom:8px";
  const passInput=document.createElement("input");
  passInput.type="password";passInput.placeholder="Password (minimo 6 caratteri)";
  passInput.style.cssText="margin-bottom:8px";
  const roleSelect=document.createElement("select");
  roleSelect.innerHTML=_roleOptionsHtml(null);
  roleSelect.style.cssText="margin-bottom:10px";
  const createBtn=document.createElement("button");createBtn.type="button";
  createBtn.className="btn-primary";createBtn.style.cssText="width:auto;padding:8px 16px;font-size:13px";
  createBtn.textContent="Crea account";
  const createMsg=document.createElement("div");createMsg.style.cssText="font-size:12px;margin-top:8px";
  newBox.appendChild(emailInput);newBox.appendChild(passInput);newBox.appendChild(roleSelect);newBox.appendChild(createBtn);newBox.appendChild(createMsg);
  wrap.appendChild(newBox);

  // Riempie il ruolo mancante sugli account nati prima che il ruolo base si
  // scrivesse per esteso. Va premuto una volta, dopo il deploy delle funzioni
  // e prima di quello delle regole nuove; si puo' ripremere senza danno.
  // Finito, nell'elenco qui sotto non deve restare nessun "SENZA RUOLO".
  const migraBox=document.createElement("div");
  migraBox.style.cssText="background:var(--bg2);border-radius:var(--radius-lg);padding:14px;margin-bottom:14px";
  const migraTit=document.createElement("h3");
  migraTit.style.cssText="font-size:13px;font-weight:700;margin-bottom:6px";
  migraTit.textContent="\uD83D\uDD11 Ruolo base sugli account esistenti";
  migraBox.appendChild(migraTit);
  const migraNota=document.createElement("p");
  migraNota.style.cssText="font-size:12px;color:var(--text2);margin:0 0 10px;line-height:1.5";
  migraNota.textContent="Gli account creati prima non hanno un ruolo scritto, e con le regole nuove non leggono niente. Questo assegna loro il ruolo Operatore. Si può premere più volte.";
  migraBox.appendChild(migraNota);
  const migraBtn=document.createElement("button");migraBtn.type="button";
  migraBtn.className="btn-primary";migraBtn.style.cssText="width:auto;padding:8px 16px;font-size:13px";
  migraBtn.textContent="Assegna ruolo base";
  const migraMsg=document.createElement("div");migraMsg.style.cssText="font-size:12px;margin-top:8px";
  migraBtn.addEventListener("click",function(){
    migraBtn.disabled=true;migraMsg.textContent="Assegnazione in corso\u2026";migraMsg.style.color="var(--text2)";
    _callAdminFn("assegnaRuoloBase").then(function(res){
      migraMsg.textContent="\u2705 "+(res.aggiornati||0)+" account aggiornati su "+(res.totale||0)+".";
      migraMsg.style.color="var(--success-text)";
      migraBtn.disabled=false;
      refreshList();
    }).catch(function(e){
      migraMsg.textContent="Errore: "+e.message;migraMsg.style.color="var(--danger-text)";
      migraBtn.disabled=false;
    });
  });
  migraBox.appendChild(migraBtn);migraBox.appendChild(migraMsg);
  wrap.appendChild(migraBox);

  // I tablet leggono una copia delle segnalazioni della propria postazione,
  // che il server tiene aggiornata a ogni modifica e rifa' da capo ogni notte.
  // Subito dopo il primo deploy quella copia non esiste ancora: senza questo
  // pulsante le segnalazioni gia' aperte comparirebbero sui tablet solo
  // domattina. Si puo' ripremere senza danno.
  const copieBox=document.createElement("div");
  copieBox.style.cssText="background:var(--bg2);border-radius:var(--radius-lg);padding:14px;margin-bottom:14px";
  const copieTit=document.createElement("h3");
  copieTit.style.cssText="font-size:13px;font-weight:700;margin-bottom:6px";
  copieTit.textContent="\uD83D\uDCF1 Segnalazioni sui tablet di postazione";
  copieBox.appendChild(copieTit);
  const copieNota=document.createElement("p");
  copieNota.style.cssText="font-size:12px;color:var(--text2);margin:0 0 10px;line-height:1.5";
  copieNota.textContent="Ogni tablet vede solo le segnalazioni della propria postazione, senza telefono e posizione di chi le ha mandate. La copia si aggiorna da sola; questo la ricostruisce subito, per esempio dopo un aggiornamento. Si può premere più volte.";
  copieBox.appendChild(copieNota);
  const copieBtn=document.createElement("button");copieBtn.type="button";
  copieBtn.className="btn-primary";copieBtn.style.cssText="width:auto;padding:8px 16px;font-size:13px";
  copieBtn.textContent="Ricostruisci copie";
  const copieMsg=document.createElement("div");copieMsg.style.cssText="font-size:12px;margin-top:8px";
  copieBtn.addEventListener("click",function(){
    copieBtn.disabled=true;copieMsg.textContent="Ricostruzione in corso\u2026";copieMsg.style.color="var(--text2)";
    _callAdminFn("ricostruisciCopiePostazioni").then(function(res){
      copieMsg.textContent="\u2705 "+(res.copiate||0)+" segnalazioni copiate sui tablet.";
      copieMsg.style.color="var(--success-text)";
      copieBtn.disabled=false;
    }).catch(function(e){
      copieMsg.textContent="Errore: "+e.message;copieMsg.style.color="var(--danger-text)";
      copieBtn.disabled=false;
    });
  });
  copieBox.appendChild(copieBtn);copieBox.appendChild(copieMsg);
  wrap.appendChild(copieBox);

  const list=document.createElement("div");
  list.className="reports-list";
  list.innerHTML='<div style="text-align:center;color:var(--text3);font-size:12px;padding:20px">Caricamento account...</div>';
  wrap.appendChild(list);

  page.appendChild(wrap);

  function refreshList(){
    list.innerHTML='<div style="text-align:center;color:var(--text3);font-size:12px;padding:20px">Caricamento account...</div>';
    _callAdminFn("listOperatorAccounts").then(function(res){
      const accounts=(res.accounts||[]).sort(function(a,b){return (a.email||"").localeCompare(b.email||"");});
      if(!accounts.length){list.innerHTML='<div class="empty">Nessun account trovato.</div>';return;}
      list.innerHTML="";
      accounts.forEach(function(acc){
        const roleLabel=acc.role?ROLE_LABELS[acc.role]||acc.role:null;
        const card=document.createElement("div");
        card.className="report-card";
        card.innerHTML='<div class="report-top"><div class="report-body">'
          +'<strong style="font-size:13.5px">'+_escapeHtml(acc.email||acc.uid)+'</strong>'
          +(roleLabel
            ?' <span class="badge" style="background:var(--info-bg);color:var(--info-text)">'+_escapeHtml(roleLabel.toUpperCase())+'</span>'
            // Un account senza ruolo e' nato prima che il ruolo base si
            // scrivesse per esteso: con le regole nuove non legge niente.
            // Si vede qui, cosi' si sa quando non ne resta piu' nessuno.
            :' <span class="badge" style="background:var(--danger-bg);color:var(--danger-text)">\u26A0\uFE0F SENZA RUOLO</span>')
          +(acc.owner?' <span class="badge" style="background:var(--bg2);color:var(--text2)">🔒 PRINCIPALE</span>':'')
          +(acc.disabled?' <span class="badge" style="background:var(--danger-bg);color:var(--danger-text)">DISATTIVATO</span>':'')
          +'<div class="report-meta">Creato: '+_fmtDate(acc.createdAt)+' &middot; Ultimo accesso: '+_fmtDate(acc.lastSignIn)+'</div>'
          +'</div></div>';
        const actions=document.createElement("div");
        actions.style.cssText="display:flex;align-items:center;gap:6px;margin-top:8px;flex-wrap:wrap";

        // Sull'account principale i controlli non compaiono proprio, invece di
        // mostrarli e lasciare che la chiamata fallisca. Il divieto vero non e'
        // qui ma nelle Cloud Function (OWNER_EMAIL in functions/index.js): queste
        // callable sono raggiungibili anche senza passare da questo pannello.
        if(acc.owner){
          const lock=document.createElement("span");
          lock.style.cssText="font-size:12px;color:var(--text3);line-height:1.4";
          lock.textContent="🔒 Account principale: non eliminabile, resta sempre admin.";
          actions.appendChild(lock);
        }else{
          const roleSel=document.createElement("select");
          roleSel.style.cssText="font-size:12px;padding:4px 8px";
          roleSel.innerHTML=_roleOptionsHtml(acc.role);
          roleSel.addEventListener("change",function(){
            roleSel.disabled=true;
            _callAdminFn("setAccountRole",{uid:acc.uid,role:roleSel.value||null}).then(function(){
              refreshList();
            }).catch(function(e){alert("Errore: "+e.message);roleSel.disabled=false;refreshList();});
          });
          actions.appendChild(roleSel);

          const delBtn=document.createElement("button");delBtn.type="button";
          delBtn.className="action-btn del";delBtn.textContent="Elimina";
          delBtn.addEventListener("click",function(){
            if(!confirm("Eliminare definitivamente l'account "+(acc.email||acc.uid)+"?"))return;
            delBtn.disabled=true;
            _callAdminFn("deleteOperatorAccount",{uid:acc.uid}).then(function(){
              refreshList();
            }).catch(function(e){alert("Errore: "+e.message);delBtn.disabled=false;});
          });
          actions.appendChild(delBtn);
        }

        card.appendChild(actions);
        list.appendChild(card);
      });
    }).catch(function(e){
      list.innerHTML='<div class="empty">Errore nel caricamento: '+_escapeHtml(e.message||e)+'</div>';
    });
  }
  refreshList();

  createBtn.addEventListener("click",function(){
    const email=emailInput.value.trim();
    const password=passInput.value;
    if(!email||!password){createMsg.textContent="Inserisci email e password.";createMsg.style.color="var(--danger-text)";return;}
    createBtn.disabled=true;createMsg.textContent="";
    _callAdminFn("createOperatorAccount",{email,password,role:roleSelect.value||null}).then(function(){
      emailInput.value="";passInput.value="";roleSelect.value="";
      createMsg.textContent="✅ Account creato.";createMsg.style.color="var(--success-text)";
      createBtn.disabled=false;
      refreshList();
    }).catch(function(e){
      createMsg.textContent="Errore: "+e.message;createMsg.style.color="var(--danger-text)";
      createBtn.disabled=false;
    });
  });
}
