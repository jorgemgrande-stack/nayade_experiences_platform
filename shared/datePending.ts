/**
 * «Fecha pendiente de confirmación»: un producto con convocatorias (alguna no cancelada) pero ninguna visible y vigente
 * en la web (abierta, lista de espera o cerrada, sin haber terminado). La ficha sigue publicada y no se puede comprar.
 * Un producto sin convocatorias nunca está «pendiente de fecha».
 */
export interface PendingEditionRow { status: string; startsAt: number; endsAt: number | null }

const VISIBLE = new Set(["open", "waitlist", "closed"]);

export function isDatePending(editions: PendingEditionRow[], now: number): boolean {
  const alive = editions.filter((e) => e.status !== "cancelled");
  if (alive.length === 0) return false;
  return !alive.some((e) => VISIBLE.has(e.status) && (e.endsAt ?? e.startsAt + 86_400_000) >= now);
}
