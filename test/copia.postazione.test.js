// La copia delle segnalazioni per i tablet: solo la propria zona, senza i
// dati di chi ha segnalato. Vedi functions/copiaPostazione.js.
import { describe, it, expect } from "vitest";
import { copiaRidotta, aggiornamentiCopia, copieDaZero } from "../functions/copiaPostazione.js";

const SEGN = {
  id: 1, type: "pericolo", sub: "Correnti", zone: "P.12 – Lido La Vela", ts: "t", status: "aperta",
  notes: "n", phone: "3281234567", author: "Mario Rossi", gps: { lat: 1, lng: 2 },
  photo: "data:image/jpeg;base64,AA",
  childCase: { direction: "perso", name: "Luca", reporterPhone: "333", age: "5" },
};

describe("copiaRidotta", () => {
  it("toglie telefono, nome di chi segnala, GPS e i dettagli del minore", () => {
    const c = copiaRidotta(SEGN);
    expect(c.phone).toBeUndefined();
    expect(c.author).toBeUndefined();
    expect(c.gps).toBeUndefined();
    expect(c.childCase).toEqual({ direction: "perso" });
    expect(JSON.stringify(c)).not.toContain("Luca");
  });
  it("tiene quello che il pannello usa", () => {
    const c = copiaRidotta({ ...SEGN, presaInCarico: { da: "P.12", ts: "x" } });
    for (const k of ["id", "type", "sub", "zone", "ts", "status", "notes", "photo", "presaInCarico"]) expect(c[k], k).toBeDefined();
  });
});

describe("aggiornamentiCopia", () => {
  it("nuova segnalazione: copia nella sua postazione", () => {
    const u = aggiornamentiCopia("k", null, SEGN);
    expect(Object.keys(u)).toEqual(["reportsPostazione/12/k"]);
  });
  it("segnalazione cancellata: via anche la copia", () => {
    expect(aggiornamentiCopia("k", SEGN, null)).toEqual({ "reportsPostazione/12/k": null });
  });
  it("zona cambiata: tolta dalla vecchia, messa nella nuova", () => {
    const u = aggiornamentiCopia("k", SEGN, { ...SEGN, zone: "P.20 – Lido Azzurra" });
    expect(u["reportsPostazione/12/k"]).toBeNull();
    expect(u["reportsPostazione/20/k"]).toBeTruthy();
  });
  it("zona senza postazione: nessuna copia", () => {
    expect(aggiornamentiCopia("k", null, { ...SEGN, zone: "Spiaggia libera / Area non concessionata" })).toEqual({});
  });
});

describe("copieDaZero", () => {
  it("raggruppa per postazione", () => {
    const t = copieDaZero({ a: SEGN, b: { ...SEGN, zone: "P.20 – X" }, c: { ...SEGN, zone: "Zona non specificata" } });
    expect(Object.keys(t).sort()).toEqual(["12", "20"]);
    expect(Object.keys(t["12"])).toEqual(["a"]);
  });
});
