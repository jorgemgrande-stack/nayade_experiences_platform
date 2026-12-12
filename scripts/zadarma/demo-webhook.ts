/**
 * Envía a la demo local avisos de Zadarma FICTICIOS y FIRMADOS con el secreto del recorrido simulado, para ver el historial
 * (llamada entrante atendida por dos extensiones, llamada perdida, SMS recibido). Solo para la demo local simulada.
 *   pnpm exec tsx scripts/zadarma/demo-webhook.ts [llamadas|sms|todo]
 */
import mysql from "mysql2/promise";
import { webhookSignatures } from "../../server/zadarma/signing";

const BASE = process.env.DEMO_BASE ?? "http://127.0.0.1:3002";
// El proxy de demo (demo-proxy.cjs) añade el dominio de la empresa de prueba: fetch no permite fijar la cabecera Host.
const DB = process.env.DEMO_TENANT_DB ?? "mysql://root:root@127.0.0.1:33610/es_demo";
const DID = process.env.DEMO_DID ?? "34910000011";

async function send(event: Record<string, string>, secret: string) {
  const body = new URLSearchParams(event).toString();
  const r = await fetch(`${BASE}/api/zadarma/webhook`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", signature: webhookSignatures(event.event, event, secret)[0] }, body });
  console.log(event.event, event.pbx_call_id ?? "", r.status, (await r.text()).slice(0, 80));
}

async function main() {
  const what = process.argv[2] ?? "todo";
  const db = await mysql.createConnection(DB);
  const [[acc]] = (await db.query("SELECT provider_user_id FROM zadarma_account LIMIT 1")) as unknown as [[{ provider_user_id: string }]];
  await db.end();
  // Cuenta conectada con claves (demo-pilot-seed.ts): el secreto de los avisos es el secreto ficticio de esas claves; si la cuenta se dio de alta
  // por el distribuidor simulado, es el que genera el simulador a partir del usuario.
  const secret = process.env.DEMO_WEBHOOK_SECRET ?? (String(acc.provider_user_id).startsWith("key-") ? "ci-only-placeholder-not-a-secret-piloto-1" : `sim-secret-${acc.provider_user_id}`);
  const ev = (event: string, id: string, extra: Record<string, string> = {}) => ({ event, pbx_call_id: id, call_start: "2026-12-12 10:00:00", ...extra });
  if (what === "llamadas" || what === "todo") {
    for (const e of [
      ev("NOTIFY_START", "demo-1", { caller_id: "34699000111", called_did: DID }),
      ev("NOTIFY_INTERNAL", "demo-1", { caller_id: "34699000111", called_did: DID, internal: "101" }),
      ev("NOTIFY_INTERNAL", "demo-1", { caller_id: "34699000111", called_did: DID, internal: "102" }),
      ev("NOTIFY_END", "demo-1", { caller_id: "34699000111", called_did: DID, internal: "102", duration: "42", disposition: "answered" }),
      ev("NOTIFY_START", "demo-2", { caller_id: "34699000222", called_did: DID }),
      ev("NOTIFY_END", "demo-2", { caller_id: "34699000222", called_did: DID, duration: "0", disposition: "no answer" }),
    ]) await send(e, secret);
  }
  if (what === "sms" || what === "todo") {
    const sms = { event: "SMS", result: JSON.stringify({ caller_id: "34699000333", caller_did: DID, text: "Hola, ¿abrís el sábado?", sms_id: "demo-sms-1" }) };
    await send(sms as unknown as Record<string, string>, secret);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
