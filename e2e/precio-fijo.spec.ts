import { expect, test } from "@playwright/test";

test("al pasar a precio fijo, se confirman los avisos del precio editado", async ({ page }) => {
  const product = {
    id: 8, slug: "viaje-del-alma", title: "Viaje del Alma", categoryId: 1, locationId: 1,
    offerMode: "priced_request", basePrice: "1200.00", isActive: true, isPublished: true,
  };
  const saves: Record<string, unknown>[] = [];
  const fixtures: Record<string, unknown> = {
    "auth.me": { id: 1, name: "Ana", role: "admin" },
    "subscription.overview": { mode: "single", licensing: "legacy", capabilities: [], visible: [], readOnly: [], limits: [] },
    "config.getPublicSettings": {},
    "config.listFeatureFlags": [],
    "modules.active": { modules: [], navigation: [] },
    "notifications.feed": { totalAlerts: 0, sections: [] },
    "products.getAll": [product],
    "products.getCategories": [{ id: 1, name: "Viajes" }],
    "products.getLocations": [{ id: 1, name: "Zahora" }],
    "products.getVariants": [],
    "products.saleReadiness.check": {
      offerMode: "priced_request", verdict: "technically_ready",
      checks: [], warnings: [], blockers: [], commercialPending: [],
    },
  };
  const warning = "Se puede comprar sin elegir variante (al precio base 1290.00 €).";
  await page.route("**/api/trpc/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const names = decodeURIComponent(url.pathname.split("/api/trpc/")[1]).split(",");
    const payload = request.method() === "POST" ? request.postDataJSON() : undefined;
    const body = names.map((name, index) => {
      if (name !== "products.update") return { result: { data: { json: fixtures[name] ?? null } } };
      const input = (payload[index] ?? payload).json;
      saves.push(input);
      if (input.confirmReadiness) return { result: { data: { json: {} } } };
      return { error: { json: { message: warning, code: -32012, data: { code: "PRECONDITION_FAILED", httpStatus: 412, path: name } } } };
    });
    await route.fulfill({ json: url.searchParams.has("batch") ? body : body[0] });
  });

  await page.goto("/admin/productos/experiencias");
  await page.getByRole("button", { name: /Acciones.*Viaje del Alma/i }).click();
  await page.getByRole("menuitem", { name: "Editar", exact: true }).click();
  const editor = page.getByRole("dialog");
  await editor.getByRole("tab", { name: "Precio e impuestos" }).click();
  await editor.locator("#offerMode").click();
  await page.getByRole("option", { name: "Precio fijo", exact: true }).click();
  await editor.locator("#basePrice").fill("1290.00");
  const save = editor.getByRole("button", { name: "Guardar cambios" });
  await save.click();

  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation.getByText(warning)).toBeVisible();
  await confirmation.getByRole("button", { name: "Cancelar" }).click();
  await expect(editor.locator("#basePrice")).toHaveValue("1290.00");
  expect(saves).toHaveLength(1);

  await save.click();
  await confirmation.getByRole("button", { name: "Confirmar y guardar a precio fijo" }).click();
  await expect(editor).toBeHidden();
  expect(saves).toHaveLength(3);
  expect(saves[1]).toMatchObject({ id: 8, offerMode: "fixed", basePrice: "1290.00" });
  expect(saves[2]).toEqual({ ...saves[1], confirmReadiness: true });
});
