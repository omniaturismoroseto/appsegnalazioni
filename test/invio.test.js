// Senza rete un invio resta appeso: l'utente deve saperlo, e non deve poter
// mandare due volte la stessa emergenza.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { seguiInvio } from "../js/invio.js";

const avviso = () => document.querySelector(".inv-avviso");
function appesa() { let ok, no; const p = new Promise((a, b) => { ok = a; no = b; }); return { p, ok, no }; }

describe("un invio che non arriva lo dice", () => {
  beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = ""; });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it("conferma rapida: nessun avviso", async () => {
    const esito = await seguiInvio(Promise.resolve("k"));
    vi.advanceTimersByTime(20000);
    expect(esito).toEqual({ valore: "k", tardi: false });
    expect(avviso()).toBeNull();
  });
  it("nessuna conferma: avviso con 112, poi si chiude quando arriva", async () => {
    const { p, ok } = appesa(), lento = vi.fn();
    const r = seguiInvio(p, { cosa: "Emergenza", lento });
    vi.advanceTimersByTime(7900);
    expect(avviso()).toBeNull();
    vi.advanceTimersByTime(200);
    expect(avviso().textContent).toContain("Emergenza NON ancora inviata");
    expect(avviso().querySelector('a[href="tel:112"]')).not.toBeNull();
    expect(lento).toHaveBeenCalledTimes(1);
    ok("k");
    expect(await r).toEqual({ valore: "k", tardi: true });
    expect(avviso().textContent).toContain("inviata");
    vi.advanceTimersByTime(6100);
    expect(avviso()).toBeNull();
  });
  it("dispositivo scollegato: avviso quasi subito", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    seguiInvio(appesa().p);
    vi.advanceTimersByTime(700);
    expect(avviso()).not.toBeNull();
  });
  it("rifiuto: l'errore passa e l'avviso sparisce", async () => {
    const { p, no } = appesa();
    const r = seguiInvio(p);
    vi.advanceTimersByTime(9000);
    no(new Error("x"));
    await expect(r).rejects.toThrow("x");
    expect(avviso()).toBeNull();
  });
});
