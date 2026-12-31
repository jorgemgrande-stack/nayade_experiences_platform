import { beforeEach, describe, expect, it, vi } from "vitest";

const execute = vi.fn(async () => [[]]);
const callContact = vi.fn();
let licensed = true;
let multi = true;
vi.mock("./_core/tenant", () => ({ isMultiTenant: () => multi }));
vi.mock("./_core/legacyDb", () => ({ legacyPool: () => ({ execute }) }));
vi.mock("./receptionAi/runtime", () => ({ receptionLicensed: async () => licensed, receptionService: () => ({ callContact }) }));

import { fillCallFromReception } from "./receptionAi/callRecord";

describe("ficha de «Llamadas IA» con lo que recogió la recepcionista", () => {
  beforeEach(() => {
    execute.mockClear();
    callContact.mockReset();
    licensed = multi = true;
  });

  it("enlaza la solicitud y el contacto rellenando solo huecos", async () => {
    callContact.mockResolvedValue({ leadId: 7, name: "Ana", phone: "+34600111222", email: null });
    await fillCallFromReception("call-1");
    const [sql, params] = execute.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("linkedLeadId = COALESCE(linkedLeadId, ?)");
    expect(sql).toContain("phoneNumber = COALESCE(phoneNumber, ?)");
    expect(params).toEqual([7, "Ana", "+34600111222", null, "call-1"]);
  });

  it("no toca nada si no hay datos, si la llamada no es suya o sin la recepcionista", async () => {
    callContact.mockResolvedValue({ leadId: null, name: null, phone: null, email: null });
    await fillCallFromReception("call-1");
    callContact.mockResolvedValue(null);
    await fillCallFromReception("call-2");
    callContact.mockResolvedValue({ leadId: 7, name: null, phone: null, email: null });
    licensed = false;
    await fillCallFromReception("call-3");
    licensed = true;
    multi = false;
    await fillCallFromReception("call-4");
    expect(execute).not.toHaveBeenCalled();
  });

  it("un fallo no rompe el aviso de la llamada", async () => {
    callContact.mockRejectedValue(new Error("sin base de datos"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(fillCallFromReception("call-1")).resolves.toBeUndefined();
  });
});
