// COM-10: sin módulo CRM, el motivo, la fecha y las personas se ven en la conversación.
import { describe, expect, it } from "vitest";
import { ReceptionService } from "./receptionAi/service";
import { MemoryReceptionStore } from "./receptionAi/store";

describe("COM-10: solicitud visible en la conversación", () => {
  it("devuelve el texto de la solicitud y si hay CRM para abrirla", async () => {
    const store = new MemoryReceptionStore();
    const conv = await store.ensureConversation("voice", "call-1");
    await store.updateConversation(conv.id, { leadId: 7 });
    const service = new ReceptionService({ store, leadRequest: async () => "[Recepcionista IA · llamada] Reserva: clase · Fecha: 2027-01-10 · Personas: 2", crmAvailable: async () => false } as never);
    expect(await service.conversation(conv.id)).toMatchObject({ crm: false, request: expect.stringContaining("Personas: 2") });
  });
});
