/**
 * Fase B · conversión y edición, en una empresa de LABORATORIO con administrador efímero (ESCRITO, NO EJECUTADO).
 * Crea una página «qa-e2e-…» con datos SINTÉTICOS (pestañas y acordeón con anclas, comparador con ancla de fila, caja de precio,
 * formulario con parámetro estable y botón con parámetros) y la retira al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-conversion.spec.ts
 *
 * Ningún dato real; las credenciales solo se leen del entorno. No envía ningún formulario (destino real): el recorrido de envío se
 * comprueba con «probar sin efectos» en el editor y con las pruebas unitarias del servidor.
 */
import { test, expect, type Page } from "@playwright/test";
import { BASE, HAS_ENV, createPage, dispose, editorBlocks, login, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1440, height: 900 } });
test.setTimeout(300_000);

const BLOCKS = [
  { id: "tb1", type: "tabs", style: { hideOn: [] }, data: { title: "Pestañas", deepLink: "on", items: [{ label: "Primera", text: "Uno", anchor: "primera" }, { label: "Segunda", text: "Dos", anchor: "segunda", badgeState: "coming_soon" }] } },
  { id: "ac1", type: "accordion", style: { hideOn: [] }, data: { title: "Apartados", firstOpen: "off", exclusive: "off", toggleAll: "on", showCount: "on", items: [{ title: "Modalidad", text: "Texto A", anchor: "modalidad" }, { title: "Precios", text: "Texto B", anchor: "precios-acordeon" }, { title: "Otro", text: "Texto C" }] } },
  { id: "cm1", type: "comparison", style: { hideOn: [] }, data: { title: "Comparador", intro: "", cols: [{ name: "Básico" }, { name: "Completo", highlighted: "on" }], startOpen: "closed", rows: [{ kind: "group", feature: "Hotel" }, { kind: "text", feature: "PMS", a: "no", b: "sí", c: "", anchor: "hotel-net-pms" }] } },
  { id: "pb1", type: "pricebox", style: { hideOn: [] }, data: { title: "Oferta de prueba", state: "available", price: "49 €", periodicity: "monthly", buttonLabel: "Lo quiero", buttonUrl: "/contacto", buttonParams: "origen=caja-{pagina}\nidioma={idioma}", tone: "highlight" } },
  { id: "pb2", type: "pricebox", style: { hideOn: [] }, data: { title: "Próxima oferta", state: "coming_soon", price: "99 €", periodicity: "yearly", buttonLabel: "No debería verse", buttonUrl: "/contacto", tone: "plain" } },
  { id: "fm1", type: "form", style: { hideOn: [] }, data: { title: "Solicitud", fields: [{ kind: "select", label: "¿Qué viaje te interesa?", param: "viaje", options: "Alfa\nBeta", required: "off", role: "none", width: "full", placeholder: "", value: "", showIf: "", showValue: "" }, { kind: "text", label: "Nombre", required: "on", role: "name", width: "full", placeholder: "", options: "", value: "", showIf: "", showValue: "" }, { kind: "email", label: "Correo", required: "on", role: "email", width: "full", placeholder: "", options: "", value: "", showIf: "", showValue: "" }], submitLabel: "Enviar", successMessage: "Gracias", redirectUrl: "", consent: "off", errorMessage: "", consentText: "", notifyOwner: "off", captcha: "off", showReference: "on", afterLinks: [{ label: "Ver más", url: "/contacto" }] } },
  { id: "bt1", type: "button", style: { hideOn: [] }, data: { label: "Botón con parámetros", url: "/contacto", variant: "primary", align: "center", params: "origen=boton-{pagina}" } },
  { id: "pa1", type: "page_accent", style: { hideOn: [] }, data: { color: "#0f766e" } },
];

/** Dirección pública de una página de laboratorio (el helper crea y publica la página con ese slug). */
const url = (slug: string, tail = "") => `/${slug}${tail}`;

test("Fase B: anclas, caja de precio, parámetros de botón, precarga estable y acento de página", async ({ page }: { page: Page }) => {
  await login(page);
  const { slug, save } = await createPage(page, "QA e2e conversión", BLOCKS);
  try {
    expect(save.status, save.error ?? save.raw).toBe(200);

    // Persistencia: los ajustes nuevos se guardan tal como se escribieron
    const saved = await editorBlocks(page, slug);
    expect(saved.find((b) => b.id === "tb1").data.items[1]).toMatchObject({ anchor: "segunda", badgeState: "coming_soon" });
    expect(saved.find((b) => b.id === "ac1").data).toMatchObject({ toggleAll: "on", showCount: "on" });
    expect(saved.find((b) => b.id === "cm1").data.rows[1].anchor).toBe("hotel-net-pms");
    expect(saved.find((b) => b.id === "fm1").data.fields[0].param).toBe("viaje");

    // Publicar y verlo en la web pública (contexto nuevo, sin sesión)
    expect((await trpc(page, "cms.publishPage", { slug })).status).toBe(200);
    const anon = await page.context().browser()!.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
    const pub = await anon.newPage();

    // Pestañas: #segunda abre la segunda pestaña y elegir la primera actualiza la dirección
    await pub.goto(url(slug, "#segunda"));
    await expect(pub.getByRole("tab", { name: /Segunda/ })).toHaveAttribute("aria-selected", "true");
    await pub.getByRole("tab", { name: /Primera/ }).click();
    expect(pub.url()).toContain("#primera");
    await expect(pub.getByTestId("insignia-estado").first()).toBeVisible();

    // Acordeón: enlace profundo, abrir/cerrar todo y contador
    await pub.goto(url(slug, "#precios-acordeon"));
    await expect(pub.locator("details#precios-acordeon")).toHaveAttribute("open", "");
    await pub.getByTestId("acordeon-abrir").click();
    await expect(pub.getByTestId("acordeon-contador")).toHaveText("3 de 3 abiertos");
    await pub.getByTestId("acordeon-cerrar").click();
    await expect(pub.getByTestId("acordeon-contador")).toHaveText("0 de 3 abiertos");

    // Comparador: la ancla de fila es la escrita y abre su grupo (empieza cerrado)
    await pub.goto(url(slug, "#hotel-net-pms"));
    await expect(pub.locator("#hotel-net-pms")).toBeVisible();

    // Caja de precio: el estado «próximamente» no ofrece botón; la disponible lleva los parámetros del botón
    await pub.goto(url(slug));
    const boxes = pub.getByTestId("caja-precio");
    await expect(boxes.nth(0)).toHaveAttribute("data-estado", "available");
    await expect(boxes.nth(1)).toHaveAttribute("data-estado", "coming_soon");
    await expect(boxes.nth(1).getByRole("link")).toHaveCount(0);
    await expect(boxes.nth(0).getByRole("link", { name: "Lo quiero" })).toHaveAttribute("href", /origen=caja-.+&idioma=/);
    await expect(pub.getByRole("link", { name: "Botón con parámetros" })).toHaveAttribute("href", /origen=boton-/);

    // Formulario: el parámetro estable rellena el desplegable aunque la pregunta se llame distinto
    await pub.goto(url(slug, "#solicitud?viaje=Beta"));
    await expect(pub.getByLabel(/¿Qué viaje te interesa\?/)).toHaveValue("Beta");

    // Acento de página: el módulo no se ve y la variable de color llega a la página
    const accent = await pub.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>("div")).map((d) => d.style.getPropertyValue("--primary")).find(Boolean));
    expect(accent).toBe("#0f766e");
      await anon.close();
  } finally {
    await dispose(page, slug);
  }
});
