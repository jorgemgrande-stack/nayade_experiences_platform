/** Telefonía simulada: escenarios «telefonia» (con actividad) y «telefoniavacia» (estados vacíos). El widget es un script de laboratorio, sin Zadarma ni audio. */
const H = 3600e3;
const NOW = Date.parse("2026-12-26T10:00:00Z");
const call = (i, o) => ({
  key: `c${i}`, direction: "in", state: "ended", from: "+34600111222", to: "+34910000000", did: "+34910000000", extensions: ["100"],
  startedAt: new Date(NOW - i * H).toISOString(), durationSeconds: 80, answeredBy: "100", attempts: [], contactRef: null, hasRecording: false,
  missed: false, result: "answered", noteCount: 0, followup: null, ...o,
});
const llamadas = [
  call(1, { missed: true, result: "missed", answeredBy: null, followup: { state: "pending", attempts: 0, reason: "callback", autoResolved: false, resolvedAt: null } }),
  call(2, { direction: "out", from: "+34910000000", to: "+34655333444" }),
  call(3, { result: "ai", answeredBy: "103" }),
  call(5, { missed: true, result: "missed", from: "+34677888999", answeredBy: null, followup: { state: "pending", attempts: 1, reason: "callback", autoResolved: false, resolvedAt: null } }),
];
export default (esc) => {
  if (esc.id !== "telefonia" && esc.id !== "telefoniavacia") return {};
  const vacio = esc.id === "telefoniavacia";
  const pasos = ["number", "extensions", "greeting", "web"];
  return {
    "zadarma.webPhoneSession": { enabled: true, available: true, key: "lab", login: "lab-100", scripts: ["/__lab/zadarma-simulado.js"] },
    "zadarma.webPhoneIdentify": { found: true, name: "Marta López", path: "/admin/crm/clientes/1" },
    "zadarma.phoneSchema": { checked: true, ready: true },
    "zadarma.overview": { mode: "simulated", access: { pbx: { allowed: true, reason: null } }, numbers: [{ e164: "+34910000000", assignments: [] }] },
    "zadarma.deskSetup": { complete: vacio ? false : true, steps: pasos.map((id, i) => ({ id, done: vacio ? false : true })) },
    "zadarma.deskOverview": vacio
      ? { counts: { received: 0, made: 0, missed: 0, answered: 0, answeredByAi: 0, pendingCallbacks: 0 }, recent: [], sync: { state: "waiting_first_event", lastEventAt: null } }
      : { counts: { received: 6, made: 2, missed: 2, answered: 4, answeredByAi: 1, pendingCallbacks: 2 }, recent: llamadas, sync: { state: "ok", lastEventAt: new Date(NOW).toISOString() } },
    "zadarma.deskHistory": vacio ? { rows: [], total: 0, sync: { state: "waiting_first_event", lastEventAt: null } } : { rows: llamadas, total: llamadas.length, sync: { state: "ok", lastEventAt: null } },
    "zadarma.deskPending": (e) => (vacio || e?.state === "resolved" ? [] : llamadas.filter((c) => c.followup)),
    "zadarma.deskTeam": vacio
      ? { extensions: [] }
      : { extensions: [
        { number: "100", name: "Marta", kind: "person", mine: true, isGeneral: true, people: [{ name: "Marta López" }], ringedToday: 5, answeredToday: 4, lastCallAt: null },
        { number: "101", name: "Pablo", kind: "person", mine: false, isGeneral: false, people: [{ name: "Pablo Ruiz" }], ringedToday: 3, answeredToday: 2, lastCallAt: null },
        { number: "103", name: "Elea", kind: "ai", mine: false, isGeneral: false, people: [], ringedToday: 1, answeredToday: 1, lastCallAt: null },
      ] },
  };
};
