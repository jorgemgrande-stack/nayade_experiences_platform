/**
 * WhatsApp AI no exige Reception AI instalada (Dirección, 26/12/2026): sin las tablas de Reception el conocimiento heredado
 * es «vacío» (no un fallo técnico) y no se concede cupo de respuesta automática, sin que ello afecte a la atención manual.
 */
import { describe, expect, it, vi } from "vitest";

const gone = vi.hoisted(() => ({ on: true }));
vi.mock("./receptionAi/store", async (orig) => {
  const real = await orig<typeof import("./receptionAi/store")>();
  class Fake {
    private fail = () => {
      if (gone.on) throw new real.ReceptionNotInstalled();
    };
    settings = async () => (this.fail(), {} as never);
    knowledge = async () => (this.fail(), []);
    reserveDaily = async () => (this.fail(), true);
    releaseDaily = async () => this.fail();
  }
  return { ...real, TenantDbReceptionStore: Fake };
});

const { knowledgeResult, whatsappQuota } = await import("./whatsappCloud/runtime");

describe("WhatsApp AI sin Reception AI instalada", () => {
  it("el conocimiento heredado es «vacío», no un error técnico", async () => {
    const r = await knowledgeResult("¿Qué precio tiene el pack?");
    expect(r.state).toBe("empty");
    expect(r.block).toBe("");
  });

  it("no se concede cupo automático y liberar no falla", async () => {
    await expect(whatsappQuota.reserve("2026-12-26", 5)).resolves.toBe(false);
    await expect(whatsappQuota.release("2026-12-26")).resolves.toBeUndefined();
  });

  it("con las tablas presentes el cupo se concede como siempre", async () => {
    gone.on = false;
    // Sin el fallo simulado, el stub devuelve datos vacíos y reserva: el cupo vuelve a concederse
    await expect(whatsappQuota.reserve("2026-12-26", 5)).resolves.toBe(true);
    gone.on = true;
  });
});
