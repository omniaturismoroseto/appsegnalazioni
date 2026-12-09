// Gli allegati della chat stanno in chat/media, fuori dall'elenco dei
// messaggi: aprire la chat non deve piu' scaricare decine di MB di vocali e
// foto. Un messaggio nuovo porta solo "media: true"; i vecchi, con l'allegato
// dentro, devono continuare a mostrarsi come prima.
import { describe, it, expect, beforeEach } from "vitest";
import { _renderMessages } from "../js/chat.js";

const cfg = (messaggi) => ({ getMessages: () => messaggi, getResetAt: () => 0, emptyToday: "vuota" });
const base = { authorLabel: "P.10", role: "station", station: "10", ts: 1000 };

describe("allegati della chat", () => {
  let lista;
  beforeEach(() => {
    window.isAdmin = true;
    lista = document.createElement("div");
    document.body.appendChild(lista);
  });

  it("un vocale vecchio, con l'audio dentro, si ascolta come prima", () => {
    _renderMessages(lista, cfg({ a: { ...base, type: "audio", audioData: "data:audio/webm;base64,AA", audioDuration: 3 } }));
    const audio = lista.querySelector("audio");
    expect(audio.getAttribute("src")).toBe("data:audio/webm;base64,AA");
    expect(audio.hasAttribute("data-media")).toBe(false);
  });

  it("un vocale nuovo non porta l'audio: lo si scarica a parte", () => {
    _renderMessages(lista, cfg({ b: { ...base, type: "audio", media: true, audioDuration: 3 } }));
    const audio = lista.querySelector("audio");
    expect(audio.hasAttribute("data-media")).toBe(true);
    expect(audio.getAttribute("src")).toBeNull();
  });

  it("una foto nuova si scarica a parte", () => {
    _renderMessages(lista, cfg({ c: { ...base, type: "photo", media: true } }));
    const img = lista.querySelector("img.chat-foto");
    expect(img.hasAttribute("data-media")).toBe(true);
  });
});
