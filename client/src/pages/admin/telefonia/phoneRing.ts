/**
 * Timbre del teléfono web (WebAudio, sin ficheros). Los navegadores no dejan sonar hasta que la persona ha interactuado con la página:
 * el estado «sonido listo» se detecta de verdad (AudioContext en «running») y, si falta, la interfaz ofrece «Activar sonido de llamadas».
 * Un solo timbre aunque haya varias pestañas: cada llamada se reclama con un Web Lock propio (`be-ring-<llamada>`, sin esperar).
 */
type Prefs = { enabled: boolean; volume: number };
const KEY = "be-phone-ring";
let ctx: AudioContext | null = null;
let timer: number | undefined;
let ringingId: string | null = null;
let releaseRing: (() => void) | null = null;
let gestureBound = false;
const listeners = new Set<() => void>();

function readPrefs(): Prefs {
  try { const p = JSON.parse(localStorage.getItem(KEY) ?? "null"); if (p && typeof p.volume === "number") return { enabled: p.enabled !== false, volume: Math.min(1, Math.max(0, p.volume)) }; } catch { /* sin preferencias */ }
  return { enabled: true, volume: 0.6 };
}
let prefs: Prefs = readPrefs();
const emit = () => listeners.forEach((l) => l());
let snap = { ready: false, enabled: prefs.enabled, volume: prefs.volume, ringing: false };
const refresh = () => {
  const n = { ready: ctx?.state === "running", enabled: prefs.enabled, volume: prefs.volume, ringing: !!ringingId };
  if (n.ready === snap.ready && n.enabled === snap.enabled && n.volume === snap.volume && n.ringing === snap.ringing) return;
  snap = n; emit();
};

export const ringStore = { subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }, get: () => snap };

function context(): AudioContext | null {
  if (ctx) return ctx;
  const C = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext });
  const Ctor = C.AudioContext ?? C.webkitAudioContext;
  if (!Ctor) return null;
  try { ctx = new Ctor(); ctx.onstatechange = refresh; } catch { return null; }
  return ctx;
}

/** Se llama en un gesto de la persona (clic, tecla): desbloquea el audio. Se engancha solo una vez a toda la página. */
export function unlockSound(): Promise<boolean> {
  const c = context();
  if (!c) return Promise.resolve(false);
  return c.resume().then(() => { refresh(); return c.state === "running"; }, () => false);
}
export function bindGestureUnlock() {
  if (gestureBound || typeof window === "undefined") return;
  gestureBound = true;
  const h = () => { void unlockSound().then((ok) => { if (ok) { window.removeEventListener("pointerdown", h, true); window.removeEventListener("keydown", h, true); } }); };
  window.addEventListener("pointerdown", h, true); window.addEventListener("keydown", h, true);
  context(); refresh();
}

export function setRingPrefs(p: Partial<Prefs>) {
  prefs = { ...prefs, ...p };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* sin almacenamiento */ }
  refresh();
}

/** Un «ring-ring» de teléfono: dos pulsos de 0,4 s con dos tonos mezclados. */
function burst() {
  const c = ctx; if (!c || c.state !== "running" || !prefs.enabled || prefs.volume <= 0) return;
  const t0 = c.currentTime;
  for (const off of [0, 0.5]) {
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0 + off);
    g.gain.exponentialRampToValueAtTime(0.35 * prefs.volume, t0 + off + 0.03);
    g.gain.setValueAtTime(0.35 * prefs.volume, t0 + off + 0.37);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.4);
    g.connect(c.destination);
    for (const f of [440, 480]) { const o = c.createOscillator(); o.type = "sine"; o.frequency.value = f; o.connect(g); o.start(t0 + off); o.stop(t0 + off + 0.42); }
  }
}

function loopStart() { burst(); timer = window.setInterval(burst, 3000); }
function loopStop() { if (timer) { window.clearInterval(timer); timer = undefined; } }

/** Prueba corta desde ajustes: devuelve false si el navegador sigue bloqueando el audio. */
export async function testRing(): Promise<boolean> {
  const ok = await unlockSound();
  if (ok) burst();
  return ok;
}

/**
 * Empieza a sonar para una llamada si esta pestaña gana el turno (un solo timbre por llamada en todo el navegador).
 * Devuelve true si suena aquí. Se para con `stopRing()`.
 */
export async function startRing(callId: string): Promise<boolean> {
  if (ringingId === callId) return true;
  stopRing();
  if (!prefs.enabled) return false;
  const locks = (navigator as Navigator & { locks?: { request: (n: string, o: { ifAvailable: boolean }, cb: (l: unknown) => Promise<void> | void) => Promise<unknown> } }).locks;
  const begin = () => { ringingId = callId; loopStart(); refresh(); };
  if (!locks) { begin(); return true; }
  let won = false;
  void locks.request(`be-ring-${callId}`, { ifAvailable: true }, (l) => {
    if (!l) return;
    won = true;
    begin();
    return new Promise<void>((res) => { releaseRing = res; });
  });
  await Promise.resolve();
  return won;
}
export function stopRing() {
  loopStop();
  ringingId = null;
  const r = releaseRing; releaseRing = null; r?.();
  refresh();
}
export const isRinging = () => !!ringingId;
