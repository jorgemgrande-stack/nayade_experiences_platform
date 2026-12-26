/** robots.txt mínimo y conservador (RFC 9309): grupo propio o «*», Allow/Disallow con comodines, la regla más larga gana. */
import { ROBOTS_TOKEN } from "./types";

export interface RobotsRules { allows(path: string): boolean; crawlDelaySec: number | null; sitemaps: string[] }

interface Rule { allow: boolean; pattern: string }
const toRegex = (p: string) => new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));

export function parseRobots(text: string): RobotsRules {
  const groups: Array<{ agents: string[]; rules: Rule[]; delay: number | null }> = [];
  const sitemaps: string[] = [];
  let cur: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [], delay: null }; groups.push(cur); }
      cur.agents.push(v.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (k === "sitemap") { if (/^https:\/\//i.test(v)) sitemaps.push(v); continue; }
    if (!cur) continue;
    if (k === "disallow") cur.rules.push({ allow: false, pattern: v });
    else if (k === "allow") cur.rules.push({ allow: true, pattern: v });
    else if (k === "crawl-delay") { const n = Number(v); if (Number.isFinite(n) && n >= 0) cur.delay = n; }
  }
  const own = groups.filter((g) => g.agents.some((a) => a.replace(/\/.*$/, "") === ROBOTS_TOKEN));
  const chosen = own.length ? own : groups.filter((g) => g.agents.includes("*"));
  const rules = chosen.flatMap((g) => g.rules).filter((r) => r.pattern !== "");
  const delay = chosen.map((g) => g.delay).find((d) => d != null) ?? null;
  const compiled = rules.map((r) => ({ ...r, re: toRegex(r.pattern), len: r.pattern.length }));
  return {
    crawlDelaySec: delay,
    sitemaps,
    allows(path: string) {
      let best: { allow: boolean; len: number } | null = null;
      for (const r of compiled) if (r.re.test(path) && (!best || r.len > best.len || (r.len === best.len && r.allow))) best = { allow: r.allow, len: r.len };
      return best ? best.allow : true;
    },
  };
}

export const ALLOW_ALL: RobotsRules = { allows: () => true, crawlDelaySec: null, sitemaps: [] };
export const DENY_ALL: RobotsRules = { allows: () => false, crawlDelaySec: null, sitemaps: [] };
