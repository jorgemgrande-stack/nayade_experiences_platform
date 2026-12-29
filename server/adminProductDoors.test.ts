import { describe, expect, it } from "vitest";
import { productDoors, type RefEntry, type RefNav } from "../shared/adminNavGroups";

const item = (href: string, extra: object = {}) => ({ href, label: href, icon: "dashboard" as const, roles: [], readOnly: false, ...extra });
const door = (entries: RefEntry[]) => productDoors({ groups: [{ id: "comunicaciones", labelKey: "groupComms", entries }], bottom: [] } as RefNav);
const voice = (...items: ReturnType<typeof item>[]): RefEntry => ({ id: "p-voice", product: "voice", icon: "voice", entries: items.map((i) => ({ id: i.href, icon: "voice", item: i })) });

describe("«Tus productos» del Inicio no presenta como operativo lo que no lo está", () => {
  it("todo pendiente de configurar lo dice y lleva a configurarlo", () => {
    expect(door([voice(item("/admin/telefonia", { pendingSetup: true }))])[0]).toMatchObject({ state: "pending_setup", href: "/admin/telefonia" });
  });
  it("con alguna pantalla operativa entra por ella, sin estado", () => {
    const [d] = door([voice(item("/admin/a", { pendingSetup: true }), item("/admin/b"))]);
    expect(d.href).toBe("/admin/b");
    expect(d.state).toBeUndefined();
  });
  it("una licencia suspendida marca el producto con incidencia, aunque ya no esté en el menú", () => {
    const nav = { groups: [{ id: "comunicaciones", labelKey: "groupComms", entries: [voice(item("/admin/b"))] }], bottom: [] } as RefNav;
    const doors = productDoors(nav, ["whatsapp-ai", "phone", "shop-orders"]);
    expect(doors.map((d) => [d.product, d.state])).toEqual([["voice", "incident"], ["whatsapp", "incident"]]);
    expect(doors.every((d) => d.href === "/admin/suscripcion/modulos")).toBe(true);
  });
  it("solo consulta", () => {
    expect(door([voice(item("/admin/b", { readOnly: true }))])[0].state).toBe("read_only");
  });
  it("una pantalla que no depende de licencia (dominio propio) no oculta que el producto está en solo consulta", () => {
    const [d] = door([voice(item("/admin/a", { readOnly: true, capabilities: ["cms-editor"] }), item("/admin/b"))]);
    expect(d.state).toBe("read_only");
  });
});
