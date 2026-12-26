// La pagina usa l'SDK Firebase dal pacchetto npm; il service worker delle
// notifiche (che non passa da Vite) lo carica da gstatic. Le due versioni
// devono coincidere, o pagina e service worker parlano due versioni diverse.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const root = process.cwd() + "/";
const leggi = (f) => readFileSync(root + f, "utf8");

describe("versione dell'SDK Firebase", () => {
  it("service worker e pacchetto npm usano la stessa versione", () => {
    const lock = JSON.parse(leggi("package-lock.json"));
    const installata = lock.packages["node_modules/firebase"].version;
    const sw = leggi("public/firebase-messaging-sw.js");
    const usate = [...sw.matchAll(/firebasejs\/([0-9.]+)\//g)].map((m) => m[1]);
    expect(usate.length).toBe(2);
    expect(new Set(usate)).toEqual(new Set([installata]));
  });

  it("le pagine non caricano piu' l'SDK da gstatic", () => {
    for (const p of ["index.html", "postazione.html"]) {
      expect(leggi(p)).not.toMatch(/<script[^>]+gstatic\.com\/firebasejs/);
    }
  });

  it("i punti d'ingresso importano l'SDK per primo", () => {
    for (const p of ["js/boot.js", "js/boot-postazione.js"]) {
      const primoImport = leggi(p).split("\n").find((r) => r.startsWith("import "));
      expect(primoImport).toContain('"./firebase-sdk.js"');
    }
  });
});
