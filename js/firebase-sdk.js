// L'SDK Firebase, dal pacchetto npm (versione fissata in package-lock.json).
//
// Prima arrivava da cinque <script> verso www.gstatic.com in testa alle
// pagine: versione 10.13.2 del 2024, cinque richieste a un altro sito che
// bloccavano la lettura della pagina finche' non arrivavano, e un
// aggiornamento voleva dire cambiare a mano gli indirizzi. Ora sta nel
// pacchetto dell'app costruito da Vite: si scarica insieme al resto, la cache
// offline lo tiene, e npm audit lo controlla.
//
// Si usa la versione "compat", la stessa interfaccia di prima
// (firebase.database().ref(...).on(...)): il resto dell'app non cambia.
// Va importato PER PRIMO dai punti d'ingresso (boot.js, boot-postazione.js):
// core.js legge firebaseSdk appena si carica. I test non lo importano e
// usano i finti di test/setup.js.
import firebase from "firebase/compat/app";
import "firebase/compat/auth";
import "firebase/compat/database";
import "firebase/compat/messaging";
import "firebase/compat/app-check";

window.firebase = firebase;
window.firebaseSdk = firebase;
