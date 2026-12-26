// Identificativo casuale per un dispositivo.
//
// L'identificativo del dispositivo di postazione e' anche la "chiave" con cui
// il tablet ottiene l'accesso (getStationToken): deve essere impossibile da
// indovinare. crypto.randomUUID non c'e' sulle WebView piu' vecchie (arriva
// con Chrome 92) e il ripiego era Math.random, che non e' fatto per questo.
// crypto.getRandomValues invece c'e' ovunque l'app gira.
export function uuidCasuale(){
  if(typeof crypto!=="undefined"&&crypto.randomUUID)return crypto.randomUUID();
  var b=new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6]=(b[6]&0x0f)|0x40; // versione 4
  b[8]=(b[8]&0x3f)|0x80; // variante RFC 4122
  var h=Array.prototype.map.call(b,function(x){return (x+0x100).toString(16).slice(1);}).join("");
  return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20);
}
