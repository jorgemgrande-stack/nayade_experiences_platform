/**
 * Coordinación del teléfono web entre pestañas del panel (lógica pura, sin navegador).
 * Una sola pestaña registra la extensión («líder»); las demás consultan su estado y le piden acciones. El líder ideal es la pestaña
 * que la persona está mirando: una pestaña en segundo plano no suena, puede dormirse y deja el teléfono sin atender.
 */
export const HEARTBEAT_MS = 1500;
export const STALE_MS = 5000;
export const HANDOVER_ACK_MS = 1200;
export const TAKEOVER_COOLDOWN_MS = 10_000;

/** «lazy»: el widget del proveedor está cargado pero registra la extensión solo al llegar una llamada; no hay evidencia de registro. */
export type Registration = "connecting" | "registered" | "lazy" | "unregistered" | "failed";
export type SharedCall = { id: string; dir: "in" | "out"; number: string; displayName: string; status: "ringing" | "talking" | "ended"; startedAt: number | null; muted: boolean };
export type LeaderBeat = { tabId: string; at: number; visible: boolean; registration: Registration; call: SharedCall | null; soundReady: boolean };

export const callActive = (c: SharedCall | null | undefined): boolean => !!c && c.status !== "ended";

/** ¿El líder sigue vivo? Sin latido reciente (pestaña dormida, congelada o cerrada) no lo está. */
export function leaderAlive(beat: LeaderBeat | null | undefined, now: number): boolean {
  return !!beat && now - beat.at <= STALE_MS;
}

export type TakeoverInput = {
  isLeader: boolean;
  sessionAvailable: boolean;
  visible: boolean;
  beat: LeaderBeat | null;
  now: number;
  lastAttemptAt: number | null;
  localCallActive: boolean;
};

/**
 * ¿Debe esta pestaña pedir el teléfono? Solo si la persona la está mirando y el teléfono NO está en una pestaña también visible.
 * Nunca mientras haya una llamada en curso o sonando en el líder vivo (no se le quita una llamada).
 */
export function shouldTakeover(i: TakeoverInput): boolean {
  if (i.isLeader || !i.sessionAvailable || !i.visible || i.localCallActive) return false;
  if (i.lastAttemptAt !== null && i.now - i.lastAttemptAt < TAKEOVER_COOLDOWN_MS) return false;
  if (!i.beat) return true; // nadie lo tiene (aún)
  if (!leaderAlive(i.beat, i.now)) return true; // líder muerto o dormido
  if (callActive(i.beat.call)) return false;
  return !i.beat.visible; // el líder está en segundo plano: el teléfono pasa a la pestaña que se mira
}

export type PhoneStatus = "ready" | "loaded" | "connecting" | "sound_pending" | "unregistered" | "ringing" | "in_call" | "disconnected";

/** Estado que ve la persona. Nunca se infiere «preparado» sin registro confirmado de la extensión. */
export function resolvePhoneStatus(i: {
  available: boolean;
  isLeader: boolean;
  phase: "idle" | "waiting" | "loading" | "ready" | "error";
  registration: Registration;
  call: SharedCall | null;
  soundReady: boolean;
  beat: LeaderBeat | null;
  now: number;
}): PhoneStatus {
  if (callActive(i.call)) return i.call!.status === "talking" || i.call!.dir === "out" ? "in_call" : "ringing";
  if (!i.available || i.phase === "error") return "disconnected";
  if (i.isLeader) {
    if (i.phase !== "ready" || i.registration === "connecting") return "connecting";
    if (i.registration === "lazy") return i.soundReady ? "loaded" : "sound_pending";
    if (i.registration !== "registered") return "unregistered";
    return i.soundReady ? "ready" : "sound_pending";
  }
  // Pestaña no líder: lo que cuenta es el estado del líder vivo
  if (!leaderAlive(i.beat, i.now)) return "connecting"; // se está pidiendo el teléfono a esta pestaña
  if (i.beat!.registration === "connecting") return "connecting";
  if (i.beat!.registration === "lazy") return i.soundReady ? "loaded" : "sound_pending";
  if (i.beat!.registration !== "registered") return "unregistered";
  return i.soundReady ? "ready" : "sound_pending";
}

/** Qué pestaña suena: una de las visibles; si ninguna lo está, la líder. Devuelve si ESTA pestaña es candidata. */
export function isRingCandidate(i: { visible: boolean; isLeader: boolean; leaderVisible: boolean }): boolean {
  return i.visible || (i.isLeader && !i.leaderVisible);
}
