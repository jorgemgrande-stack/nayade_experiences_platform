/**
 * Servicio único del teléfono web de Elephant Voice para todo el panel.
 *
 * - El widget oficial de Zadarma se carga UNA sola vez por navegador y extensión, en la pestaña «líder» (Web Locks, ver phoneBus).
 *   El líder ideal es la pestaña que la persona mira: si está en segundo plano (o dormida) y otra pestaña visible espera, el teléfono
 *   pasa a la visible. Nunca se quita el teléfono a quien está en una llamada.
 * - Todas las pestañas muestran el MISMO estado (latido del líder por BroadcastChannel) y pueden descolgar, rechazar, colgar y
 *   silenciar: la orden viaja al líder. Un solo timbre aunque haya varias pestañas (phoneRing).
 * - Observa la sesión SIP a través de JsSIP (la librería que el widget carga) para conocer llamadas y registro. El widget hace el audio.
 */
import { useSyncExternalStore } from "react";
import { callActive, leaderAlive, resolvePhoneStatus, shouldTakeover, type LeaderBeat, type PhoneStatus, type Registration, type SharedCall } from "@shared/phoneCoord";
import { browserBusEnv, createPhoneBus, type BusCommand, type PhoneBus } from "./phoneBus";
import { bindGestureUnlock, ringStore, startRing, stopRing, unlockSound } from "./phoneRing";

export type CallInfo = {
  id: string;
  /** La llamada la tiene otra pestaña del navegador (se actúa sobre ella por el bus). */
  remote?: boolean;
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
  /** Esta pestaña tiene el teléfono (registra la extensión). */
  leader: boolean;
  registration: Registration;
  soundReady: boolean;
  status: PhoneStatus;
};

const WIDGET_LANGS = ["ru", "en", "es", "fr", "de", "pl", "ua"];
type Session = {
  id?: string;
  remote_identity?: { uri?: { user?: string }; display_name?: string };
  direction?: string;
  on: (ev: string, cb: (...a: unknown[]) => void) => void;
  mute?: (o: { audio: boolean }) => void;
  unmute?: (o: { audio: boolean }) => void;
  answer?: (o?: unknown) => void;
  terminate?: (o?: unknown) => void;
};
type WidgetApi = { answer?: () => void; cancel?: () => void; finishCall?: () => void };
type Ua = { stop?: () => void; isRegistered?: () => boolean; isConnected?: () => boolean; on: (ev: string, cb: (e: never) => void) => void };
type Cfg = { key: string; login: string; scripts: readonly string[] };

let state: PhoneState = { phase: "idle", error: null, shown: false, call: null, leader: false, registration: "connecting", soundReady: false, status: "connecting" };
const listeners = new Set<() => void>();
let session: Session | null = null;
let started = false;
let healTimer: number | undefined;
let retries = 0;
let bus: PhoneBus | null = null;
let cfg: { d: Cfg & { available?: boolean }; locale: string } | null = null;
let localCall: CallInfo | null = null;
let registration: Registration = "connecting";
let uaRef: Ua | null = null;
let beat: LeaderBeat | null = null;
let lastTakeoverAt: number | null = null;
let watchTimer: number | undefined;
let ringDelay: number | undefined;
let readyAt = 0;
let lastRingTry = "";
const silenced = new Set<string>();
let callSeq = 0;
const TAB_ID = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()).slice(2);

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

const toShared = (c: CallInfo | null): SharedCall | null => (c ? { id: c.id, dir: c.dir, number: c.number, displayName: c.displayName, status: c.status, startedAt: c.startedAt, muted: c.muted } : null);

/** La llamada que ve esta pestaña: la propia si tiene el teléfono, o la del líder (latido reciente) si no. */
function effectiveCall(): CallInfo | null {
  if (state.leader) return localCall;
  if (beat && leaderAlive(beat, Date.now()) && beat.call) return { ...beat.call, remote: true };
  return null;
}

/** Ordena el timbre: suena una sola vez por llamada entrante en una pestaña visible (o en la líder si ninguna lo está). */
function syncRing() {
  const c = state.call;
  const ringing = !!c && c.dir === "in" && c.status === "ringing" && !silenced.has(c.id);
  if (!ringing) {
    if (ringDelay !== undefined) { window.clearTimeout(ringDelay); ringDelay = undefined; }
    lastRingTry = "";
    if (ringStore.get().ringing) stopRing();
    return;
  }
  if (ringStore.get().ringing) return;
  const key = `${c.id}:${document.hidden ? "h" : "v"}`;
  if (key === lastRingTry) return;
  if (!document.hidden) { lastRingTry = key; void startRing(c.id); return; }
  if (state.leader && ringDelay === undefined) {
    lastRingTry = key;
    // Margen para que una pestaña visible (si la hay) reclame el timbre primero
    ringDelay = window.setTimeout(() => { ringDelay = undefined; if (state.call?.id === c.id && state.call.status === "ringing" && !silenced.has(c.id)) void startRing(c.id); }, 700);
  }
}

function recompute() {
  const call = effectiveCall();
  const snd = ringStore.get().ready;
  const status = resolvePhoneStatus({
    available: !!cfg?.d.available, isLeader: state.leader, phase: state.phase, registration, call: toShared(call), soundReady: snd, beat, now: Date.now(),
  });
  state = { ...state, call, registration: state.leader ? registration : (beat?.registration ?? "connecting"), soundReady: snd, status };
  listeners.forEach((l) => l());
  syncRing();
}
function set(p: Partial<PhoneState>) {
  state = { ...state, ...p };
  recompute();
  if (state.leader) bus?.publish();
}
function setLocalCall(c: CallInfo | null) { localCall = c; recompute(); bus?.publish(); }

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
let ringLatchUntil = 0;

/** Con la interfaz anterior el botón flotante ocupa la esquina: el widget se sitúa encima. Con Admin 2.0 el botón se oculta y el acceso es la cabecera. */
function widgetBottomPx(): number {
  return typeof document !== "undefined" && document.documentElement.dataset.beAdmin ? 16 : 84;
}

export function placeWidget(show: boolean): HTMLElement | null {
  let st = document.getElementById("be-webphone-style") as HTMLStyleElement | null;
  if (!st) { st = document.createElement("style"); st.id = "be-webphone-style"; document.body.appendChild(st); }
  st.textContent = "#zdrmWPhI{position:fixed!important;top:auto!important;left:auto!important;right:16px!important;bottom:" + widgetBottomPx() + "px!important;z-index:2147483000!important;"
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

/** Captura cada UA de JsSIP que crea el widget: sesiones (llamadas) y estado real del registro de la extensión. */
function hookJsSip() {
  const J = (window as unknown as { JsSIP?: { UA?: { prototype: { start: (...a: unknown[]) => unknown } & Record<string, unknown> } } }).JsSIP;
  const proto = J?.UA?.prototype;
  if (!proto || (proto as Record<string, unknown>).__beHooked) return;
  const orig = proto.start;
  (proto as Record<string, unknown>).__beHooked = true;
  proto.start = function (this: Ua, ...a: unknown[]) {
    try {
      uaRef = this;
      const reg = (r: Registration) => () => { if (state.leader) { registration = r; recompute(); bus?.publish(); } };
      this.on("newRTCSession", ((e: { session: Session; originator: string }) => onSession(e.session, e.originator)) as never);
      this.on("registered", reg("registered") as never);
      this.on("unregistered", reg("unregistered") as never);
      this.on("registrationFailed", reg("failed") as never);
      this.on("disconnected", reg("unregistered") as never);
    } catch { /* el widget sigue funcionando sin aviso propio */ }
    return orig.apply(this, a);
  };
}

function onSession(s: Session, originator: string) {
  // Si ya hay una llamada en curso, la nueva (llamada en espera) no sustituye a la visible
  if (localCall && localCall.status !== "ended") return;
  session = s;
  const id = String(s.id ?? `c${Date.now()}-${++callSeq}`);
  const dir = originator === "remote" ? "in" : "out";
  const number = String(s.remote_identity?.uri?.user ?? "");
  silenced.delete(id);
  setLocalCall({ id, dir, number, displayName: String(s.remote_identity?.display_name ?? ""), status: "ringing", startedAt: null, muted: false });
  const talk = () => { if (session === s && localCall) setLocalCall({ ...localCall, status: "talking", startedAt: localCall.startedAt ?? Date.now() }); };
  const end = () => {
    if (session !== s || !localCall) return;
    setLocalCall({ ...localCall, status: "ended" });
    window.setTimeout(() => { if (session === s) { session = null; setLocalCall(null); } }, 4000);
  };
  s.on("accepted", talk); s.on("confirmed", talk); s.on("ended", end); s.on("failed", end);
}

/** Arranca el widget de Zadarma en esta pestaña (solo la líder lo hace). */
async function runWidget() {
  const d = cfg!.d, locale = cfg!.locale;
  registration = "connecting";
  set({ phase: "loading", error: null });
  const fail = (error: "script" | "init") => {
    set({ phase: "error", error });
    if (retries++ < 3) window.setTimeout(() => { if (state.leader) void runWidget(); }, 5000);
  };
  try { for (const src of d.scripts) await loadScript(src); } catch { fail("script"); return; }
  try {
    if (!(await waitForWidgetLibs())) throw new Error("init");
    const fn = (window as unknown as { zadarmaWidgetFn?: (...a: unknown[]) => void }).zadarmaWidgetFn;
    if (typeof fn !== "function") throw new Error("init");
    hookJsSip();
    fn(d.key, d.login, "rounded", WIDGET_LANGS.includes(locale) ? locale : "es", true, { right: "10px", bottom: "5px" });
    for (let i = 0; i < 40 && !document.getElementById("zdrmWPhI"); i++) await new Promise((r) => setTimeout(r, 250));
    if (!placeWidget(state.shown)) throw new Error("init");
    readyAt = Date.now();
    set({ phase: "ready" });
    healTimer = window.setInterval(() => {
      // Con una llamada entrante el widget original debe verse y poder pulsarse: si no, el auricular verde no recibe el clic.
      const ring = document.getElementById("zdrm-incomingRing") as HTMLAudioElement | null;
      const ringing = !!ring && !ring.paused && !ring.ended;
      if (ringing) ringLatchUntil = Date.now() + 120000;
      const visible = state.shown || ringing || Date.now() < ringLatchUntil || !!state.call;
      if (visible && !widgetReachable()) placeWidget(true); else if (!visible) placeWidget(false);
    }, 400);
  } catch { fail("init"); }
}

/** Esta pestaña deja de tener el teléfono (cedió o se lo relevaron): se desregistra y quita el widget. */
function teardown() {
  if (healTimer) { window.clearInterval(healTimer); healTimer = undefined; }
  try { uaRef?.stop?.(); } catch { /* ya parado */ }
  uaRef = null; session = null; localCall = null; registration = "connecting";
  document.getElementById("zdrmWPhI")?.remove();
  document.getElementById("be-webphone-style")?.remove();
  state = { ...state, leader: false };
  set({ phase: "waiting", error: null });
}

function onCommand(cmd: BusCommand, callId: string) {
  if (!localCall || localCall.id !== callId) return; // orden sobre otra llamada: se ignora
  if (cmd === "answer") localAnswer();
  else if (cmd === "reject") localReject();
  else if (cmd === "hangup") localHangUp();
  else if (cmd === "mute") localToggleMute();
}

async function tryTakeover(force: boolean): Promise<"already" | "denied" | "taken" | "unsupported"> {
  if (!bus) return "unsupported";
  lastTakeoverAt = Date.now();
  const r = await bus.takeover();
  if (force && r === "taken") lastTakeoverAt = null;
  return r;
}

/** Estado real del registro leído del UA (no solo de sus eventos, que pueden llegar antes de engancharse). */
function pollRegistration() {
  if (!state.leader) return;
  // El widget de Zadarma crea su conexión SIP bajo demanda (al avisarle su servidor de una llamada): sin UA con el widget ya cargado
  // no hay nada que esperar; se da por preparado y el primer registro real lo confirma el propio widget al sonar.
  if (!uaRef) { if (state.phase === "ready" && registration === "connecting" && Date.now() - readyAt > 3000) { registration = "lazy"; recompute(); bus?.publish(); } return; }
  if (typeof uaRef.isRegistered !== "function") return;
  let r: Registration;
  try { r = uaRef.isRegistered() ? "registered" : uaRef.isConnected?.() ? (registration === "failed" ? "failed" : "unregistered") : (registration === "connecting" ? "connecting" : "unregistered"); } catch { return; }
  if (r !== registration) { registration = r; recompute(); bus?.publish(); }
}

function watch() {
  pollRegistration();
  recompute();
  if (state.leader || !cfg?.d.available || document.hidden) return;
  if (shouldTakeover({ isLeader: false, sessionAvailable: true, visible: true, beat, now: Date.now(), lastAttemptAt: lastTakeoverAt, localCallActive: false })) void tryTakeover(false);
}

/** Arranca el teléfono (una vez por página). Una sola pestaña por navegador y extensión registra la extensión. */
export function startPhone(d: Cfg & { available?: boolean }, locale: string) {
  if (started) return;
  started = true;
  cfg = { d: { ...d, available: true }, locale };
  bindGestureUnlock();
  ringStore.subscribe(recompute);
  const scope = d.login;
  bus = createPhoneBus(browserBusEnv(), scope, TAB_ID, {
    onLead: () => { state = { ...state, leader: true }; beat = null; set({ phase: "loading" }); void runWidget(); },
    onLost: () => teardown(),
    hasActiveCall: () => callActive(toShared(localCall)),
    onCommand,
    onBeat: (b) => { beat = b; recompute(); },
    onSilence: (id) => { silenced.add(id); stopRing(); recompute(); },
  });
  bus.startBeats(() => ({ tabId: TAB_ID, at: Date.now(), visible: !document.hidden, registration, call: toShared(localCall), soundReady: ringStore.get().ready }));
  set({ phase: "waiting" });
  document.addEventListener("visibilitychange", () => { if (state.leader) bus?.publish(); else watch(); });
  // Margen inicial: si hay líder vivo, su latido llega en menos de 2 s; solo entonces se decide si pedir el teléfono
  window.setTimeout(() => { watchTimer = window.setInterval(watch, 1500); watch(); }, 2500);
  bus.join();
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
  if (show && !state.leader) void tryTakeover(true); // el marcador solo existe en la pestaña que tiene el teléfono: se pide aquí
  placeWidget(show);
  set({ shown: show });
  if (show) window.setTimeout(() => (document.getElementById("zdrm-webphone-phonenumber-input") as HTMLInputElement | null)?.focus(), 100);
}

/** «Usar el teléfono en esta pestaña» (acción explícita de la persona). */
export function claimPhoneHere() { return tryTakeover(true); }
/** «Activar sonido de llamadas»: desbloquea el audio del navegador (necesita un gesto de la persona). */
export function enableSound() { return unlockSound(); }
/** Silencia el timbre de esta llamada en todas las pestañas (la llamada sigue sonando en el móvil y puede contestarse). */
export function silenceRing() {
  const c = state.call; if (!c) return;
  silenced.add(c.id); stopRing(); bus?.silence(c.id); recompute();
}

/** Si el control del widget no surte efecto (no hay error pero la llamada sigue sonando), se descuelga/rechaza con la sesión SIP. */
function followUp(act: (s: Session) => void) {
  const s = session, id = localCall?.id;
  window.setTimeout(() => { if (s && session === s && localCall?.id === id && localCall?.status === "ringing") { try { act(s); } catch { /* ya resuelta */ } } }, 1500);
}

function localAnswer() {
  const w = widget();
  if (typeof w?.answer === "function") { try { w.answer(); followUp((s) => s.answer?.({ mediaConstraints: { audio: true, video: false } })); return; } catch { /* sigue */ } }
  if (typeof session?.answer === "function") { try { session.answer({ mediaConstraints: { audio: true, video: false } }); return; } catch { /* sigue */ } }
  showDialer(true);
}
function localReject() {
  const w = widget();
  if (typeof w?.cancel === "function") { try { w.cancel(); followUp((s) => s.terminate?.({ status_code: 486 })); return; } catch { /* sigue */ } }
  if (typeof w?.finishCall === "function") { try { w.finishCall(); followUp((s) => s.terminate?.({ status_code: 486 })); return; } catch { /* sigue */ } }
  if (typeof session?.terminate === "function") { try { session.terminate({ status_code: 486 }); return; } catch { /* sigue */ } }
  showDialer(true);
}
function localHangUp() {
  const w = widget();
  if (typeof w?.finishCall === "function") { try { w.finishCall(); return; } catch { /* sigue */ } }
  localReject();
}
function localToggleMute() {
  if (!session || !localCall || localCall.status !== "talking") return;
  const next = !localCall.muted;
  try { (next ? session.mute : session.unmute)?.call(session, { audio: true }); setLocalCall({ ...localCall, muted: next }); } catch { /* no soportado */ }
}

function remote(cmd: BusCommand) {
  const c = state.call;
  if (!c?.remote || !beat) return false;
  bus?.sendCommand(beat.tabId, cmd, c.id);
  return true;
}
/** Descolgar: en esta pestaña si tiene el teléfono; si no, la orden viaja a la pestaña que lo tiene. */
export function answerCall() { stopRing(); if (!remote("answer")) localAnswer(); }
export function rejectCall() { stopRing(); if (!remote("reject")) localReject(); }
export function hangUp() { if (!remote("hangup")) localHangUp(); }
export function toggleMute() { if (!remote("mute")) localToggleMute(); }
export function canMute() { return state.call?.remote ? true : !!session && typeof session.mute === "function"; }

export function stopHeal() { if (healTimer) window.clearInterval(healTimer); if (watchTimer) window.clearInterval(watchTimer); }
