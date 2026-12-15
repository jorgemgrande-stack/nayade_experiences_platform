import type { InternalTenantReader } from "./model";

/**
 * Quita de una lista las filas cuya empresa (CRM) pertenece a una plataforma interna. Una empresa interna no vende,
 * no cobra ni se renueva: sus servicios no pueden entrar en MRR, ARR, clientes de pago, churn ni previsiones.
 * Sin lector (módulo sin montar) devuelve la lista tal cual: el comportamiento comercial no cambia.
 */
export async function withoutInternalCompanies<T extends { companyId: number }>(
  rows: T[],
  reader: InternalTenantReader | undefined,
  tenantOfCompany: (companyId: number) => Promise<string | null>,
): Promise<T[]> {
  if (!reader || rows.length === 0) return rows;
  const internal = await reader.ids();
  if (internal.size === 0) return rows;
  const cache = new Map<number, boolean>();
  const out: T[] = [];
  for (const r of rows) {
    if (!cache.has(r.companyId)) {
      const t = await tenantOfCompany(r.companyId);
      cache.set(r.companyId, !!t && internal.has(t));
    }
    if (!cache.get(r.companyId)) out.push(r);
  }
  return out;
}
