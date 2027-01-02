import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ridisegnaQuandoPuoi, bozzaSalvata, staUsando } from "../js/bozza.js";
import { renderMinoreForm } from "../js/pages-public.js";

const pagina = () => document.getElementById("page");
function scrivi(campo, testo) {
  campo.value = testo;
  campo.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("i dati in arrivo non cancellano quello che si sta scrivendo", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="page"><input type="text"><select></select><div class="chat-rec" style="display:none"></div></div>';
  });
  afterEach(() => vi.useRealTimers());

  it("pagina ferma: si ridisegna subito", () => {
    const r = vi.fn(); ridisegnaQuandoPuoi(r);
    expect(r).toHaveBeenCalledTimes(1);
  });
  it("bozza in corso: aspetta, e recupera quando e' stata inviata", () => {
    const campo = pagina().querySelector("input"), r = vi.fn();
    scrivi(campo, "ciao");
    ridisegnaQuandoPuoi(r);
    vi.advanceTimersByTime(60000);
    expect(r).not.toHaveBeenCalled();
    campo.value = "";
    document.dispatchEvent(new Event("pointerup"));
    vi.advanceTimersByTime(500);
    expect(r).toHaveBeenCalledTimes(1);
  });
  it("registrazione in corso: aspetta", () => {
    pagina().querySelector(".chat-rec").style.display = "flex";
    expect(staUsando(pagina())).toBe(true);
  });
  it("menu che salva da solo e campo salvato non bloccano", () => {
    pagina().querySelector("select").dispatchEvent(new Event("change", { bubbles: true }));
    expect(staUsando(pagina())).toBe(false);
    scrivi(pagina().querySelector("input"), "x");
    bozzaSalvata(pagina());
    expect(staUsando(pagina())).toBe(false);
  });
  it("una bozza dimenticata non ferma la schermata per sempre", () => {
    scrivi(pagina().querySelector("input"), "x");
    vi.advanceTimersByTime(11 * 60000);
    expect(staUsando(pagina())).toBe(false);
  });
});

describe("modulo del minore: sempre dentro i limiti del database", () => {
  it("anche riempiendo tutto, nota < 1000, autore < 100, telefono < 40", () => {
    const w = document.createElement("div");
    renderMinoreForm(w, "perso");
    const [eta, nome, chi] = [...w.querySelectorAll("input[type=text]")].map((i) => i.maxLength);
    const vestiti = w.querySelector("textarea").maxLength, tel = w.querySelector("input[type=tel]").maxLength;
    for (const n of [eta, nome, chi, vestiti, tel]) expect(n).toBeGreaterThan(0);
    expect(("Età: " + " · Abbigliamento: " + " · Nome bambino: ").length + eta + nome + vestiti).toBeLessThan(1000);
    expect("Genitore/accompagnatore: ".length + chi).toBeLessThan(100);
    expect(tel).toBeLessThan(40);
  });
});
