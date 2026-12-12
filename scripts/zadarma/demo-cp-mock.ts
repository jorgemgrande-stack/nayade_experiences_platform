/**
 * Plano de control SIMULADO para el entorno local de demostración (solo desarrollo, datos del catálogo oficial del repo):
 * responde `GET /cp/v1/commerce/:empresa/catalog` con el catálogo del panel («Amplía tu empresa») construido con el mismo
 * código que usa el plano de control, sin Stripe, sin base de datos y sin cobrar nada. Cualquier otra ruta responde 404.
 *
 *   pnpm exec tsx scripts/zadarma/demo-cp-mock.ts            # escucha en 127.0.0.1:4290
 *   CP_COMMERCE_URL=http://127.0.0.1:4290 CP_COMMERCE_TOKEN=<cualquiera> pnpm exec tsx server/_core/index.ts
 *
 * `DEMO_PURCHASES=1` abre «Contratar» en el catálogo (para ver el recorrido de compra existente); por defecto, cerrado.
 */
import http from "node:http";
import { WebAdminService } from "../../server/web/service";
import { MemoryWebStore } from "../../server/web/store";
import { BUILTIN_MODULES } from "../../server/_core/modules/builtin";
import { seedElephantSource } from "../../server/catalog/seed";
import { quoteCatalogFromSite } from "../../server/catalog/snapshot";
import { panelCatalog } from "../../server/commerce/panelCatalog";

const PORT = Number(process.env.DEMO_CP_PORT ?? 4290);

async function main() {
  const store = new MemoryWebStore();
  const web = new WebAdminService({ store, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => Date.now() });
  await seedElephantSource(web, store);
  const site = await web.site("published");
  const catalog = panelCatalog(quoteCatalogFromSite(site).products, { version: "demo", purchasesEnabled: process.env.DEMO_PURCHASES === "1", site, activation: null });
  const server = http.createServer((req, res) => {
    const ok = req.method === "GET" && /^\/cp\/v1\/commerce\/.+\/catalog$/.test(req.url ?? "");
    res.writeHead(ok ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(ok ? { catalog } : { error: "not_found", message: "Plano de control simulado: solo el catálogo." }));
  });
  server.listen(PORT, "127.0.0.1", () => console.log(`plano de control simulado en http://127.0.0.1:${PORT} (solo catálogo, sin cobros)`));
}
void main();
