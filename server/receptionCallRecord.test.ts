import { beforeEach, describe, expect, it, vi } from "vitest";

const execute = vi.fn(async () => [[]]);
const callContact = vi.fn();
let licensed = true;
let multi = true;
vi.mock("./_core/tenant", () => ({ isMultiTenant: () => multi }));
vi.mock("./_core/legacyDb", () => ({ legacyPool: () => ({ execute }) }));
vi.mock("./receptionAi/runtime", () => ({ receptionLicensed: async () => licensed, receptionService: () => ({ callContact }) }));

import { linkReceptionLead, withReceptionContact } from "./receptionAi/callRecord";

describe("ficha de «Llamadas IA» con lo que recogió la recepcionista", () => {
  beforeEach(() => {
    execute.mockClear();
    callContact.mockReset();
    licensed = multi = true;
  });

  const row = { vapiCallId: "call-1", phoneNumber: null as string | null, customerName: null as string | null, customerEmail: null as string | null };
  const contact = { leadId: 7, name: "Ana", phone: "+34600111222", email: null };

  it("solo escribe el enlace a la solicitud, nunca el contacto dictado", async () => {
    callContact.mockResolvedValue(contact);
    await linkReceptionLead("call-1");
    const [sql, params] = execute.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toBe("UPDATE vapi_calls SET linkedLeadId = COALESCE(linkedLeadId, ?) WHERE vapiCallId = ?");
    expect(params).toEqual([7, "call-1"]);
  });

  it("muestra el contacto donde la ficha no lo tiene, sin pisar el número del llamante", async () => {
    callContact.mockResolvedValue(contact);
    expect(await withReceptionContact([row])).toEqual([{ ...row, phoneNumber: "+34600111222", customerName: "Ana" }]);
    expect((await withReceptionContact([{ ...row, phoneNumber: "+34600333444" }]))[0].phoneNumber).toBe("+34600333444");
    expect(execute).not.toHaveBeenCalled();
  });

  it("no toca nada sin solicitud, si la llamada no es suya o sin la recepcionista", async () => {
    callContact.mockResolvedValue({ ...contact, leadId: null });
    await linkReceptionLead("call-1");
    callContact.mockResolvedValue(null);
    await linkReceptionLead("call-2");
    expect(await withReceptionContact([row])).toEqual([row]);
    callContact.mockResolvedValue(contact);
    licensed = false;
    await linkReceptionLead("call-3");
    licensed = true;
    multi = false;
    await linkReceptionLead("call-4");
    expect(await withReceptionContact([row])).toEqual([row]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("un fallo no rompe el aviso ni la pantalla", async () => {
    callContact.mockRejectedValue(new Error("sin base de datos"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(linkReceptionLead("call-1")).resolves.toBeUndefined();
    expect(await withReceptionContact([row])).toEqual([row]);
  });
});
