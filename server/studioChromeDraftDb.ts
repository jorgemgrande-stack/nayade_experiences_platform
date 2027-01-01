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

/**
 * Ejecuta `change` sobre el borrador con su fila bloqueada. Si no hay borrador devuelve `null` sin llamar a nada: quien
 * llama hace entonces lo de siempre.
 */
async function withDraft<T>(change: (draft: ChromeDraft, tx: ChromeStore) => Promise<T>): Promise<{ value: T } | null> {
  if (!(await readChromeDraft())) return null;
  return current().transaction(async (tx) => {
    const draft = parseChromeDraft(await tx.lockDraft());
    if (!draft) return null;
    const value = await change(draft, tx);
    await tx.writeDraft(serialize(draft));
    return { value };
  });
}

export async function startChromeDraft(userId: number | null): Promise<void> {
  await current().transaction(async (tx) => {
    if (parseChromeDraft(await tx.lockDraft())) return;
    await tx.writeDraft(serialize({ startedAt: new Date().toISOString(), startedBy: userId, settings: {}, siteUi: {}, menus: {}, nextId: -1 }));
  });
  invalidateConfigCache();
}

export async function discardChromeDraft(): Promise<void> {
  await current().transaction(async (tx) => {
    await tx.lockDraft();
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
export async function saveChromeValues(clean: Record<string, string>): Promise<{ saved: string[]; draft: boolean }> {
  const drafted = await withDraft(async (draft, tx) => {
    const keys = Object.keys(clean).filter(isChromeDraftKey);
    const live = await tx.readSettings([...CHROME_DRAFT_KEYS]);
    for (const k of keys) {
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
    return Object.keys(clean);
  });
  invalidateConfigCache();
  if (drafted) return { saved: drafted.value, draft: true };
  await current().writeThemeValues(clean);
  return { saved: Object.keys(clean), draft: false };
}

/** El menú tal como quedará: el publicado y, encima, lo cambiado en el borrador. Sin borrador, el publicado. */
export async function effectiveMenu(zone: MenuZone, draft?: ChromeDraft | null): Promise<MenuEntry[]> {
  const d = draft === undefined ? await readChromeDraft() : draft;
  const live = await current().menu(zone);
  const z = d?.menus[zone];
  return z ? mergeMenu(live, z.base, z.items) : live;
}

/**
 * Aplica un cambio a los menús del borrador. Antes, la copia se pone al día con lo publicado (conservando lo cambiado).
 * Devuelve `null` si no hay borrador.
 */
async function editDraftMenus<T>(change: (zones: Record<MenuZone, MenuEntry[]>, draft: ChromeDraft) => T): Promise<{ value: T } | null> {
  return withDraft(async (draft, tx) => {
    const live = {} as Record<MenuZone, MenuEntry[]>;
    const zones = {} as Record<MenuZone, MenuEntry[]>;
    for (const zone of MENU_ZONES) {
      live[zone] = await tx.menu(zone);
      const z = draft.menus[zone];
      zones[zone] = z ? mergeMenu(live[zone], z.base, z.items) : live[zone].map((e) => ({ ...e }));
    }
    const value = change(zones, draft);
    for (const zone of MENU_ZONES) {
      const items = zones[zone];
      const unchanged = items.length === live[zone].length && items.every((e) => live[zone].some((l) => l.id === e.id && sameEntry(l, e)));
      if (unchanged) delete draft.menus[zone];
      else draft.menus[zone] = { base: live[zone], items };
    }
    return value;
  });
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

export async function createChromeMenuItem(input: NewMenuEntry): Promise<{ id: number; draft: boolean }> {
  const zone = input.menuZone ?? "header";
  const entry = { label: input.label, url: input.url ?? null, parentId: input.parentId ?? null, target: input.target ?? "_self", sortOrder: input.sortOrder ?? 0, isActive: input.isActive ?? true } as const;
  const drafted = await editDraftMenus((zones, draft) => {
    if (entry.parentId !== null && !zones[zone].some((e) => e.id === entry.parentId)) throw new ChromeDraftError("El enlace principal ya no existe.");
    const id = draft.nextId--;
    zones[zone] = [...zones[zone], { id, ...entry }].sort((a, b) => a.sortOrder - b.sortOrder);
    return id;
  });
  if (drafted) return { id: drafted.value, draft: true };
  assertLiveIds([entry.parentId]);
  return { id: await current().insertMenu(zone, entry), draft: false };
}

export async function updateChromeMenuItem(id: number, patch: Partial<Omit<MenuEntry, "id">>): Promise<{ draft: boolean }> {
  const drafted = await editDraftMenus((zones) => {
    const zone = zoneOf(zones, id);
    zones[zone] = zones[zone].map((e) => (e.id === id ? toMenuEntry({ ...e, ...patch }) : e)).sort((a, b) => a.sortOrder - b.sortOrder);
  });
  if (drafted) return { draft: true };
  assertLiveIds([id, patch.parentId]);
  await current().updateMenu(id, patch);
  return { draft: false };
}

export async function deleteChromeMenuItem(id: number): Promise<{ draft: boolean }> {
  const drafted = await editDraftMenus((zones) => {
    const zone = zoneOf(zones, id);
    zones[zone] = zones[zone].filter((e) => e.id !== id && e.parentId !== id);
  });
  if (drafted) return { draft: true };
  assertLiveIds([id]);
  const s = current();
  const all = [...(await s.menu("header")), ...(await s.menu("footer"))];
  await s.deleteMenu([...all.filter((e) => e.parentId === id).map((e) => e.id), id]);
  return { draft: false };
}

export async function reorderChromeMenuItems(items: { id: number; sortOrder: number }[]): Promise<{ draft: boolean }> {
  const order = new Map(items.map((i) => [i.id, i.sortOrder]));
  const drafted = await editDraftMenus((zones) => {
    for (const zone of MENU_ZONES) zones[zone] = zones[zone].map((e) => ({ ...e, sortOrder: order.get(e.id) ?? e.sortOrder })).sort((a, b) => a.sortOrder - b.sortOrder);
  });
  if (drafted) return { draft: true };
  assertLiveIds(items.map((i) => i.id));
  for (const i of items) await current().updateMenu(i.id, { sortOrder: i.sortOrder });
  return { draft: false };
}

/** «En el menú» de una página (ajustes de la página, asistente e importación): al borrador si lo hay. `false` = no hay borrador. */
export async function draftPageInMenu(zone: MenuZone, label: string, urls: string[], inMenu: boolean): Promise<boolean> {
  const drafted = await editDraftMenus((zones, draft) => {
    const mine = zones[zone].filter((e) => e.url !== null && urls.includes(e.url));
    if (!inMenu) {
      const ids = new Set(mine.map((e) => e.id));
      zones[zone] = zones[zone].filter((e) => !ids.has(e.id) && !(e.parentId !== null && ids.has(e.parentId)));
    } else if (!mine.length) {
      const sortOrder = zones[zone].reduce((m, e) => Math.max(m, e.sortOrder), -1) + 1;
      zones[zone] = [...zones[zone], { id: draft.nextId--, parentId: null, label: label.slice(0, 128), url: urls[0], target: "_self", sortOrder, isActive: true }];
    }
  });
  return !!drafted;
}

/** Una página cambió de dirección (`to`) o se eliminó (`to` null): los enlaces que solo existen en el borrador la siguen. */
export async function draftFollowPage(from: string, to: string | null): Promise<void> {
  const draft = await readChromeDraft();
  const url = `/${from}`;
  if (!draft || !MENU_ZONES.some((z) => draft.menus[z]?.items.some((e) => e.url === url))) return;
  await withDraft(async (d) => {
    for (const zone of MENU_ZONES) {
      const z = d.menus[zone];
      if (!z) continue;
      // Solo lo cambiado en el borrador: los enlaces publicados ya los actualiza quien mueve o borra la página
      const published = new Map(z.base.map((e) => [e.id, e.url]));
      const own = (e: MenuEntry) => e.url === url && published.get(e.id) !== url;
      z.items = to === null ? z.items.filter((e) => !own(e)) : z.items.map((e) => (own(e) ? { ...e, url: `/${to}` } : e));
    }
  });
}

/**
 * Publica el borrador en una sola transacción: ajustes (con la validación de siempre) y menús (conservando los
 * identificadores de los enlaces existentes). Si algo falla no cambia nada y el borrador sigue ahí.
 */
export async function publishChromeDraft(): Promise<{ published: boolean; settings: string[]; menus: MenuZone[] }> {
  if (!(await readChromeDraft())) return { published: false, settings: [], menus: [] };
  const result = await current().transaction(async (tx) => {
    const draft = parseChromeDraft(await tx.lockDraft());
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
