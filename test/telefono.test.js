// Il telefono di chi segnala: e' l'unico modo per richiamarlo durante un
// intervento, quindi deve essere un numero, non nove caratteri qualsiasi.
import { describe, it, expect } from "vitest";

describe("_telefonoValido", async () => {
  const { _telefonoValido } = await import("../js/pages-public.js");
  it("accetta i formati usati davvero", () => {
    for (const n of ["3281234567", "+39 328 123 4567", "328.123.4567", "328-1234567", "085 8991234"]) {
      expect(_telefonoValido(n), n).toBe(true);
    }
  });
  it("rifiuta lettere e numeri troppo corti", () => {
    for (const n of ["", "12345678", "abcdefghij", "328abc4567", "+39"]) {
      expect(_telefonoValido(n), n).toBe(false);
    }
  });
});
