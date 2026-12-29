/**
 * Resumen por asistente: qué puede recibir cada canal HOY, con la misma política (`accessDecision`) que la recuperación real.
 * Solo cifras y nombres de fuente: nunca el contenido. Las incidencias son hechos comprobables, no una vigilancia del proveedor.
 */
import { accessDecision, detectConflicts, type KnowledgeConsumer as ChannelConsumer, type KnowledgeEntry } from "../../shared/knowledge";
import type { KnowledgeConsumer } from "./flags";

export const CHANNELS_BY_ASSISTANT: Readonly<Record<KnowledgeConsumer, readonly ChannelConsumer[]>> = {
  whatsapp: [{ channel: "whatsapp" }],
  reception: [{ channel: "voice" }, { channel: "web_chat" }],
  elea: [{ channel: "voice" }],
  voice_tool: [{ channel: "voice" }],
  copilot: [{ channel: "copilot", role: "admin", canSeeRestricted: false }],
};

export type ChannelBlock = "unclassified" | "channel" | "pending" | "level" | "validity";

export interface ChannelOverview {
  accessible: number;
  documents: number;
  sources: Array<{ source: string; count: number }>;
  lastUpdatedAt: number | null;
  blocked: Record<ChannelBlock, number>;
  conflicts: number;
}

const BLOCK: Partial<Record<string, ChannelBlock>> = {
  unclassified: "unclassified", channel_not_authorized: "channel", status: "pending", level: "level", expired: "validity", not_yet_valid: "validity",
};

export function channelOverview(entries: readonly KnowledgeEntry[], channels: readonly ChannelConsumer[], now: number): ChannelOverview {
  const usable: KnowledgeEntry[] = [];
  const blocked: Record<ChannelBlock, number> = { unclassified: 0, channel: 0, pending: 0, level: 0, validity: 0 };
  for (const e of entries) {
    const decisions = channels.map((c) => accessDecision(e, c, now));
    if (decisions.some((d) => d.allowed)) { usable.push(e); continue; }
    const first = decisions[0];
    const key = first && !first.allowed ? BLOCK[first.reason] : undefined;
    if (key) blocked[key] += 1;
  }
  const bySource = new Map<string, number>();
  for (const e of usable) { const s = e.source.split(":")[0]; bySource.set(s, (bySource.get(s) ?? 0) + 1); }
  return {
    accessible: usable.length,
    documents: new Set(usable.filter((e) => e.source.startsWith("document:")).map((e) => e.source)).size,
    sources: Array.from(bySource, ([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count || a.source.localeCompare(b.source)),
    lastUpdatedAt: usable.reduce<number | null>((m, e) => (m == null || e.updatedAt > m ? e.updatedAt : m), null),
    blocked,
    conflicts: detectConflicts(usable).filter((c) => !c.winnerId).length,
  };
}
