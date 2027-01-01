// L'identificativo di un tablet e' un nome solo, mai un percorso.
//
// Finisce dentro ref("stationDevices/" + deviceId): una barra lo farebbe
// puntare a un sotto-nodo invece che alla scheda del dispositivo, e la scheda
// e' l'unica cosa che le regole del database proteggono. Lettere, numeri,
// trattino e trattino basso bastano per tutti gli identificativi in uso: gli
// UUID generati dal tablet e quelli consegnati dal kiosk.
function idDispositivoValido(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

module.exports = { idDispositivoValido };
