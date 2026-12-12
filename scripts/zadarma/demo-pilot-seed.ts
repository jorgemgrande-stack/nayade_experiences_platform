/**
 * Deja la empresa de prueba como «empresa piloto simulada» con lo que el cliente se encuentra después de conectar Zadarma:
 * cuenta conectada, UN número español (+34 910 00 00 11, Madrid, sin documentación), una centralita aplicada y dos extensiones.
 * Todo es SIMULADO y ficticio: no sale nada a Internet, no se compra ni se llama a nadie. Se repite tras cada reinicio del servidor
 * (el Zadarma simulado vive en memoria; si la empresa ya tiene la cuenta, el script no duplica nada).
 *
 *   node scripts/zadarma/demo-proxy.cjs 3001      # proxy en http://localhost:3002
 *   pnpm exec tsx scripts/zadarma/demo-pilot-seed.ts
 *
 * Con --sms añade además un móvil +34 (600 00 00 31) con su documentación aprobada y dos SMS de prueba (uno aceptado y otro rechazado)
 * para que la pantalla de SMS tenga historial. Los avisos de llamadas y SMS recibidos se generan con demo-webhook.ts.
 *
 * Variables opcionales: DEMO_BASE (por defecto http://localhost:3002), DEMO_TENANT (demo), DEMO_PASSWORD (valor ficticio).
 */
import superjson from "superjson";

const BASE = process.env.DEMO_BASE ?? "http://localhost:3002";
const TENANT = process.env.DEMO_TENANT ?? "demo";
const PASS = process.env.DEMO_PASSWORD ?? "ci-only-placeholder-not-a-secret-demo";
// Claves ficticias inequívocas (mismo patrón que las pruebas; la clave solo identifica la cuenta simulada)
const KEYS = { userKey: "ci-only-placeholder-not-a-secret-key-piloto", userSecret: "ci-only-placeholder-not-a-secret-piloto-1" };
let cookie = "";

async function login() {
  const r = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ email: `operador@${TENANT}.example`, password: PASS }) });
  if (!r.ok) throw new Error(`login ${r.status}`);
  cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}
async function call<T = any>(proc: string, input?: unknown, kind: "mutation" | "query" = "mutation"): Promise<T> {
  const body = input === undefined ? undefined : JSON.stringify(superjson.serialize(input));
  const url = kind === "query" ? `${BASE}/api/trpc/${proc}${body ? `?input=${encodeURIComponent(body)}` : ""}` : `${BASE}/api/trpc/${proc}`;
  const r = await fetch(url, { method: kind === "query" ? "GET" : "POST", headers: { "content-type": "application/json", cookie, origin: BASE }, body: kind === "mutation" ? body : undefined });
  const j: any = await r.json();
  if (!r.ok) throw new Error(`${proc}: ${j?.error?.json?.message ?? r.status}`);
  return superjson.deserialize(j.result.data) as T;
}

const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString("base64");
const TITULAR = { salutation: "COMPANY", firstName: "Ana", lastName: "Prueba", organization: "Empresa de prueba SL", email: "titular@demo.example", phone: "+34600000000", country: "ES", city: "Madrid", address: "Calle Ficticia 1", zipCode: "28001", street: "Calle Ficticia", buildingNumber: "1" };

async function seedSms() {
  const ov = await call("zadarma.overview", undefined, "query");
  if (!ov.numbers.some((n: any) => n.e164 === "+34600000031")) {
    const g = await call("zadarma.createDocGroup", { directionId: "3003", holder: TITULAR });
    await call("zadarma.uploadDoc", { id: g.id, type: "passport", fileName: "documento-ficticio.png", dataBase64: PNG_B64 });
    await call("zadarma.orderNumber", { directionId: "3003", numberId: "sim-34600000031", e164: "+34600000031", receiveSms: true, docGroupId: g.id, module: "sms" });
    await call("zadarma.simulateReview", { id: g.id, verdict: "approve" });
    await call("zadarma.syncNumbers");
  }
  const hist = await call("zadarma.smsHistory", undefined, "query");
  if (!hist.length) {
    await call("zadarma.sendSms", { sender: "+34600000031", recipients: ["+34699111222"], text: "Hola, tu cita es mañana a las 10:00. (mensaje de prueba)" });
    await call("zadarma.sendSms", { sender: "+34600000031", recipients: ["+34699000000"], text: "Prueba con un destino que Zadarma simulado rechaza." });
  }
}

async function main() {
  await login();
  let ov = await call("zadarma.overview", undefined, "query");
  if (ov.account.state === "none") await call("zadarma.connectExistingAccount", KEYS);
  else if (ov.account.state === "disconnected") await call("zadarma.connectExistingAccount", KEYS);
  ov = await call("zadarma.overview", undefined, "query");
  if (ov.account.state !== "active") throw new Error(`la cuenta no está activa (${ov.account.state})`);
  if (!ov.numbers.some((n: any) => n.e164 === "+34910000011")) {
    await call("zadarma.orderNumber", { directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011" });
  }
  await call("zadarma.syncNumbers");
  await call("zadarma.savePbx", {
    mainNumber: "+34910000011",
    greeting: { text: "Bienvenido a Empresa de prueba. Le atendemos enseguida." },
    extensions: [{ number: "101", name: "Recepción" }, { number: "102", name: "Reservas" }],
    groups: [{ id: "atencion", name: "Atención al cliente", members: ["101", "102"], strategy: "roundrobin", ringSeconds: 20 }],
    fallback: { type: "voicemail", destination: null },
    voiceTransfer: { destination: null, message: null },
  });
  await call("zadarma.applyPbx");
  if (process.argv.includes("--sms")) await seedSms();
  const fin = await call("zadarma.overview", undefined, "query");
  console.log(`empresa piloto simulada lista: cuenta ${fin.account.state}, ${fin.numbers.length} número(s), centralita aplicada. Panel: ${BASE}/admin/atencion-comercial/mis-numeros`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
