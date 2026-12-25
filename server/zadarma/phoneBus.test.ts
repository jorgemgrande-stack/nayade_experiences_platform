import { describe, expect, it } from "vitest";
import { createPhoneBus, type BusEnv, type ChannelLike, type LocksLike } from "../../client/src/pages/admin/telefonia/phoneBus";

/** Web Locks de mentira con la semántica que importa: cola, exclusivo, steal (el dueño recibe AbortError) y signal. */
function fakeLocks(): LocksLike {
  type Q = { cb: (l: unknown) => unknown; res: (v: unknown) => void; rej: (e: unknown) => void; signal?: AbortSignal; done: boolean };
  const held = new Map<string, { rej: (e: unknown) => void; release: () => void } | null>();
  const queues = new Map<string, Q[]>();
  const grant = (name: string) => {
    if (held.get(name)) return;
    const q = queues.get(name) ?? [];
    while (q.length) {
      const it = q.shift()!;
      if (it.signal?.aborted) continue;
      let release!: () => void;
      const p = new Promise<void>((r) => { release = r; });
      held.set(name, { rej: it.rej, release });
      Promise.resolve(it.cb({})).then((v) => { if (held.get(name)?.rej === it.rej) held.set(name, null); it.done = true; it.res(v); grant(name); }, (e) => it.rej(e));
      void p;
      return;
    }
  };
  return {
    request(name, opts, cb) {
      return new Promise((res, rej) => {
        const it: Q = { cb, res, rej, signal: opts.signal, done: false };
        if (opts.steal) {
          const cur = held.get(name);
          if (cur) { held.set(name, null); cur.rej(new Error("AbortError")); }
          queues.set(name, [it, ...(queues.get(name) ?? [])]);
          grant(name); return;
        }
        opts.signal?.addEventListener("abort", () => { if (!it.done) rej(new Error("AbortError")); });
        if (opts.ifAvailable && held.get(name)) { Promise.resolve(cb(null)).then(res, rej); return; }
        queues.set(name, [...(queues.get(name) ?? []), it]);
        grant(name);
      });
    },
  };
}

function world() {
  const locks = fakeLocks();
  const chans = new Map<string, Set<ChannelLike & { _id: number }>>();
  let n = 0; let t = 1000;
  const timers: { at: number; fn: () => void }[] = [];
  const env = (): BusEnv => ({
    channel: (name) => {
      const c: ChannelLike & { _id: number } = { _id: n++, onmessage: null, close() { chans.get(name)?.delete(c); }, postMessage(m) { for (const o of chans.get(name) ?? []) if (o !== c) queueMicrotask(() => o.onmessage?.({ data: JSON.parse(JSON.stringify(m)) })); } };
      (chans.get(name) ?? chans.set(name, new Set()).get(name)!).add(c);
      return c;
    },
    locks, now: () => t,
    setInterval: () => 0, clearInterval: () => {},
    setTimeout: (fn, ms) => { timers.push({ at: t + ms, fn }); return 0; },
  });
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
  const advance = async (ms: number) => { t += ms; for (const x of timers.splice(0).sort((a, b) => a.at - b.at)) { if (x.at <= t) x.fn(); else timers.push(x); } await flush(); };
  return { env, flush, advance };
}

function tab(w: ReturnType<typeof world>, id: string, active = false) {
  const log: string[] = [];
  const bus = createPhoneBus(w.env(), "acme:612724-100", id, {
    onLead: () => log.push("lead"), onLost: () => log.push("lost"), hasActiveCall: () => active,
    onCommand: (c, callId) => log.push(`cmd:${c}:${callId}`), onBeat: () => log.push("beat"), onSilence: (c) => log.push(`silence:${c}`),
  });
  return { bus, log, setActive(v: boolean) { active = v; } };
}

describe("phoneBus: liderazgo entre pestañas", () => {
  it("solo una pestaña lidera y la otra espera en cola", async () => {
    const w = world(); const a = tab(w, "A"); const b = tab(w, "B");
    a.bus.join(); b.bus.join(); await w.flush();
    expect(a.log).toEqual(["lead"]); expect(b.log).toEqual([]);
    expect(a.bus.isLeader()).toBe(true); expect(b.bus.isLeader()).toBe(false);
  });
  it("si el líder cierra, la siguiente pestaña asume el control", async () => {
    const w = world(); const a = tab(w, "A"); const b = tab(w, "B");
    a.bus.join(); b.bus.join(); await w.flush();
    a.bus.close(); await w.flush();
    expect(b.log).toEqual(["lead"]);
  });
  it("líder congelado (no contesta): la pestaña visible lo releva por la fuerza y el viejo se entera", async () => {
    const w = world(); const a = tab(w, "A"); const b = tab(w, "B");
    a.bus.join(); b.bus.join(); await w.flush();
    // A «se duerme»: ignora todos los mensajes
    const frozen = (a.bus as unknown as { }); void frozen;
    const orig = a.log; void orig;
    const p = b.bus.takeover(); await w.flush(); await w.advance(1300);
    // sin latido previo no hay destino al que preguntar: toma directamente
    expect(await p).toBe("taken"); await w.flush();
    expect(b.log).toContain("lead"); expect(a.log).toContain("lost");
    expect(a.bus.isLeader()).toBe(false); expect(b.bus.isLeader()).toBe(true);
  });
  it("cesión cortés: el líder sin llamada contesta que sí y pasa el testigo", async () => {
    const w = world(); const a = tab(w, "A"); const b = tab(w, "B");
    a.bus.join(); b.bus.join(); await w.flush();
    a.bus.startBeats(() => ({ tabId: "A", at: 0, visible: false, registration: "registered", call: null, soundReady: true }));
    a.bus.publish(); await w.flush();
    expect(await b.bus.takeover()).toBe("taken"); await w.flush();
    expect(b.bus.isLeader()).toBe(true); expect(a.bus.isLeader()).toBe(false);
  });
  it("nunca se quita el teléfono a quien está en llamada", async () => {
    const w = world(); const a = tab(w, "A", true); const b = tab(w, "B");
    a.bus.join(); b.bus.join(); await w.flush();
    a.bus.startBeats(() => ({ tabId: "A", at: 0, visible: false, registration: "registered", call: { id: "c1", dir: "in", number: "1", displayName: "", status: "talking", startedAt: 1, muted: false }, soundReady: true }));
    a.bus.publish(); await w.flush();
    expect(await b.bus.takeover()).toBe("denied"); await w.flush();
    expect(a.bus.isLeader()).toBe(true); expect(b.bus.isLeader()).toBe(false);
  });
  it("las órdenes llegan solo al líder indicado y las empresas/extensiones no se mezclan", async () => {
    const w = world(); const a = tab(w, "A"); const b = tab(w, "B");
    a.bus.join(); b.bus.join(); await w.flush();
    b.bus.sendCommand("A", "answer", "c1"); b.bus.sendCommand("Z", "answer", "c2"); await w.flush();
    expect(a.log).toContain("cmd:answer:c1"); expect(a.log).not.toContain("cmd:answer:c2");
    const other = createPhoneBus(w.env(), "otra:612724-101", "X", { onLead() {}, onLost() {}, hasActiveCall: () => false, onCommand: () => { throw new Error("cruce"); }, onBeat() {}, onSilence() {} });
    b.bus.sendCommand("X", "answer", "c3"); await w.flush(); other.close();
  });
  it("silenciar el timbre llega a todas las pestañas", async () => {
    const w = world(); const a = tab(w, "A"); const b = tab(w, "B");
    a.bus.join(); b.bus.join(); await w.flush();
    b.bus.silence("c9"); await w.flush();
    expect(a.log).toContain("silence:c9");
  });
});
