import { describe, it, expect, vi, afterEach } from "vitest";
import { emailAppOrigin } from "./emailOrigin";

const at = (origin: string) => vi.stubGlobal("window", { location: { origin } });
afterEach(() => vi.unstubAllGlobals());

describe("emailAppOrigin", () => {
  it("keeps the approved production domain", () => { at("https://pla.soma.lefil.com.br"); expect(emailAppOrigin()).toBe("https://pla.soma.lefil.com.br"); });
  it("replaces an unapproved preview host with production", () => { at("https://abc.lovableproject.com"); expect(emailAppOrigin()).toBe("https://pla.soma.lefil.com.br"); });
  it("replaces localhost with production", () => { at("http://localhost:8080"); expect(emailAppOrigin()).toBe("https://pla.soma.lefil.com.br"); });
});
