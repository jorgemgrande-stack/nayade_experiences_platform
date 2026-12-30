import { describe, expect, it } from "vitest";
import { claimWebhookEvent } from "./webhookClaim";

const deadlock = () => Object.assign(new Error("Deadlock found when trying to get lock"), { errno: 1213 });

describe("reclamo de eventos ante interbloqueo de MySQL", () => {
  it("reintenta y respeta al ganador: no se procesa dos veces", async () => {
    let n = 0;
    const pool = { execute: async () => { if (++n < 3) throw deadlock(); return [{ affectedRows: 0 }]; } };
    expect(await claimWebhookEvent(pool, "k")).toBe(false);
    expect(n).toBe(3);
  });
  it("si persiste, o es otro error, lo propaga", async () => {
    let n = 0;
    await expect(claimWebhookEvent({ execute: async () => { n++; throw deadlock(); } }, "k")).rejects.toThrow(/Deadlock/);
    expect(n).toBe(5);
    await expect(claimWebhookEvent({ execute: async () => { throw new Error("sin conexión"); } }, "k")).rejects.toThrow(/sin conexión/);
  });
});
