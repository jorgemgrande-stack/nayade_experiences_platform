/**
 * Sello de origen de los archivos de intercambio de páginas (ST-28): un HMAC del servidor ligado a la empresa de la sesión
 * y al contenido (título y bloques). Es opaco: no contiene ni revela quién es la empresa, y no se puede calcular ni
 * alterar sin la clave de firma del servidor (la de sesiones, JWT_SECRET, con un prefijo de propósito propio).
 * Importar solo acepta archivos con un sello válido de LA MISMA empresa: sello ausente, alterado, de otra empresa o sin
 * clave del servidor → se rechaza (falla cerrado).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const PURPOSE = "studio-page-exchange:v1";

/** JSON con las claves ordenadas, para que el sello no dependa del orden en que viajen. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

interface Sealable { format?: unknown; version?: unknown; page?: { title?: unknown } | null; blocks?: unknown }

function mac(doc: Sealable, tenantId: string, secret: string): Buffer {
  const body = `${tenantId}\n${canonical(doc.format)}\n${canonical(doc.version)}\n${canonical(doc.page?.title ?? "")}\n${canonical(doc.blocks)}`;
  return createHmac("sha256", `${PURPOSE}:${secret}`).update(body).digest();
}

export function sealPage(doc: Sealable, tenantId: string, secret: string): string {
  if (!secret) throw new Error("Falta la clave de firma del servidor");
  return mac(doc, tenantId, secret).toString("base64url");
}

export function verifyPageSeal(doc: unknown, tenantId: string, secret: string | null | undefined): boolean {
  if (!secret || !doc || typeof doc !== "object") return false;
  const seal = (doc as { seal?: unknown }).seal;
  if (typeof seal !== "string" || seal.length < 20 || seal.length > 100) return false;
  let given: Buffer;
  try { given = Buffer.from(seal, "base64url"); } catch { return false; }
  const good = mac(doc as Sealable, tenantId, secret);
  return given.length === good.length && timingSafeEqual(given, good);
}

export const SEAL_REJECTED = "Este archivo no lleva el sello de esta empresa (falta, está alterado o viene de otra). Solo se pueden importar páginas exportadas desde esta misma empresa y sin modificar el archivo.";
