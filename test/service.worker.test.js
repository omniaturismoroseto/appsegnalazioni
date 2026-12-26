// Un solo service worker per /appsegnalazioni/: due script registrati sullo
// stesso percorso si scalzano a vicenda (vedi public/sw.js).
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

const root = process.cwd() + "/";
const leggi = (f) => readFileSync(root + f, "utf8");

describe("service worker", () => {
  it("le pagine e le notifiche registrano lo stesso file", () => {
    const sorgenti = [
      "index.html",
      "postazione.html",
      ...readdirSync(root + "js").filter((f) => f.endsWith(".js")).map((f) => "js/" + f),
    ].map(leggi).join("\n");
    const registrati = [...sorgenti.matchAll(/serviceWorker\.register\(\s*["']([^"']+)["']/g)].map((m) => m[1]);
    expect(registrati.length).toBeGreaterThan(0);
    expect(new Set(registrati)).toEqual(new Set(["/appsegnalazioni/sw.js"]));
  });

  it("sw.js carica la parte push e non mette in cache i PDF", () => {
    const sw = leggi("public/sw.js");
    expect(sw).toContain('importScripts("/appsegnalazioni/firebase-messaging-sw.js")');
    expect(sw).toMatch(/\\\.pdf\$\/i\.test\(url\.pathname\)\) return;/);
    expect(sw).toContain("potaCache(");
  });
});
