import { describe, it, expect } from "vitest";
import { ROLE_SCOPES, ROLES, SUPERADMIN_ONLY } from "./controlPlane/operatorRoles";
import { SCOPES, type Scope } from "./controlPlane/auth";

const has = (r: (typeof ROLES)[number], s: Scope) => ROLE_SCOPES[r].includes(s);

describe("tickets:restricted solo para superadmin", () => {
  it("solo el superadministrador lo recibe; ningún otro rol, ni el administrador", () => {
    for (const r of ROLES) expect(has(r, "tickets:restricted")).toBe(r === "superadmin");
  });
  it("el superadministrador conserva todos los ámbitos", () => {
    expect([...ROLE_SCOPES.superadmin].sort()).toEqual([...SCOPES].sort());
  });
  it("el administrador pierde ÚNICAMENTE los ámbitos reservados (el resto, intacto)", () => {
    expect(SUPERADMIN_ONLY).toEqual(["tickets:restricted"]);
    expect([...ROLE_SCOPES.admin].sort()).toEqual(SCOPES.filter((s) => !SUPERADMIN_ONLY.includes(s)).sort());
    for (const s of ["tickets:read", "tickets:write", "operators:write", "finance:read"] as Scope[]) if ((SCOPES as readonly string[]).includes(s)) expect(has("admin", s)).toBe(true);
  });
  it("los demás roles no cambian (sin el ámbito reservado y con sus listas explícitas)", () => {
    expect(ROLE_SCOPES.support).toEqual(["tickets:read", "tickets:write", "support:write", "tenants:read", "usage:read", "ops:read", "crm:read", "web:read"]);
    expect(ROLE_SCOPES.sales).not.toContain("tickets:restricted");
    expect(ROLE_SCOPES.readonly).not.toContain("tickets:restricted");
  });
  it("ningún ámbito reservado aparece en un rol inferior al superadministrador", () => {
    for (const r of ROLES.filter((x) => x !== "superadmin")) for (const s of SUPERADMIN_ONLY) expect(ROLE_SCOPES[r]).not.toContain(s);
  });
});
