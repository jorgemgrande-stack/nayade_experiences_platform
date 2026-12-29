/** Telefonía simulada, parte 2 (28/12): llamadas con «Atendió» (persona, IA, perdida, cancelada, rechazada, desvío fallido, técnica, sin identificar). Datos ficticios; se carga después de ref-telefonia.mjs y lo pisa. */
const H = 3600e3;
const NOW = Date.parse("2026-12-26T10:00:00Z");
const names = { "100": "Marta", "101": "Pablo", "103": "Elea" };
const att = (kind, extension, confirmation, detail = null, ringed = ["100", "101"]) => ({ kind, extension, extensionName: extension ? names[extension] ?? null : null, ringedExtensions: ringed, confirmation, detail });
const call = (i, o) => ({
  key: `a${i}`, direction: "in", state: "ended", from: `+3460011${1000 + i}`, to: "+34910000000", did: "+34910000000", extensions: ["100", "101"],
  startedAt: new Date(NOW - i * H).toISOString(), durationSeconds: 75, answeredBy: "100", attempts: [], contactRef: null, hasRecording: false,
  missed: false, result: "answered", noteCount: 0, followup: null, attendance: att("human", "100", "provider"), ...o,
});
const pend = (reason = "callback", attempts = 0) => ({ state: "pending", attempts, reason, autoResolved: false, resolvedAt: null });
const llamadas = [
  call(1, { answeredBy: "101", attendance: att("human", "101", "provider") }),
  call(2, { result: "ai", answeredBy: "103", extensions: ["100", "101", "103"], hasRecording: true, followup: pend("ai"), attendance: att("ai", "103", "vapi_linked", null, ["100", "101", "103"]) }),
  call(3, { result: "ai", answeredBy: "103", extensions: ["100", "101", "103"], attendance: att("ai", "103", "extension_only", null, ["100", "101", "103"]) }),
  call(4, { missed: true, result: "missed", answeredBy: null, durationSeconds: 0, followup: pend(), attendance: att("missed", null, "provider", "no answer") }),
  call(5, { missed: true, result: "missed", answeredBy: null, durationSeconds: 0, attendance: att("cancelled", null, "provider", "cancel") }),
  call(6, { missed: true, result: "missed", answeredBy: null, durationSeconds: 0, followup: pend(), attendance: att("rejected", null, "provider", "busy") }),
  call(7, { missed: true, result: "missed", answeredBy: null, durationSeconds: 0, extensions: ["100", "101", "103"], followup: pend("callback", 1), attendance: att("forward_failed", null, "provider", "failed", ["100", "101", "103"]) }),
  call(8, { missed: true, result: "missed", answeredBy: null, durationSeconds: 0, attendance: att("technical", null, "provider", "no money") }),
  call(9, { answeredBy: null, attendance: att("unidentified", null, "insufficient") }),
  call(11, { result: "ai", answeredBy: "103", extensions: ["100", "101", "103"], hasRecording: false, followup: null, attendance: att("ai", "103", "vapi_inferred", null, ["100", "101", "103"]) }),
  call(12, { result: "ai", answeredBy: "103", extensions: ["100", "101", "103"], hasRecording: false, followup: null, attendance: att("ai", "103", "vapi_linked", null, ["100", "101", "103"]) }),
  call(10, { direction: "out", from: "+34910000000", to: "+34655333444", extensions: ["100"], attendance: att("outbound", "100", "provider", null, ["100"]) }),
];
export default (esc) => {
  const loc = { "uiLocale.get": () => ({ locale: process.env.LAB_VOZ_LOCALE === "de" ? "de" : "es" }) };
  // En alemán el idioma de la interfaz vale para todos los escenarios de la comparativa (antes solo para Voice).
  if (esc.id !== "telefonia" && esc.id !== "telefoniavacia") return process.env.LAB_VOZ_LOCALE === "de" ? loc : {};
  if (esc.id === "telefoniavacia") return loc;
  return {
    ...loc,
    "zadarma.deskHistory": { rows: llamadas, total: llamadas.length, sync: { state: "ok", lastEventAt: new Date(NOW).toISOString() } },
    "zadarma.deskOverview": { counts: { received: 9, made: 1, missed: 5, answered: 4, answeredByAi: 2, pendingCallbacks: 4 }, recent: llamadas, sync: { state: "ok", lastEventAt: new Date(NOW).toISOString() } },
    "zadarma.deskPending": (e) => (e?.state === "resolved" ? [] : llamadas.filter((c) => c.followup)),
    "zadarma.deskAiComplement": (e) => (e?.callKey === "a12"
      ? { linkState: "linked", summary: "Cliente ficticio pide hablar con una persona; Elea transfiere la llamada.", reason: "Atención humana", needsCallback: false, inferred: false, transferred: true }
      : e?.callKey === "a2"
      ? { linkState: "linked", summary: "Cliente ficticio pide cita para la próxima semana.", reason: "Solicitud de cita", needsCallback: true }
      : { linkState: "pending" }),
  };
};
