// I dispositivi di un account eliminato non devono piu' ricevere le
// segnalazioni (vedi functions/tokenOperatori.js). Qui Firebase Auth e' finto:
// si decide noi quali account esistono, quali sono disattivati e quali no.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { uidDaScartare, chiaviDiUid, BLOCCO } from "../functions/tokenOperatori.js";

const INDEX = join(dirname(fileURLToPath(import.meta.url)), "..", "functions", "index.js");

// getUsers finto: risponde come admin.auth().getUsers, e conta le chiamate
function authFinta(account) {
  const f = async (ids) => {
    f.chiamate.push(ids.length);
    if (ids.length > BLOCCO) throw new Error("Firebase Auth accetta al massimo 100 uid per volta");
    return {
      users: ids.filter((id) => id.uid in account).map((id) => ({ uid: id.uid, disabled: account[id.uid] === "disattivato" })),
      notFound: ids.filter((id) => !(id.uid in account)),
    };
  };
  f.chiamate = [];
  return f;
}

const righe = {
  telefonoMario:   { token: "t1", enabled: true, uid: "mario" },
  tabletMario:     { token: "t2", enabled: true, uid: "mario" },
  telefonoEx:      { token: "t3", enabled: true, uid: "exCollaboratore" },
  telefonoSospeso: { token: "t4", enabled: true, uid: "sospeso" },
  vecchiaSenzaUid: { token: "t5", enabled: true, uid: null },
  rottaVuota:      null,
};
const account = { mario: "attivo", sospeso: "disattivato" };

describe("chi non deve piu' ricevere le segnalazioni", () => {
  it("scarta gli account eliminati e quelli disattivati, tiene gli altri", async () => {
    const scarta = await uidDaScartare(righe, authFinta(account));
    expect([...scarta].sort()).toEqual(["exCollaboratore", "sospeso"]);
  });

  it("non tocca le righe vecchie senza uid: non si sa di chi siano, si avvisano", async () => {
    const scarta = await uidDaScartare(righe, authFinta(account));
    expect(scarta.has(null)).toBe(false);
    expect(scarta.size).toBe(2);
  });

  it("chiede ogni account una volta sola, anche con piu' dispositivi", async () => {
    const auth = authFinta(account);
    await uidDaScartare(righe, auth);
    expect(auth.chiamate).toEqual([3]); // mario, exCollaboratore, sospeso
  });

  it("con molti operatori chiede a blocchi da 100, come vuole Firebase Auth", async () => {
    const tante = {};
    for (let i = 0; i < 250; i++) tante["r" + i] = { token: "t" + i, enabled: true, uid: "u" + i };
    const auth = authFinta({});
    const scarta = await uidDaScartare(tante, auth);
    expect(auth.chiamate).toEqual([100, 100, 50]);
    expect(scarta.size).toBe(250);
  });

  it("senza token non chiama nemmeno Firebase Auth", async () => {
    const auth = authFinta(account);
    expect((await uidDaScartare(null, auth)).size).toBe(0);
    expect(auth.chiamate).toEqual([]);
  });

  it("se Firebase Auth non risponde l'errore risale, e chi chiama avvisa tutti", async () => {
    // Il ripiego (avvisare come prima) sta in destinatariSegnalazione: qui si
    // controlla solo che l'errore non venga inghiottito, trasformandosi in
    // un elenco vuoto o, peggio, parziale.
    const rotta = async () => { throw new Error("rete assente"); };
    await expect(uidDaScartare(righe, rotta)).rejects.toThrow("rete assente");
  });
});

describe("quali righe cancellare quando si elimina un account", () => {
  it("tutte e sole quelle di quell'account", () => {
    expect(chiaviDiUid(righe, "mario").sort()).toEqual(["tabletMario", "telefonoMario"]);
    expect(chiaviDiUid(righe, "exCollaboratore")).toEqual(["telefonoEx"]);
  });

  it("senza uid non cancella niente, nemmeno le righe senza uid", () => {
    expect(chiaviDiUid(righe, null)).toEqual([]);
    expect(chiaviDiUid(righe, "")).toEqual([]);
  });
});

describe("il server usa davvero il filtro", () => {
  // destinatariSegnalazione vive in index.js insieme a tutto Firebase, quindi
  // non si chiama da qui: si controlla almeno che il filtro sia collegato e
  // che il ripiego "nel dubbio si avvisa" ci sia.
  it("destinatariSegnalazione scarta gli uid esclusi e ha il ripiego", () => {
    const src = readFileSync(INDEX, "utf8");
    const corpo = src.slice(src.indexOf("async function destinatariSegnalazione"), src.indexOf("// ---- Cancella i token risultati morti"));
    expect(corpo).toContain("uidDaScartare(");
    expect(corpo).toContain("uidEsclusi.has(row.uid)");
    expect(corpo).toMatch(/catch \(e\)[\s\S]*si avvisano tutti/);
  });

  it("deleteOperatorAccount cancella i token dopo aver eliminato l'account", () => {
    const src = readFileSync(INDEX, "utf8");
    const corpo = src.slice(src.indexOf("exports.deleteOperatorAccount"), src.indexOf("exports.sincronizzaTurni"));
    expect(corpo.indexOf("deleteUser(uid)")).toBeGreaterThan(0);
    expect(corpo.indexOf("chiaviDiUid(")).toBeGreaterThan(corpo.indexOf("deleteUser(uid)"));
  });
});
