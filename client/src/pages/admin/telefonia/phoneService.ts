/**
 * Servicio único del teléfono web de Elephant Phone para todo el panel.
 *
 * - Carga el widget oficial de Zadarma UNA sola vez por página y solo en la pestaña «líder»
 *   (Web Locks): así no hay registros SIP duplicados ni varios timbres con varias pestañas.
 * - Observa la sesión SIP a través de JsSIP (la librería que el widget carga) para conocer las
 *   llamadas entrantes/salientes y su estado. El widget sigue haciendo el audio.
 * - Las acciones (descolgar, rechazar, colgar) usan los controles del propio widget; silenciar usa
 *   `session.mute()` de JsSIP. Si un control no existe, se muestra el marcador oficial.
 */
import { useSyncExternalStore } from "react";

export type CallInfo = {
  dir: "in" | "out";
  number: string;
  displayName: string;
  status: "ringing" | "talking" | "ended";
  startedAt: number | null;
  muted: boolean;
};

export type PhoneState = {
  phase: "idle" | "waiting" | "loading" | "ready" | "error";
  error: "script" | "init" | null;
  shown: boolean;
  call: CallInfo | null;
};

const WIDGET_LANGS = ["ru", "en", "es", "fr", "de", "pl", "ua"];
type Session = {
  remote_identity?: { uri?: { user?: string }; display_name?: string };
  direction?: string;
  on: (ev: string, cb: (...a: unknown[]) => void) => void;
  mute?: (o: { audio: boolean }) => void;
  unmute?: (o: { audio: boolean }) => void;
};
type WidgetApi = { answer?: () => void; cancel?: () => void; finishCall?: () => void };

let state: PhoneState = { phase: "idle", error: null, shown: false, call: null };
const listeners = new Set<() => void>();
let session: Session | null = null;
let started = false;
let healTimer: number | undefined;
let releaseLock: (() => void) | null = null;
let retries = 0;

type W = { zadarmaWidgetFn?: unknown; ZadarmaWebphoneAPI?: unknown; JsSIP?: { UA?: unknown } };
/** El cargador del widget baja el resto de librerías (JsSIP, widget) de forma asíncrona: no se puede llamar al widget hasta que existan. */
async function waitForWidgetLibs(): Promise<boolean> {
  for (let i = 0; i < 80; i++) {
    const w = window as unknown as W;
    if (typeof w.zadarmaWidgetFn === "function" && typeof w.ZadarmaWebphoneAPI === "function" && typeof w.JsSIP?.UA === "function") return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function set(p: Partial<PhoneState>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
export const phoneStore = {
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  get: () => state,
};
export function usePhone(): PhoneState {
  return useSyncExternalStore(phoneStore.subscribe, phoneStore.get, phoneStore.get);
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-zadarma-widget="${src}"]`);
    if (existing?.dataset.loaded === "1") return resolve();
    const el = existing ?? document.createElement("script");
    el.src = src; el.async = false; el.dataset.zadarmaWidget = src;
    el.onload = () => { el.dataset.loaded = "1"; resolve(); };
    el.onerror = () => { el.remove(); reject(new Error("script")); };
    if (!existing) document.head.appendChild(el);
  });
}

/** El widget se monta en <body>, arriba a la izquierda y con z-index 5: queda tapado por el panel. Se reubica con una hoja de estilos propia. */
export function placeWidget(show: boolean): HTMLElement | null {
  let st = document.getElementById("be-webphone-style") as HTMLStyleElement | null;
  if (!st) { st = document.createElement("style"); st.id = "be-webphone-style"; document.body.appendChild(st); }
  st.textContent = "#zdrmWPhI{position:fixed!important;top:auto!important;left:auto!important;right:16px!important;bottom:16px!important;z-index:2147483000!important;"
    + (show ? "display:block!important;visibility:visible!important" : "visibility:hidden!important;pointer-events:none!important") + "}";
  return document.getElementById("zdrmWPhI");
}

/** El marcador es accesible si existe, tiene tamaño, está en pantalla y nada lo tapa en su centro. */
export function widgetReachable(): boolean {
  const el = document.getElementById("zdrmWPhI");
  if (!el) return false;
  const cs = getComputedStyle(el);
  if (cs.visibility === "hidden" || cs.display === "none") return false;
  const r = el.getBoundingClientRect();
  if (r.width < 20 || r.height < 20 || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return false;
  const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)));
  return !!top && el.contains(top);
}

function widget(): WidgetApi | null {
  return ((window as unknown as { zdrmWebrtcPhone?: { apiWidget?: WidgetApi } }).zdrmWebrtcPhone?.apiWidget) ?? null;
}

/** Captura cada UA de JsSIP que crea el widget y escucha sus sesiones. */
function hookJsSip() {
  const J = (window as unknown as { JsSIP?: { UA?: { prototype: { start: (...a: unknown[]) => unknown } & Record<string, unknown> } } }).JsSIP;
  const proto = J?.UA?.prototype;
  if (!proto || (proto as Record<string, unknown>).__beHooked) return;
  const orig = proto.start;
  (proto as Record<string, unknown>).__beHooked = true;
  proto.start = function (this: { on: (ev: string, cb: (e: { session: Session; originator: string }) => void) => void }, ...a: unknown[]) {
    try { this.on("newRTCSession", (e) => onSession(e.session, e.originator)); } catch { /* el widget sigue funcionando sin aviso propio */ }
    return orig.apply(this, a);
  };
}

function onSession(s: Session, originator: string) {
  // Si ya hay una llamada en curso, la nueva (llamada en espera) no sustituye a la visible
  if (state.call && state.call.status !== "ended") return;
  session = s;
  const dir = originator === "remote" ? "in" : "out";
  const number = String(s.remote_identity?.uri?.user ?? "");
  set({ call: { dir, number, displayName: String(s.remote_identity?.display_name ?? ""), status: "ringing", startedAt: null, muted: false } });
  const talk = () => { if (session === s && state.call) set({ call: { ...state.call, status: "talking", startedAt: state.call.startedAt ?? Date.now() } }); };
  const end = () => {
    if (session !== s || !state.call) return;
    set({ call: { ...state.call, status: "ended" } });
    window.setTimeout(() => { if (session === s) { session = null; set({ call: null }); } }, 4000);
  };
  s.on("accepted", talk); s.on("confirmed", talk); s.on("ended", end); s.on("failed", end);
}

/** Arranca el teléfono (una vez por página). La pestaña que obtiene el cerrojo es la única que registra la extensión. */
export function startPhone(d: { key: string; login: string; scripts: readonly string[] }, locale: string) {
  if (started) return;
  started = true;
  const run = async () => {
    set({ phase: "loading", error: null });
    try { for (const src of d.scripts) await loadScript(src); } catch { set({ phase: "error", error: "script" }); started = false; releaseLock?.(); releaseLock = null; if (retries++ < 3) window.setTimeout(() => startPhone(d, locale), 5000); return; }
    try {
      if (!(await waitForWidgetLibs())) throw new Error("init");
      const fn = (window as unknown as { zadarmaWidgetFn?: (...a: unknown[]) => void }).zadarmaWidgetFn;
      if (typeof fn !== "function") throw new Error("init");
      hookJsSip();
      fn(d.key, d.login, "rounded", WIDGET_LANGS.includes(locale) ? locale : "es", true, { right: "10px", bottom: "5px" });
      for (let i = 0; i < 40 && !document.getElementById("zdrmWPhI"); i++) await new Promise((r) => setTimeout(r, 250));
      if (!placeWidget(state.shown)) throw new Error("init");
      set({ phase: "ready" });
      healTimer = window.setInterval(() => { if (state.shown && !widgetReachable()) placeWidget(true); else if (!state.shown) placeWidget(false); }, 1500);
    } catch { set({ phase: "error", error: "init" }); started = false; releaseLock?.(); releaseLock = null; if (retries++ < 3) window.setTimeout(() => startPhone(d, locale), 5000); }
  };
  const locks = (navigator as Navigator & { locks?: { request: (n: string, cb: () => Promise<void>) => Promise<void> } }).locks;
  if (!locks) { void run(); return; }
  set({ phase: "waiting" });
  void locks.request("be-phone-leader", () => { void run(); return new Promise<void>((res) => { releaseLock = res; }); });
}

/** Normaliza lo pegado/tecleado a un número marcable: solo dígitos, «+» inicial; «00» se entiende como «+». */
export function cleanDialNumber(raw: string): string {
  let s = raw.trim().replace(/[\s().-]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  return (s.startsWith("+") ? "+" : "") + s.replace(/\D/g, "");
}

/**
 * Deja el número escrito en el marcador oficial del widget (campo de texto visible). Mejor esfuerzo: el widget no documenta una
 * función de marcado, así que NO se pulsa nada por la persona ni se llama a funciones internas: solo se rellena el campo y se
 * abre el marcador. Devuelve false si no se pudo (entonces la pantalla copia el número y lo explica).
 */
export function prefillDialer(number: string): boolean {
  showDialer(true);
  const el = document.getElementById("zdrm-webphone-phonenumber-input") as HTMLInputElement | null;
  if (!el) return false;
  try {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(el, number);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.focus();
    return el.value === number;
  } catch { return false; }
}

export function showDialer(show: boolean) {
  placeWidget(show);
  set({ shown: show });
  if (show) window.setTimeout(() => (document.getElementById("zdrm-webphone-phonenumber-input") as HTMLInputElement | null)?.focus(), 100);
}

/** Descolgar con el control del widget; si no existe, se enseña el marcador oficial. */
export function answerCall() {
  const w = widget();
  if (typeof w?.answer === "function") { try { w.answer(); return; } catch { /* sigue */ } }
  showDialer(true);
}
export function rejectCall() {
  const w = widget();
  if (typeof w?.cancel === "function") { try { w.cancel(); return; } catch { /* sigue */ } }
  if (typeof w?.finishCall === "function") { try { w.finishCall(); return; } catch { /* sigue */ } }
  showDialer(true);
}
export function hangUp() {
  const w = widget();
  if (typeof w?.finishCall === "function") { try { w.finishCall(); return; } catch { /* sigue */ } }
  rejectCall();
}
export function toggleMute() {
  if (!session || !state.call || state.call.status !== "talking") return;
  const next = !state.call.muted;
  try { (next ? session.mute : session.unmute)?.call(session, { audio: true }); set({ call: { ...state.call, muted: next } }); } catch { /* no soportado */ }
}
export function canMute() { return !!session && typeof session.mute === "function"; }

export function stopHeal() { if (healTimer) window.clearInterval(healTimer); }
