import { describe, expect, it } from "vitest";
import { toWhatsappText } from "../shared/whatsappFormat";
import { parseAiDecision } from "./whatsappCloud/aiDecision";

describe("toWhatsappText", () => {
  it("convierte la negrita Markdown a la de WhatsApp", () => {
    expect(toWhatsappText("Usa **Hotel Net** por **119 €/mes**")).toBe("Usa *Hotel Net* por *119 €/mes*");
  });
  it("quita títulos, código y líneas horizontales", () => {
    expect(toWhatsappText("## Plan\n`Essential`\n---\nOK")).toBe("*Plan*\nEssential\n\nOK");
  });
  it("convierte viñetas y enlaces", () => {
    expect(toWhatsappText("- uno\n* dos\n[web](https://a.es/x)")).toBe("• uno\n• dos\nweb: https://a.es/x");
  });
  it("no toca el texto que ya es de WhatsApp", () => {
    expect(toWhatsappText("Hola *amigo*, 2 * 3 = 6")).toBe("Hola *amigo*, 2 * 3 = 6");
  });
});

describe("parseAiDecision aplica el formato de WhatsApp", () => {
  it("la respuesta no conserva Markdown", () => {
    const d = parseAiDecision(JSON.stringify({ decision: "respond", reply: "Para tu hotel: **Hotel Net**" }));
    expect(d).toEqual({ decision: "respond", reply: "Para tu hotel: *Hotel Net*" });
  });
});
