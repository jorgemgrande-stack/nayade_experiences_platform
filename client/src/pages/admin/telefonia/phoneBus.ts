/**
 * Bus y liderazgo del teléfono web entre pestañas (sin dependencias del navegador: se inyectan para poder probarlo con varias
 * «pestañas» simuladas). Una sola pestaña registra la extensión (cerrojo Web Locks exclusivo, nombre ligado a la extensión); las demás
 * le piden acciones por BroadcastChannel. La pestaña que la persona mira puede pedir el teléfono: primero se pide con cortesía al
 * líder (que no lo cede si hay una llamada) y, si no responde (pestaña dormida o congelada), se toma por la fuerza (`steal`), que es
 * la única forma de recuperar un cerrojo en manos de una pestaña que ya no puede soltarlo.
 */
import { HANDOVER_ACK_MS, HEARTBEAT_MS, type LeaderBeat } from "@shared/phoneCoord";

export type BusCommand = "answer" | "reject" | "hangup" | "mute";
type Msg =
  | { t: "beat"; beat: LeaderBeat }
  | { t: "cmd"; to: string; cmd: BusCommand; callId: string }
  | { t: "handover-req"; to: string; from: string }
  | { t: "handover-reply"; to: string; from: string; ok: boolean }
  | { t: "silence"; callId: string };

export interface ChannelLike { postMessage(m: unknown): void; onmessage: ((e: { data: unknown }) => void) | null; close(): void }
export interface LocksLike {
  request(name: string, opts: { signal?: AbortSignal; steal?: boolean; ifAvailable?: boolean }, cb: (lock: unknown) => Promise<unknown> | unknown): Promise<unknown>;
}
export interface BusEnv {
  channel(name: string): ChannelLike;
  locks: LocksLike | null;
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  setTimeout(fn: () => void, ms: number): unknown;
}
export interface BusCallbacks {
  /** Esta pestaña pasa a ser la líder: debe arrancar el teléfono. */
  onLead(): void;
  /** Esta pestaña deja de ser líder (cedió o se lo quitaron): debe parar el teléfono. */
  onLost(): void;
  hasActiveCall(): boolean;
  onCommand(cmd: BusCommand, callId: string): void;
  onBeat(beat: LeaderBeat): void;
  onSilence(callId: string): void;
}

export function createPhoneBus(env: BusEnv, scope: string, tabId: string, cb: BusCallbacks) {
  const ch = env.channel(`be-phone:${scope}`);
  const lockName = `be-phone-leader:${scope}`;
  let isLeader = false;
  let closed = false;
  let queueAbort: AbortController | null = null;
  let releaseHeld: (() => void) | null = null;
  let lastBeat: LeaderBeat | null = null;
  let beatTimer: unknown = null;
  let getBeat: (() => LeaderBeat | null) | null = null;
  const waiters = new Map<string, (ok: boolean) => void>();

  const post = (m: Msg) => { try { ch.postMessage(m); } catch { /* canal cerrado */ } };

  ch.onmessage = (e) => {
    const m = e.data as Msg;
    if (!m || typeof m !== "object") return;
    if (m.t === "beat") { lastBeat = { ...m.beat, at: env.now() }; if (m.beat.tabId !== tabId) cb.onBeat(lastBeat); return; }
    if (m.t === "silence") { cb.onSilence(m.callId); return; }
    if (m.t === "cmd") { if (isLeader && m.to === tabId) cb.onCommand(m.cmd, m.callId); return; }
    if (m.t === "handover-req") {
      if (!isLeader || m.to !== tabId) return;
      if (cb.hasActiveCall()) { post({ t: "handover-reply", to: m.from, from: tabId, ok: false }); return; }
      post({ t: "handover-reply", to: m.from, from: tabId, ok: true });
      voluntaryRelease();
      return;
    }
    if (m.t === "handover-reply") { if (m.to === tabId) { const w = waiters.get(m.from); w?.(m.ok); } }
  };

  /** Mantiene el cerrojo hasta que se llame a `releaseHeld`. Si se lo roban, la promesa de `request` se rechaza con AbortError. */
  const holder = async () => {
    isLeader = true;
    cb.onLead();
    await new Promise<void>((res) => { releaseHeld = res; });
    isLeader = false;
    releaseHeld = null;
  };
  const onRequestSettled = (err: unknown, requeueMs: number) => {
    const wasStolen = isLeader && !!err;
    if (wasStolen) { const r = releaseHeld; isLeader = false; releaseHeld = null; cb.onLost(); r?.(); }
    if (err && !wasStolen) return; // petición en cola cancelada por nosotros (steal propio o cierre)
    if (!closed) env.setTimeout(queue, requeueMs);
  };
  const queue = () => {
    if (closed || !env.locks || isLeader) return;
    queueAbort = new AbortController();
    env.locks.request(lockName, { signal: queueAbort.signal }, holder).then(() => onRequestSettled(null, 2000), (e) => onRequestSettled(e ?? new Error("abort"), 0));
  };
  const voluntaryRelease = () => {
    if (!isLeader) return;
    const r = releaseHeld;
    cb.onLost();
    r?.();
  };

  const startBeats = (get: () => LeaderBeat | null) => {
    getBeat = get;
    if (beatTimer) return;
    beatTimer = env.setInterval(() => { if (isLeader) publishNow(); }, HEARTBEAT_MS);
  };
  const publishNow = () => { const b = getBeat?.(); if (b && isLeader) post({ t: "beat", beat: { ...b, tabId, at: env.now() } }); };

  return {
    tabId,
    isLeader: () => isLeader,
    lastBeat: () => lastBeat,
    /** Se pone en la cola del cerrojo (sin forzar). Sin Web Locks (navegador antiguo) esta pestaña lidera sin más. */
    join() { if (!env.locks) { isLeader = true; cb.onLead(); return; } queue(); },
    startBeats,
    publish: publishNow,
    sendCommand(to: string, cmd: BusCommand, callId: string) { post({ t: "cmd", to, cmd, callId }); },
    silence(callId: string) { post({ t: "silence", callId }); },
    /**
     * Pide el teléfono para esta pestaña. Devuelve «denied» si el líder tiene una llamada (no se le quita), «taken» si lo consiguió.
     * Sin respuesta del líder (dormido, congelado) lo toma por la fuerza.
     */
    async takeover(): Promise<"already" | "denied" | "taken" | "unsupported"> {
      if (isLeader) return "already";
      if (!env.locks) return "unsupported";
      const target = lastBeat?.tabId;
      if (target && target !== tabId) {
        // Se pregunta al líder: con llamada en curso no cede; si no contesta (pestaña dormida o congelada) se le releva por la fuerza.
        const ok = await new Promise<boolean | "timeout">((res) => { waiters.set(target, res as (ok: boolean) => void); post({ t: "handover-req", to: target, from: tabId }); env.setTimeout(() => res("timeout"), HANDOVER_ACK_MS); });
        waiters.delete(target);
        if (ok === false) return "denied";
        // El líder cedió el cerrojo de buen grado: esta pestaña ya está en la cola y lo recibe; no hace falta forzar nada.
        if (ok === true) return "taken";
      }
      queueAbort?.abort();
      env.locks.request(lockName, { steal: true }, holder).then(() => onRequestSettled(null, 2000), (e) => onRequestSettled(e ?? new Error("abort"), 0));
      return "taken";
    },
    close() {
      closed = true;
      if (beatTimer) env.clearInterval(beatTimer);
      queueAbort?.abort();
      releaseHeld?.();
      try { ch.close(); } catch { /* ya cerrado */ }
    },
  };
}

export type PhoneBus = ReturnType<typeof createPhoneBus>;

export const browserBusEnv = (): BusEnv => ({
  channel: (n) => new BroadcastChannel(n) as unknown as ChannelLike,
  locks: ((navigator as Navigator & { locks?: LocksLike }).locks ?? null),
  now: () => Date.now(),
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (id) => window.clearInterval(id as number),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
});
