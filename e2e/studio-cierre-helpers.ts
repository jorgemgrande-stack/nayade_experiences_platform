/**
 * Utilidades comunes de las pruebas «studio-cierre-*» (laboratorio con administrador efímero).
 * Las credenciales solo se leen del entorno; nunca se escriben ni se imprimen.
 */
import { expect, type Frame, type Page } from "@playwright/test";

export const BASE = process.env.BASE_URL ?? "";
export const EMAIL = process.env.ADMIN_EMAIL ?? "";
export const PASS = process.env.ADMIN_PASSWORD ?? "";
export const HAS_ENV = !!BASE && !!EMAIL && !!PASS;

export async function login(page: Page) {
  await page.goto("/login");
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(/\/admin/, { timeout: 30_000 });
}

export interface TrpcResult { status: number; error?: string; data?: any; raw?: string }

/** Llama a un procedimiento tRPC con la sesión del navegador. GET para consultas, POST para mutaciones. */
export async function trpc(page: Page, proc: string, input: unknown, method: "POST" | "GET" = "POST"): Promise<TrpcResult> {
  return page.evaluate(async ({ proc, input, method }) => {
    const url = method === "GET" ? `/api/trpc/${proc}?input=${encodeURIComponent(JSON.stringify({ json: input }))}` : `/api/trpc/${proc}`;
    const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify({ json: input }) });
    const text = await r.text();
    let j: any = null;
    try { j = JSON.parse(text); } catch { /* respuesta que no es JSON */ }
    return { status: r.status, error: j?.error?.json?.message as string | undefined, data: j?.result?.data?.json, raw: j ? undefined : text.slice(0, 300) };
  }, { proc, input, method });
}

export const rnd = () => Math.random().toString(36).slice(2, 8);

export async function createPage(page: Page, title: string, blocks: unknown[], prefix = "qa-e2e-"): Promise<{ slug: string; save: TrpcResult }> {
  const slug = prefix + rnd();
  const c = await trpc(page, "cms.createSitePage", { title, slug, template: "blank", addToMenu: false });
  expect(c.status, c.error ?? c.raw).toBe(200);
  const save = await trpc(page, "cms.savePageDraft", { slug, blocks });
  return { slug, save };
}

export async function editorBlocks(page: Page, slug: string): Promise<any[]> {
  const r = await trpc(page, "cms.pageEditor", { slug }, "GET");
  expect(r.status, r.error ?? r.raw).toBe(200);
  return r.data?.blocks ?? [];
}

/** Retira y borra una página de laboratorio sin fallar si ya no existe. */
export async function dispose(page: Page, slug: string) {
  await trpc(page, "cms.setPagePublished", { slug, isPublished: false }).catch(() => undefined);
  await trpc(page, "cms.deleteSitePage", { slug }).catch(() => undefined);
}

export async function dismissGuide(page: Page) {
  const skip = page.getByRole("button", { name: /Omitir la guía/ });
  if (await skip.isVisible().catch(() => false)) await skip.click().catch(() => undefined);
}

export async function openStructure(page: Page, slug: string) {
  await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Estructura" }).click({ timeout: 60_000 });
  await expect(page.locator("ol[aria-label='Bloques de la página'] > li").first()).toBeVisible({ timeout: 60_000 });
}

export const canvasFrame = (page: Page): Frame | undefined => page.frames().find((f) => f !== page.mainFrame());

/** Espera a que el lienzo (iframe) tenga al menos `min` bloques y lo devuelve. */
export async function canvasReady(page: Page, min = 1, timeout = 60_000): Promise<Frame> {
  let fr: Frame | undefined;
  await expect.poll(async () => {
    fr = canvasFrame(page);
    if (!fr) return 0;
    return fr.locator("[data-studio-block]").count().catch(() => 0);
  }, { timeout }).toBeGreaterThanOrEqual(min);
  return fr!;
}

/** Marca de página 1×1 válida (PNG) para subidas. */
export const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
