// Identificativo dispositivo: anche senza crypto.randomUUID (WebView vecchie)
// deve venire da crypto.getRandomValues, non da Math.random.
import { describe, it, expect, vi, afterEach } from "vitest";
import { uuidCasuale } from "../js/casuale.js";

const FORMA = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("uuidCasuale", () => {
  afterEach(() => vi.restoreAllMocks());

  it("usa randomUUID quando c'e'", () => {
    expect(uuidCasuale()).toMatch(FORMA);
  });

  it("senza randomUUID usa getRandomValues e non Math.random", () => {
    const orig = crypto.randomUUID;
    const rnd = vi.spyOn(Math, "random");
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      const a = uuidCasuale(), b = uuidCasuale();
      expect(a).toMatch(FORMA);
      expect(a).not.toBe(b);
      expect(rnd).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(crypto, "randomUUID", { value: orig, configurable: true });
    }
  });
});
