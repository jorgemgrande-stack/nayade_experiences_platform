/**
 * Venta de prueba por producto (shared/testSale.ts). La lista vive en los ajustes de la empresa. Se lee SIEMPRE de la
 * base, sin caché, y si no se puede leer se lanza el error: ante la duda no se cobra.
 */
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { systemSettings } from "../drizzle/schema";
import { parseTestSaleIds, TEST_SALE_SETTING, TEST_SALE_TEXT, testSaleLang } from "../shared/testSale";
import { getDb } from "./db";

export async function testSaleProductIds(): Promise<number[]> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de datos no disponible" });
  const rows = await db.select({ key: systemSettings.key, value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, TEST_SALE_SETTING));
  return parseTestSaleIds(rows.find((r) => r.key === TEST_SALE_SETTING)?.value);
}

/** Activa o quita la venta de prueba en uno o varios productos. */
export async function setTestSale(productIds: number[], enabled: boolean): Promise<number[]> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de datos no disponible" });
  const current = new Set(await testSaleProductIds());
  for (const id of productIds) enabled ? current.add(id) : current.delete(id);
  const next = Array.from(current).sort((a, b) => a - b);
  const value = JSON.stringify(next);
  await db.insert(systemSettings).values({ key: TEST_SALE_SETTING, value, valueType: "json", label: "Productos en venta de prueba (no se pueden pagar)", category: "web" }).onDuplicateKeyUpdate({ set: { value } });
  return next;
}

/** Se llama ANTES de crear reservas o abrir el pago: con un solo producto de prueba, el pedido entero se rechaza. */
export async function assertNotTestSale(productIds: number[], locale?: string | null): Promise<void> {
  const test = new Set(await testSaleProductIds());
  if (productIds.some((id) => test.has(id))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: TEST_SALE_TEXT[testSaleLang(locale)].blocked });
}
