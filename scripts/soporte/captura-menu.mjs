import { chromium } from "@playwright/test";
const PORT = 8095, PW = "Panel-Segura-2026-qa!";
const [T, E, OUT] = process.argv.slice(2);
const b = await chromium.launch();
const crm = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await crm.goto(`http://localhost:${PORT}/`); await crm.fill("#login-user", "sara"); await crm.fill("#login-password", "Monte-Gestion-Roble-7731");
await crm.getByRole("button", { name: /iniciar/i }).first().click(); await crm.waitForSelector("#login-user", { state: "detached" });
await crm.goto(`http://localhost:${PORT}/#/soporte`); await crm.waitForTimeout(2500);
await crm.locator("tr", { hasText: "No carga la reserva online" }).first().click(); await crm.waitForSelector(".so-comment-form");
await crm.fill(".so-comment-form textarea", "Actualización: el calendario ya carga con normalidad; confírmenos si lo ve bien.");
await crm.getByRole("button", { name: "Responder al cliente", exact: true }).click(); await crm.waitForTimeout(2000);
for (const [tag, w, h] of [["1440", 1440, 900], ["768", 768, 1024], ["390", 390, 844]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } }); const p = await ctx.newPage();
  await p.goto(`http://${T}.localhost:${PORT}/admin/login`);
  await p.evaluate(async ([e, pw]) => fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: e, password: pw }) }), [E, PW]);
  await p.goto(`http://${T}.localhost:${PORT}/admin/soporte`); await p.waitForTimeout(3500);
  if (w < 800) { await p.getByRole("button", { name: /men[uú]|abrir/i }).first().click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(600); }
  const item = p.locator("aside a[href='/admin/soporte'], nav a[href='/admin/soporte']").first();
  await item.scrollIntoViewIfNeeded().catch(() => {});
  const badge = await p.locator("aside a[href='/admin/soporte'] span.sr-only, nav a[href='/admin/soporte'] span.sr-only").allInnerTexts().catch(() => []);
  console.log(tag, "badge:", JSON.stringify(badge));
  await p.screenshot({ path: `${OUT}/menu-soporte-contador-${tag}.png` });
  await ctx.close();
}
await b.close();
