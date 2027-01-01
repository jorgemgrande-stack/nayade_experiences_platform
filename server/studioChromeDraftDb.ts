/**
 * Borrador privado de «Cabecera y pie» de Elephant Studio (sin tabla nueva: un ajuste de la empresa, `site_chrome_draft`).
 *
 * La web pública NUNCA lee este ajuste: solo los procedimientos de administración (vista previa y lienzo de Studio).
 * Sin borrador, cada operación hace exactamente lo de siempre (se publica al momento). Lógica pura en
 * shared/studio/chromeDraft.ts; aquí, la persistencia. Todo va a la base de la empresa en curso (`getDb()`).
 */
import { eq, inArray } from "drizzle-orm";
import { menuItems, systemSettings } from "../drizzle/schema";
import {
  CHROME_DRAFT_KEYS, MENU_ZONES, isChromeDraftKey, mergeMenu, sameChromeValue, sameEntry, toMenuEntry, MENU_FIELDS,
  type MenuEntry, type MenuZone,
} from "../shared/studio/chromeDraft";
import { parseChromeParts, serializeChromeParts } from "../shared/studio/chrome";
import { parseSiteUi, serializeSiteUi, SITE_UI_SETTING, type SiteUi } from "../shared/studio/siteUi";
import { cleanThemeValues } from "./_core/theme";
import { invalidateConfigCache } from "./config";
import { getDb } from "./db";

export const CHROME_DRAFT_SETTING = "site_chrome_draft";
/** El ajuste es `TEXT` (64 KB): se rechaza antes de truncar */
const DRAFT_MAX_BYTES = 60_000;
const SITE_UI_PARTS = ["cta2", "login", "consent", "chrome"] as const satisfies readonly (keyof SiteUi)[];

interface ZoneDraft { base: MenuEntry[]; items: MenuEntry[] }
export interface ChromeDraft {
  startedAt: string;
  startedBy: number | null;
  /** Solo los ajustes que difieren de lo publicado (menos `studio_site_ui`) */
  settings: Record<string, string>;
  /** `studio_site_ui` lo comparten varios ajustes: se guarda por apartado (null = quitado) para no pisar los demás */
  siteUi: Partial<Record<(typeof SITE_UI_PARTS)[number], unknown>>;
  menus: Partial<Record<MenuZone, ZoneDraft>>;
  nextId: number;
}

export class ChromeDraftError extends Error {}
/** Quien escribe creía estar en otro borrador (o en ninguno): no se escribe nada y el editor se vuelve a cargar. */
export class ChromeDraftStale extends ChromeDraftError {
  constructor() {
    super("La cabecera y el pie han cambiado en otra ventana (el borrador se publicó, se descartó o se empezó otro). No se ha guardado nada: revisa lo que ves y vuelve a intentarlo.");
  }
}

/** El borrador que veía quien escribe: su `startedAt`, `null` si no había ninguno. Sin indicarlo (agentes, importación) vale el que haya al empezar. */
export type ExpectedDraft = string | null | undefined;

/** Lo que necesita la lógica de la base de datos (en las pruebas, una copia en memoria). */
export interface ChromeStore {
  readSettings(keys: string[]): Promise<Record<string, string>>;
  /** Lee el borrador bloqueando su fila (dentro de una transacción) */
  lockDraft(): Promise<string>;
  writeDraft(raw: string): Promise<void>;
  writeThemeValues(clean: Record<string, string>): Promise<void>;
  menu(zone: MenuZone): Promise<MenuEntry[]>;
  insertMenu(zone: MenuZone, entry: Omit<MenuEntry, "id">): Promise<number>;
  updateMenu(id: number, patch: Partial<Omit<MenuEntry, "id">>): Promise<void>;
  deleteMenu(ids: number[]): Promise<void>;
  transaction<T>(fn: (tx: ChromeStore) => Promise<T>): Promise<T>;
}

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

function sqlStore(given?: Db): ChromeStore {
  const db = async (): Promise<Db> => {
    const d = given ?? (await getDb());
    if (!d) throw new ChromeDraftError("Base de datos no disponible");
    return d;
  };
  return {
    async readSettings(keys) {
      const rows = await (await db()).select({ key: systemSettings.key, value: systemSettings.value }).from(systemSettings).where(inArray(systemSettings.key, keys));
      return Object.fromEntries(rows.map((r) => [r.key, r.value ?? ""]));
    },
    async lockDraft() {
      const d = await db();
      await d.insert(systemSettings).values({ key: CHROME_DRAFT_SETTING, value: "", label: "Borrador de cabecera y pie", category: "web", valueType: "json" })
        .onDuplicateKeyUpdate({ set: { key: CHROME_DRAFT_SETTING } });
      const [row] = await d.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, CHROME_DRAFT_SETTING)).for("update");
      return row?.value ?? "";
    },
    async writeDraft(raw) {
      await (await db()).update(systemSettings).set({ value: raw }).where(eq(systemSettings.key, CHROME_DRAFT_SETTING));
    },
    async writeThemeValues(clean) {
      const { persistThemeValues } = await import("./routers/integrations");
      await persistThemeValues(clean, await db());
    },
    async menu(zone) {
      const rows = await (await db()).select().from(menuItems).where(eq(menuItems.menuZone, zone)).orderBy(menuItems.sortOrder);
      return rows.map(toMenuEntry);
    },
    async insertMenu(zone, e) {
      const r = await (await db()).insert(menuItems).values({ ...e, menuZone: zone });
      return Number(r[0].insertId);
    },
    async updateMenu(id, patch) {
      await (await db()).update(menuItems).set({ ...patch, updatedAt: new Date() }).where(eq(menuItems.id, id));
    },
    async deleteMenu(ids) {
      if (ids.length) await (await db()).delete(menuItems).where(inArray(menuItems.id, ids));
    },
    async transaction(fn) {
      return (await db()).transaction((tx) => fn(sqlStore(tx as unknown as Db)));
    },
  };
}

let store: ChromeStore | null = null;
/** Solo para las pruebas. */
export const setChromeStore = (s: ChromeStore | null) => { store = s; };
const current = () => store ?? sqlStore();

export function parseChromeDraft(raw: string | null | undefined): ChromeDraft | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ChromeDraft>;
    if (!v || typeof v.startedAt !== "string") return null;
    return {
      startedAt: v.startedAt,
      startedBy: typeof v.startedBy === "number" ? v.startedBy : null,
      settings: Object.fromEntries(Object.entries(v.settings ?? {}).filter(([k, x]) => isChromeDraftKey(k) && typeof x === "string")),
      siteUi: v.siteUi ?? {},
      menus: v.menus ?? {},
      nextId: typeof v.nextId === "number" && v.nextId < 0 ? v.nextId : -1,
    };
  } catch {
    return null;
  }
}

export async function readChromeDraft(): Promise<ChromeDraft | null> {
  return parseChromeDraft((await current().readSettings([CHROME_DRAFT_SETTING]))[CHROME_DRAFT_SETTING]);
}

function serialize(draft: ChromeDraft): string {
  const raw = JSON.stringify(draft);
  if (Buffer.byteLength(raw, "utf8") > DRAFT_MAX_BYTES) throw new ChromeDraftError("El borrador es demasiado grande: publícalo o descártalo antes de seguir.");
  return raw;
}

const expectedNow = async (expected: ExpectedDraft): Promise<string | null> => (expected === undefined ? (await readChromeDraft())?.startedAt ?? null : expected);

/**
 * TODA escritura pasa por aquí: con la fila del borrador bloqueada se comprueba que sigue siendo el que veía quien escribe
 * y, en la misma transacción, se escribe en él o (si no hay) en vivo. Así publicar o descartar no puede colarse en medio.
 */
async function guarded<T>(expected: ExpectedDraft, change: (draft: ChromeDraft | null, tx: ChromeStore) => Promise<T>): Promise<T> {
  const wanted = await expectedNow(expected);
  return current().transaction(async (tx) => {
    const draft = parseChromeDraft(await tx.lockDraft());
    if ((draft?.startedAt ?? null) !== wanted) throw new ChromeDraftStale();
    const value = await change(draft, tx);
    if (draft) await tx.writeDraft(serialize(draft));
    return value;
  });
}

export async function startChromeDraft(userId: number | null): Promise<void> {
  await current().transaction(async (tx) => {
    if (parseChromeDraft(await tx.lockDraft())) return;
    await tx.writeDraft(serialize({ startedAt: new Date().toISOString(), startedBy: userId, settings: {}, siteUi: {}, menus: {}, nextId: -1 }));
  });
  invalidateConfigCache();
}

export async function discardChromeDraft(expected?: ExpectedDraft): Promise<void> {
  const wanted = await expectedNow(expected);
  await current().transaction(async (tx) => {
    if ((parseChromeDraft(await tx.lockDraft())?.startedAt ?? null) !== wanted) throw new ChromeDraftStale();
    await tx.writeDraft("");
  });
  invalidateConfigCache();
}

const siteUiOf = (raw: string | undefined): SiteUi => parseSiteUi(raw) ?? {};
const mergeSiteUi = (live: string | undefined, parts: ChromeDraft["siteUi"]): string => {
  const out = { ...siteUiOf(live) } as Record<string, unknown>;
  for (const [k, v] of Object.entries(parts)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return Object.keys(out).length ? serializeSiteUi(out as SiteUi) : "";
};

/** Los ajustes del borrador sobre los publicados: solo las claves que el borrador cambia. */
export function draftOverrides(draft: ChromeDraft, live: Record<string, string>): Record<string, string> {
  return {
    ...draft.settings,
    ...(Object.keys(draft.siteUi).length ? { [SITE_UI_SETTING]: mergeSiteUi(live[SITE_UI_SETTING], draft.siteUi) } : {}),
  };
}

/**
 * Guarda ajustes YA validados con `cleanThemeValues`. Con borrador, los de cabecera y pie van a él; el resto (estilo
 * global) y, sin borrador, todos, se publican al momento como siempre.
 */
export async function saveChromeValues(clean: Record<string, string>, expected?: ExpectedDraft): Promise<{ saved: string[]; draft: boolean }> {
  const inDraft = await guarded(expected, async (draft, tx) => {
    if (!draft) {
      await tx.writeThemeValues(clean);
      return false;
    }
    const live = await tx.readSettings([...CHROME_DRAFT_KEYS]);
    for (const k of Object.keys(clean).filter(isChromeDraftKey)) {
      const value = clean[k];
      if (k === SITE_UI_SETTING) {
        const next = siteUiOf(value);
        const now = siteUiOf(live[k]);
        for (const part of SITE_UI_PARTS) {
          if (JSON.stringify(next[part] ?? null) === JSON.stringify(now[part] ?? null)) delete draft.siteUi[part];
          else draft.siteUi[part] = next[part] ?? null;
        }
        continue;
      }
      const published = k === "site_chrome_parts" ? serializeChromeParts(parseChromeParts(live[k])) : live[k] ?? "";
      if (sameChromeValue(k, value, published)) delete draft.settings[k];
      else draft.settings[k] = value;
    }
    const rest = Object.fromEntries(Object.entries(clean).filter(([k]) => !isChromeDraftKey(k)));
    if (Object.keys(rest).length) await tx.writeThemeValues(rest);
    return true;
  });
  // Después de confirmar: lo leído mientras duraba la transacción no se queda en la caché
  invalidateConfigCache();
  return { saved: Object.keys(clean), draft: inDraft };
}

/** El menú tal como quedará: el publicado y, encima, lo cambiado en el borrador. Sin borrador, el publicado. */
export async function effectiveMenu(zone: MenuZone, draft?: ChromeDraft | null): Promise<MenuEntry[]> {
  const d = draft === undefined ? await readChromeDraft() : draft;
  const live = await current().menu(zone);
  const z = d?.menus[zone];
  return z ? mergeMenu(live, z.base, z.items) : live;
}

/**
 * Aplica un cambio a los menús: con borrador, sobre él (antes, la copia se pone al día con lo publicado conservando lo
 * cambiado); sin borrador, `live` escribe en vivo dentro de la misma transacción.
 */
async function editMenus<T>(
  expected: ExpectedDraft,
  change: (zones: Record<MenuZone, MenuEntry[]>, draft: ChromeDraft) => T,
  live: (tx: ChromeStore) => Promise<T>,
): Promise<{ value: T; draft: boolean }> {
  return guarded(expected, async (draft, tx) => {
    if (!draft) return { value: await live(tx), draft: false };
    const published = {} as Record<MenuZone, MenuEntry[]>;
    const zones = {} as Record<MenuZone, MenuEntry[]>;
    for (const zone of MENU_ZONES) {
      published[zone] = await tx.menu(zone);
      const z = draft.menus[zone];
      zones[zone] = z ? mergeMenu(published[zone], z.base, z.items) : published[zone].map((e) => ({ ...e }));
    }
    const value = change(zones, draft);
    for (const zone of MENU_ZONES) {
      const items = zones[zone];
      const unchanged = items.length === published[zone].length && items.every((e) => published[zone].some((l) => l.id === e.id && sameEntry(l, e)));
      if (unchanged) delete draft.menus[zone];
      else draft.menus[zone] = { base: published[zone], items };
    }
    return { value, draft: true };
  });
}

/** Esos enlaces y todo lo que cuelga de ellos. */
function withDescendants(items: readonly MenuEntry[], ids: Iterable<number>): Set<number> {
  const out = new Set(ids);
  for (let size = -1; size !== out.size; ) {
    size = out.size;
    for (const e of items) if (e.parentId !== null && out.has(e.parentId)) out.add(e.id);
  }
  return out;
}

const zoneOf = (zones: Record<MenuZone, MenuEntry[]>, id: number): MenuZone => {
  const zone = MENU_ZONES.find((z) => zones[z].some((e) => e.id === id));
  if (!zone) throw new ChromeDraftError("Ese enlace ya no existe. Vuelve a abrir «Cabecera y pie».");
  return zone;
};

export interface NewMenuEntry { label: string; url?: string | null; parentId?: number | null; target?: "_self" | "_blank"; sortOrder?: number; isActive?: boolean; menuZone?: MenuZone }

/** Identificador negativo = enlace de un borrador que ya no existe: nunca se escribe en vivo con él. */
const assertLiveIds = (ids: Array<number | null | undefined>) => {
  if (ids.some((id) => typeof id === "number" && id < 0)) throw new ChromeDraftError("El borrador ya se publicó o se descartó. Vuelve a abrir «Cabecera y pie».");
};

export async function createChromeMenuItem(input: NewMenuEntry, expected?: ExpectedDraft): Promise<{ id: number; draft: boolean }> {
  const zone = input.menuZone ?? "header";
  const entry = { label: input.label, url: input.url ?? null, parentId: input.parentId ?? null, target: input.target ?? "_self", sortOrder: input.sortOrder ?? 0, isActive: input.isActive ?? true } as const;
  const r = await editMenus(expected, (zones, draft) => {
    if (entry.parentId !== null && !zones[zone].some((e) => e.id === entry.parentId)) throw new ChromeDraftError("El enlace principal ya no existe.");
    const id = draft.nextId--;
    zones[zone] = [...zones[zone], { id, ...entry }].sort((a, b) => a.sortOrder - b.sortOrder);
    return id;
  }, (tx) => {
    assertLiveIds([entry.parentId]);
    return tx.insertMenu(zone, entry);
  });
  return { id: r.value, draft: r.draft };
}

export async function updateChromeMenuItem(id: number, patch: Partial<Omit<MenuEntry, "id">>, expected?: ExpectedDraft): Promise<{ draft: boolean }> {
  const r = await editMenus(expected, (zones) => {
    const zone = zoneOf(zones, id);
    zones[zone] = zones[zone].map((e) => (e.id === id ? toMenuEntry({ ...e, ...patch }) : e)).sort((a, b) => a.sortOrder - b.sortOrder);
  }, async (tx) => {
    assertLiveIds([id, patch.parentId]);
    await tx.updateMenu(id, patch);
  });
  return { draft: r.draft };
}

export async function deleteChromeMenuItem(id: number, expected?: ExpectedDraft): Promise<{ draft: boolean }> {
  const r = await editMenus(expected, (zones) => {
    const zone = zoneOf(zones, id);
    const gone = withDescendants(zones[zone], [id]);
    zones[zone] = zones[zone].filter((e) => !gone.has(e.id));
  }, async (tx) => {
    assertLiveIds([id]);
    const all = [...(await tx.menu("header")), ...(await tx.menu("footer"))];
    await tx.deleteMenu([...all.filter((e) => e.parentId === id).map((e) => e.id), id]);
  });
  return { draft: r.draft };
}

export async function reorderChromeMenuItems(items: { id: number; sortOrder: number }[], expected?: ExpectedDraft): Promise<{ draft: boolean }> {
  const order = new Map(items.map((i) => [i.id, i.sortOrder]));
  const r = await editMenus(expected, (zones) => {
    for (const zone of MENU_ZONES) zones[zone] = zones[zone].map((e) => ({ ...e, sortOrder: order.get(e.id) ?? e.sortOrder })).sort((a, b) => a.sortOrder - b.sortOrder);
  }, async (tx) => {
    assertLiveIds(items.map((i) => i.id));
    for (const i of items) await tx.updateMenu(i.id, { sortOrder: i.sortOrder });
  });
  return { draft: r.draft };
}

/** «En el menú» de una página (ajustes de la página, asistente e importación): al borrador si lo hay. `false` = no hay borrador. */
export async function draftPageInMenu(zone: MenuZone, label: string, urls: string[], inMenu: boolean, expected?: ExpectedDraft): Promise<boolean> {
  // Sin borrador a la vista, quien llama publica como siempre (no se abre ninguna transacción)
  const seen = expected ? null : await readChromeDraft();
  if (!expected && !seen) return false;
  const r = await editMenus(expected === undefined ? seen!.startedAt : expected, (zones, draft) => {
    const mine = zones[zone].filter((e) => e.url !== null && urls.includes(e.url));
    if (!inMenu) {
      const gone = withDescendants(zones[zone], mine.map((e) => e.id));
      zones[zone] = zones[zone].filter((e) => !gone.has(e.id));
    } else if (!mine.length) {
      const sortOrder = zones[zone].reduce((m, e) => Math.max(m, e.sortOrder), -1) + 1;
      zones[zone] = [...zones[zone], { id: draft.nextId--, parentId: null, label: label.slice(0, 128), url: urls[0], target: "_self", sortOrder, isActive: true }];
    }
  }, async () => undefined);
  return r.draft;
}

/**
 * Una página cambió de dirección (`to`) o se eliminó (`to` null): lo que el borrador apuntaba a ella la sigue. Se llama
 * con la página ya cambiada, así que nunca hace fallar esa operación.
 */
export async function draftFollowPage(from: string, to: string | null): Promise<void> {
  try {
    const draft = await readChromeDraft();
    const url = `/${from}`;
    if (!draft || !MENU_ZONES.some((z) => draft.menus[z]?.items.some((e) => e.url === url))) return;
    await guarded(draft.startedAt, async (d) => {
      for (const zone of MENU_ZONES) {
        const z = d?.menus[zone];
        if (!z) continue;
        // Solo lo cambiado en el borrador: los enlaces publicados ya los actualiza quien mueve o borra la página
        const base = new Map(z.base.map((e) => [e.id, e]));
        const own = (e: MenuEntry) => e.url === url && base.get(e.id)?.url !== url;
        if (to !== null) {
          z.items = z.items.map((e) => (own(e) ? { ...e, url: `/${to}` } : e));
          continue;
        }
        // Un enlace publicado que el borrador había apuntado a la página vuelve a como estaba (no se borra el publicado);
        // uno nuevo se va con lo nuevo que colgaba de él
        const gone = withDescendants(z.items.filter((e) => e.id < 0), z.items.filter((e) => e.id < 0 && own(e)).map((e) => e.id));
        z.items = z.items
          .filter((e) => !gone.has(e.id))
          .map((e) => (e.id > 0 && own(e) ? base.get(e.id) ?? e : e.parentId !== null && gone.has(e.parentId) ? { ...e, parentId: base.get(e.id)?.parentId ?? null } : e));
      }
    });
  } catch (e) {
    console.warn(JSON.stringify({ ctx: "ChromeDraft", event: "follow_page_failed", error: e instanceof Error ? e.message : "error" }));
  }
}

/**
 * Publica el borrador en una sola transacción: ajustes (con la validación de siempre) y menús (conservando los
 * identificadores de los enlaces existentes). Si algo falla no cambia nada y el borrador sigue ahí.
 */
export async function publishChromeDraft(expected?: ExpectedDraft): Promise<{ published: boolean; settings: string[]; menus: MenuZone[] }> {
  const wanted = await expectedNow(expected);
  const result = await current().transaction(async (tx) => {
    const draft = parseChromeDraft(await tx.lockDraft());
    if ((draft?.startedAt ?? null) !== wanted) throw new ChromeDraftStale();
    if (!draft) return { published: false, settings: [] as string[], menus: [] as MenuZone[] };
    const clean = cleanThemeValues(draftOverrides(draft, await tx.readSettings([SITE_UI_SETTING])));
    if (Object.keys(clean).length) await tx.writeThemeValues(clean);
    const menus: MenuZone[] = [];
    for (const zone of MENU_ZONES) {
      const z = draft.menus[zone];
      if (!z) continue;
      menus.push(zone);
      const live = await tx.menu(zone);
      const next = mergeMenu(live, z.base, z.items);
      const keep = new Set(next.map((e) => e.id));
      await tx.deleteMenu(live.filter((e) => !keep.has(e.id)).map((e) => e.id));
      const newIds = new Map<number, number>();
      const parentOf = (e: MenuEntry) => (e.parentId !== null && e.parentId < 0 ? newIds.get(e.parentId) ?? null : e.parentId);
      // Primero los nuevos (cada uno después de su principal), para poder enlazar a ellos
      let pending = next.filter((e) => e.id < 0);
      while (pending.length) {
        const ready = pending.filter((e) => e.parentId === null || e.parentId > 0 || newIds.has(e.parentId));
        if (!ready.length) throw new ChromeDraftError("El menú del borrador no es coherente: descártalo y vuelve a prepararlo.");
        for (const e of ready) {
          const { id, ...data } = e;
          newIds.set(id, await tx.insertMenu(zone, { ...data, parentId: parentOf(e) }));
        }
        pending = pending.filter((e) => !newIds.has(e.id));
      }
      for (const e of next) {
        const before = live.find((l) => l.id === e.id);
        if (!before) continue;
        const after = { ...e, parentId: parentOf(e) };
        if (sameEntry(before, after)) continue;
        await tx.updateMenu(e.id, Object.fromEntries(MENU_FIELDS.filter((f) => before[f] !== after[f]).map((f) => [f, after[f]])));
      }
    }
    await tx.writeDraft("");
    return { published: true, settings: Object.keys(clean), menus };
  });
  invalidateConfigCache();
  return result;
}
