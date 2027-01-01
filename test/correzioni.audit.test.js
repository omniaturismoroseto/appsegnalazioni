// Le correzioni dell'esame di sicurezza e usabilita' di novembre 2026.
//
// Ognuno di questi controlli tiene chiuso un buco che era aperto davvero. Le
// regole del database si provano per intero sull'emulatore (vedi
// test/emulatore/regole.emulatore.mjs, che va lanciato a mano): qui si
// controlla, a ogni test automatico, che i punti decisivi non spariscano da
// database.rules.json con una modifica distratta.
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { titoloSegnalazione } from "../functions/titolo.js";
import { idDispositivoValido } from "../functions/idDispositivo.js";
import { _chatPerRuolo, _schedaCambiata } from "../js/core.js";

const RADICE = join(import.meta.dirname, "..");
const leggi = (p) => readFileSync(join(RADICE, p), "utf8");
const REGOLE = JSON.parse(leggi("database.rules.json")).rules;

// Il ruolo scritto nel token non basta: la scheda del tablet dev'essere ancora
// abilitata, e per quella postazione.
const SCHEDA = "root.child('stationDevices').child(auth.uid)";
const TABLET_ATTIVO = "!auth.uid.contains('/') && " + SCHEDA + ".child('enabled').val() === true && " + SCHEDA + ".child('station').val() + '' === auth.token.station";

describe("regole: chi senza account crea una segnalazione non comanda la sirena", () => {
  const v = REGOLE.reports.$reportId[".validate"];
  it("'minore in acqua' (sirena a schermo intero) solo da una postazione", () => {
    expect(v).toContain("newData.child('childCase/inAcqua').val() !== true || data.child('childCase/inAcqua').val() === true || (auth != null && auth.token.role === 'station' && " + TABLET_ATTIVO + ")");
  });
  it("allarme rapido solo da una postazione", () => {
    expect(v).toContain("newData.child('quickAlert').val() !== true || data.child('quickAlert').val() === true || (auth != null && auth.token.role === 'station' && " + TABLET_ATTIVO + ")");
  });
  it("niente 'presa in carico' gia' alla creazione (fermerebbe le ripetizioni)", () => {
    expect(v).toContain("(!newData.hasChild('presaInCarico') || data.exists())");
  });
  it("la foto e' un'immagine incorporata, non un link", () => {
    expect(v).toContain("newData.child('photo').val().beginsWith('data:image/')");
  });
  it("niente campi fuori elenco", () => {
    expect(REGOLE.reports.$reportId.$campo[".validate"]).toMatch(/^\$campo\.matches\(/);
  });
});

describe("regole: un operatore non si prende i permessi di altri", () => {
  it("in operatorTokens si scrive solo con il proprio uid", () => {
    const w = REGOLE.operatorTokens.$tokenId[".write"];
    expect(w).toContain("newData.child('uid').val() === auth.uid");
    expect(REGOLE.operatorTokens.$tokenId[".validate"]).toContain("'uid'");
  });
  it("attivare un dispositivo di postazione: solo admin e coordinatore", () => {
    // L'elenco intero contiene i codici di accesso dei tablet: solo admin e
    // coordinatore.
    for (const r of ["operator", "cp", "forze_ordine", "station"]) {
      expect(REGOLE.stationDevices[".read"]).not.toContain("'" + r + "'");
    }
    const d = REGOLE.stationDevices.$deviceId;
    for (const r of ["operator", "cp", "forze_ordine"]) {
      expect(d[".write"]).not.toContain("'" + r + "'");
      expect(d[".validate"]).not.toContain("'" + r + "'");
    }
  });
  it("contatti di emergenza: la riga admin la tocca solo l'admin", () => {
    const c = REGOLE.config.emergencyContacts;
    expect(c.admin[".write"]).toBe("auth != null && auth.token.role === 'admin'");
    expect(c.coordinator[".write"]).not.toContain("'operator'");
    expect(c[".read"]).not.toContain("'operator'");
  });
});

describe("titolo della notifica", () => {
  it("un ritrovamento non si annuncia come scomparsa", () => {
    expect(titoloSegnalazione({ childCase: { direction: "trovato" } })).toBe("🙋 MINORE RITROVATO");
    expect(titoloSegnalazione({ childCase: { direction: "perso" } })).toBe("🚨 MINORE SMARRITO");
  });
  it("segnalazioni normali e ripetizioni come prima", () => {
    expect(titoloSegnalazione({ type: "pericolo", sub: "Vento Forte" })).toBe("🚨 PERICOLO — Vento Forte");
    expect(titoloSegnalazione({ type: "emergenza" }, { repeat: true })).toBe("🔁 ANCORA APERTA · 🚨 EMERGENZA");
  });
});

describe("app", () => {
  it("il logout spegne le push del telefono prima di uscire", () => {
    const s = leggi("js/pages-operator.js");
    expect(s).toMatch(/disableOperatorPush\(\)[\s\S]{0,80}signOut\(\)/);
  });
  it("dopo il login le push si attivano subito", () => {
    expect(leggi("js/pages-public.js")).toMatch(/signInWithEmailAndPassword[\s\S]{0,600}enableOperatorPush\(\)/);
  });
  it("la foto di una segnalazione si mostra solo se e' un'immagine incorporata", () => {
    expect(leggi("js/pages-operator.js")).toContain('r.photo.indexOf("data:image/")===0');
  });
  it("il nome della postazione non entra grezzo nell'onclick della mappa", () => {
    const s = leggi("js/map.js");
    expect(s).toContain("_escapeHtml(JSON.stringify(zoneLabel))");
    expect(s).not.toContain("_segnalaPostazione('\"+zoneLabel");
  });
  it("segnalare dalla mappa non toglie il ruolo all'operatore", () => {
    expect(leggi("js/core.js")).toContain('if(window.currentRole!=="operator")window.currentRole="public"');
  });
});

describe("notifiche web e manifest", () => {
  const sw = leggi("public/firebase-messaging-sw.js");
  it("niente doppia notifica per i messaggi che l'SDK mostra gia'", () => {
    expect(sw).toContain("if (payload.notification) return;");
  });
  it("le immagini indicate esistono", () => {
    const manifest = JSON.parse(leggi("public/manifest.json"));
    const percorsi = [...(manifest.icons || []), ...(manifest.screenshots || [])].map((i) => i.src);
    percorsi.push(...[...sw.matchAll(/"(\/appsegnalazioni\/[^"]+\.png)"/g)].map((m) => m[1]));
    expect(percorsi.length).toBeGreaterThan(3);
    for (const p of percorsi) {
      expect(existsSync(join(RADICE, "public", p.replace("/appsegnalazioni/", ""))), p).toBe(true);
    }
  });
});

// ---- Seconda tornata ----
import { testoSegnalazione } from "../functions/titolo.js";

describe("il nome del minore non finisce sulla schermata di blocco", () => {
  it("la notifica di un minore usa eta' e abbigliamento, non le note", () => {
    const t = testoSegnalazione({
      zone: "P.12 – Lido La Vela",
      notes: "Età: 5 · Nome bambino: Luca",
      childCase: { direction: "perso", age: "5", clothing: "costume rosso", name: "Luca" },
    });
    expect(t).not.toContain("Luca");
    expect(t).toContain("Età: 5");
    expect(t).toContain("costume rosso");
  });
  it("le altre segnalazioni restano come prima", () => {
    expect(testoSegnalazione({ sub: "Vento Forte", zone: "P.12", notes: "raffiche" })).toBe("Vento Forte · 📍 P.12 · raffiche");
  });
});

describe("regole della chat: ognuno firma per se'", () => {
  const chat = REGOLE.chat.messages.$msgId[".validate"];
  it("una postazione firma solo col proprio numero", () => {
    expect(chat).toContain("newData.child('authorLabel').val() === 'P.' + auth.token.station");
  });
  it("chi non e' una postazione non si presenta come tale", () => {
    expect(chat).toContain("(auth.token.role == 'station' || (newData.child('role').val() === 'operator' && !newData.hasChild('station')))");
  });
  it("in chat esterna il ruolo scritto e' quello vero", () => {
    expect(REGOLE.chatEsterna.messages.$msgId[".validate"]).toContain("newData.child('role').val() === auth.token.role");
  });
});

describe("tablet Android: l'identita' non si copia con un backup", () => {
  it("backup e trasferimento esclusi", () => {
    const m = leggi("android-app/android/app/src/main/AndroidManifest.xml");
    expect(m).toContain('android:allowBackup="false"');
    expect(m).toContain('android:dataExtractionRules="@xml/regole_estrazione_dati"');
    expect(existsSync(join(RADICE, "android-app/android/app/src/main/res/xml/regole_estrazione_dati.xml"))).toBe(true);
  });
});

describe("un tablet vale solo finche' la sua scheda e' attiva", () => {
  it("l'identificativo del dispositivo e' un nome, non un percorso", () => {
    for (const buono of ["3f0c2b1e-8a4d-4c6e-9b7a-1d2e3f4a5b6c", "kiosk_12"]) expect(idDispositivoValido(buono)).toBe(true);
    for (const no of ["a/versioneWeb", "../x", "a.b", "", " ", "a\n", null, undefined, 12, {}, "x".repeat(129)]) {
      expect(idDispositivoValido(no)).toBe(false);
    }
  });
  it("la scheda creata senza account non puo' contenere oggetti annidati", () => {
    const v = REGOLE.stationDevices.$deviceId[".validate"];
    expect(v).toContain("newData.child('versioneWeb').isString()");
    expect(v).toContain("newData.child('batteria').isNumber()");
  });
  it("ogni permesso dato al ruolo station controlla la scheda del tablet", () => {
    const nudi = [];
    const gira = (nodo, percorso) => Object.entries(nodo).forEach(([k, e]) => {
      if (typeof e === "object") return gira(e, percorso + "/" + k);
      if (percorso === "/stationDevices/$deviceId") return; // la propria scheda
      // .indexOn e' un nome; nei .validate della chat il ruolo limita la firma,
      // e il permesso lo ha gia' dato (o negato) la regola .write accanto.
      if (typeof e !== "string" || (percorso.startsWith("/chat/") && k === ".validate")) return undefined;
      return e.split(/auth\.token\.role ===? 'station'/).slice(1).forEach((coda) => {
        if (!coda.startsWith(" && " + TABLET_ATTIVO)) nudi.push(percorso + "/" + k);
      });
    });
    gira(REGOLE, "");
    expect(nudi).toEqual([]);
    expect(REGOLE.config.turniOggi.postazioni.$num[".read"]).toContain(TABLET_ATTIVO);
  });
  it("il pannello si accorge se e' stato disattivato, eliminato o spostato", () => {
    expect(_schedaCambiata({ enabled: true, station: "12" }, "12")).toBe(false);
    expect(_schedaCambiata({ enabled: true, station: 12 }, "12")).toBe(false);
    expect(_schedaCambiata({ enabled: false, station: "12" }, "12")).toBe(true);
    expect(_schedaCambiata({ enabled: true, station: "13" }, "12")).toBe(true);
    expect(_schedaCambiata(null, "12")).toBe(true);
  });
});

describe("la chat si ascolta dopo l'accesso, e solo chi puo' leggerla", () => {
  it("ogni ruolo ascolta le chat che le regole gli lasciano leggere", () => {
    for (const ruolo of ["station", "admin", "coordinator", "cp", "forze_ordine", "operator", null]) {
      const puo = (nodo) => new RegExp("role == '" + ruolo + "'").test(REGOLE[nodo].messages[".read"]);
      expect(_chatPerRuolo(ruolo)).toEqual({ interna: puo("chat"), esterna: puo("chatEsterna") });
    }
  });
});
