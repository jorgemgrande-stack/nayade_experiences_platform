/**
 * Título de una fila de «Actividad reciente» en el idioma del panel. El servidor compone el título en español
 * (server/coreHomeDb.ts); aquí se separa el dato (número o cliente) y se vuelve a decir con la clave del idioma. Puro.
 */
export type RecentTitleKind = "client" | "lead" | "quote" | "order" | "invoice" | "sale";

const PREFIX: Partial<Record<RecentTitleKind, string>> = { quote: "Presupuesto ", invoice: "Factura ", sale: "Venta en caja ", order: "Pedido de " };

export function recentActivityTitleParts(kind: RecentTitleKind, title: string): { key: string; ref: string } | null {
  if (kind === "client" || kind === "lead") return { key: `home.recent.kind.${kind}`, ref: "" };
  const prefix = PREFIX[kind]!;
  // Pedido sin nombre de cliente u otro formato: se deja tal cual
  return title.startsWith(prefix) ? { key: `home.recent.kind.${kind}`, ref: title.slice(prefix.length) } : null;
}
