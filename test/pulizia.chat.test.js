// Cancellazione automatica degli allegati della chat (functions/puliziaChat.js).
import { describe, it, expect } from "vitest";
import { aggiornamentiPuliziaChat } from "../functions/puliziaChat.js";

const G = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

describe("pulizia allegati chat", () => {
  it("toglie l'allegato in chat/media oltre 7 giorni e marca il messaggio", () => {
    const messages = { a: { type: "photo", media: true, ts: NOW - 8 * G } };
    const media = { a: { data: "data:image/jpeg;base64,AA", ts: NOW - 8 * G } };
    const { updates, rimossi } = aggiornamentiPuliziaChat(messages, media, NOW);
    expect(rimossi).toBe(1);
    expect(updates).toEqual({ "media/a": null, "messages/a/media": null, "messages/a/allegatoScaduto": true });
  });

  it("lascia gli allegati recenti", () => {
    const messages = { a: { type: "audio", media: true, ts: NOW - 2 * G }, b: { type: "audio", audioData: "data:audio/webm;base64,AA", ts: NOW - G } };
    const media = { a: { data: "data:audio/webm;base64,AA", ts: NOW - 2 * G } };
    expect(aggiornamentiPuliziaChat(messages, media, NOW).rimossi).toBe(0);
  });

  it("toglie gli allegati vecchi dentro il messaggio", () => {
    const messages = { b: { type: "audio", audioData: "data:audio/webm;base64,AA", ts: NOW - 10 * G } };
    const { updates } = aggiornamentiPuliziaChat(messages, null, NOW);
    expect(updates["messages/b/audioData"]).toBeNull();
    expect(updates["messages/b/allegatoScaduto"]).toBe(true);
  });

  it("non tocca i messaggi di solo testo", () => {
    const messages = { t: { type: "text", text: "ciao", ts: NOW - 100 * G } };
    expect(aggiornamentiPuliziaChat(messages, null, NOW).rimossi).toBe(0);
  });

  it("toglie dopo un giorno un allegato rimasto senza messaggio", () => {
    expect(aggiornamentiPuliziaChat({}, { x: { data: "d", ts: NOW - 2 * G } }, NOW).updates).toEqual({ "media/x": null });
    expect(aggiornamentiPuliziaChat({}, { x: { data: "d", ts: NOW - 3600e3 } }, NOW).rimossi).toBe(0);
  });

  it("una data oltre un giorno nel futuro vale come scaduta", () => {
    const messages = { f: { type: "photo", photoData: "data:image/png;base64,AA", ts: NOW + 5 * G } };
    expect(aggiornamentiPuliziaChat(messages, null, NOW).rimossi).toBe(1);
  });
});
