// Ogni emoji scritta nel codice dell'app deve avere la sua immagine in
// public/emoji/: altrimenti torna a scaricarsi da jsDelivr, una richiesta per
// emoji a un altro sito, e senza rete non compare. Se questo test fallisce
// dopo aver aggiunto un'emoji, copia il suo .svg (stesso nome del codice
// indicato) dal pacchetto @twemoji/svg in public/emoji/.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { runInNewContext } from "node:vm";

// I test girano dalla radice del progetto (in jsdom import.meta.url non e' un file).
const root = process.cwd() + "/";
const leggi = (f) => readFileSync(root + f, "utf8");

function twemoji() {
  const ctx = { window: {}, navigator: {} };
  ctx.self = ctx;
  runInNewContext(leggi("public/twemoji.min.js"), ctx);
  return ctx.twemoji || ctx.window.twemoji;
}

function emojiNelCodice() {
  const file = [
    ...readdirSync(root + "js").filter((f) => f.endsWith(".js")).map((f) => "js/" + f),
    "index.html",
    "postazione.html",
    "public/stations-data.js",
  ].filter((f) => existsSync(root + f));
  const testo = file
    .map(leggi)
    .join("\n")
    .replace(/\\u\{([0-9a-fA-F]+)\}/g, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
  const trovate = new Set();
  twemoji().parse(testo, { callback: (icon) => { trovate.add(icon); return false; } });
  return [...trovate].sort();
}

describe("emoji ospitate sul sito", () => {
  it("ogni emoji del codice ha il suo file in public/emoji", () => {
    const locali = new Set(readdirSync(root + "public/emoji").map((f) => f.replace(/\.svg$/, "")));
    const mancanti = emojiNelCodice().filter((c) => !locali.has(c));
    expect(mancanti).toEqual([]);
  });

  it("le pagine prendono l'elenco dalla build e ripiegano su jsDelivr", () => {
    for (const p of ["index.html", "postazione.html"]) {
      const h = leggi(p);
      expect(h).toContain("new Set(__EMOJI_LOCALI__)");
      expect(h).toContain("/appsegnalazioni/emoji/");
      expect(h).toContain("cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg/");
    }
  });
});
