/**
 * El aviso «conexión en un clic» no debe atribuir a Meta una falta de configuración propia: el servidor devuelve
 * available=false si falta la app de la plataforma (ES_WA_APP_ID / ES_WA_APP_SECRET / ES_WA_SIGNUP_CONFIG_ID) o si la
 * empresa no está en ES_WA_SIGNUP_TENANTS, aunque Meta ya haya aprobado los permisos.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { metaPlatform, signupEnabledFor } from "./whatsappCloud/metaSignup";

const FICTICIO = { ES_WA_APP_ID: "12345678", ES_WA_APP_SECRET: "x".repeat(32), ES_WA_SIGNUP_CONFIG_ID: "87654321" };
const hay = (env: Record<string, string>, tenant: string) => { const p = metaPlatform(env); return !!p && signupEnabledFor(p, tenant); };
const meta = readFileSync("client/src/components/WhatsAppMetaConnect.tsx", "utf8");

describe("alta en un clic: estados sin número", () => {
  it("sin configurar: no disponible", () => expect(hay({}, "empresa-a")).toBe(false));
  it("configurada pero empresa no habilitada: no disponible", () => {
    expect(hay({ ...FICTICIO }, "empresa-a")).toBe(false);
    expect(hay({ ...FICTICIO, ES_WA_SIGNUP_TENANTS: "otra" }, "empresa-a")).toBe(false);
  });
  it("configurada y empresa habilitada: disponible", () => expect(hay({ ...FICTICIO, ES_WA_SIGNUP_TENANTS: "empresa-a" }, "empresa-a")).toBe(true));
});

describe("texto del aviso", () => {
  const aviso = meta.slice(meta.indexOf('data-testid="meta-signup-unavailable"'), meta.indexOf("</SetupNotice>"));
  it("no culpa a Meta ni finge estado operativo", () => {
    expect(aviso).not.toMatch(/aprobaci[oó]n de Meta/i);
    expect(aviso).toContain("aún no está activada para tu empresa");
  });
  it("mantiene visible la vía manual y el contacto", () => {
    expect(aviso).toContain("tu propia app de Meta");
    expect(aviso).toContain("escribirnos");
  });
});
