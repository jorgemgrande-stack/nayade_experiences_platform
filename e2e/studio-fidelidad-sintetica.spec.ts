/**
 * Fidelidad de bloques de Studio en una empresa de LABORATORIO (administrador efímero, datos ficticios).
 * Crea una página «qa-e2e-…» como borrador, comprueba su vista previa y la retira al final. No publica nada.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-fidelidad-sintetica.spec.ts
 *
 * Cubre lo que se usa para reproducir una web corporativa solo con bloques:
 *   · columnas con imagen (en lugar de un héroe) y su título como h1,
 *   · grupo de botones con tres variantes y enlaces con parámetros (query) intactos,
 *   · acordeón (apartados cerrados, el primero abierto),
 *   · comparador de 3 planes con filas de texto,
 *   · imagen sobre fondo degradado oscuro (logo en negativo),
 *   · anclas en bloques,
 *   · formulario oculto en todos los dispositivos frente a formulario visible con dos casillas de consentimiento.
 * Los textos, enlaces e imágenes son inventados. No se envía ningún formulario. Las credenciales solo se leen del entorno.
 */
import { test, expect } from "@playwright/test";
import { BASE, HAS_ENV, createPage, dismissGuide, dispose, editorBlocks, login } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1440, height: 900 } });
test.setTimeout(300_000);

const field = (label: string, role: string, kind = "text") => ({
  kind, label, required: "on", options: "", help: "", accept: "pdf,jpg", maxMb: "5", placeholder: "", role,
  width: "full", widthTablet: "auto", widthMobile: "auto", value: "", showIf: "", showValue: "",
});

const formData = (title: string) => ({
  title, intro: "Los campos con * son obligatorios.", fields: [field("Nombre", "name"), field("Correo", "email", "email")],
  submitLabel: "Enviar", successMessage: "Gracias.", redirectUrl: "",
  consent: "on", consentText: "Texto de consentimiento ficticio.",
  marketingConsent: "on", marketingConsentText: "Texto comercial ficticio (opcional).",
  errorMessage: "", notifyOwner: "off", captcha: "off",
});

const ALL = ["desktop", "tablet", "mobile"];
const BLOCKS = [
  { id: "col1", type: "columns", style: { hideOn: [] }, data: { title: "Producto de prueba", html: "<p>Texto de ejemplo para la columna.</p>", imageUrl: "/files/qa-ficticio/columna.png", imageAlt: "Imagen de prueba", imagePosition: "right", buttonLabel: "Pedir demostración", buttonUrl: "/demo" } },
  {
    id: "btn1", type: "button_group", style: { hideOn: [], anchor: "acciones" },
    data: {
      align: "left", items: [
        { label: "Principal →", url: "/contratar?plan=basico&items=uno", variant: "primary" },
        { label: "Secundario →", url: "/configurar?plan=basico&periodo=mensual", variant: "outline" },
        { label: "Enlace →", url: "/mas-info", variant: "link" },
      ],
    },
  },
  {
    id: "acc1", type: "accordion", style: { hideOn: [] },
    data: { title: "Modalidades", firstOpen: true, exclusive: "on", items: [
      { title: "Primera — 2 productos", text: "<p>Detalle uno</p><ul><li><a href=\"/uno\">Uno</a></li><li><a href=\"/dos\">Dos</a></li></ul>" },
      { title: "Segunda — 1 producto", text: "<p>Detalle dos</p>" },
      { title: "Tercera", text: "<p>Detalle tres</p>" },
    ] },
  },
  {
    id: "cmp1", type: "comparison", style: { hideOn: [], anchor: "limites" },
    data: {
      title: "Límites por plan", intro: "", plan1: "Uno", plan2: "Dos", plan3: "Tres", startOpen: "open",
      cols: [{ name: "Uno", summary: "" }, { name: "Dos", summary: "" }, { name: "Tres", summary: "" }],
      rows: [
        { kind: "text", feature: "Usuarios", a: "3", b: "15", c: "A medida" },
        { kind: "text", feature: "Sedes", a: "1", b: "5", c: "A medida" },
        { kind: "text", feature: "Soporte", a: "Estándar", b: "Prioritario", c: "Contractual" },
      ],
    },
  },
  { id: "img1", type: "image", style: { hideOn: [], background: "gradient", gradient: "night", padTop: "m", padBottom: "m" }, data: { url: "/files/qa-ficticio/logo.png", alt: "Logo ficticio", caption: "", link: "" } },
  { id: "form-oculto", type: "form", style: { hideOn: ALL, anchor: "formulario-oculto" }, data: formData("Formulario oculto") },
  { id: "form-visible", type: "form", style: { hideOn: [], anchor: "formulario-visible" }, data: formData("Formulario visible") },
];

test("los bloques se guardan y se ven en la vista previa del borrador sin publicar", async ({ page }) => {
  await login(page);
  const { slug, save } = await createPage(page, "QA fidelidad sintética", BLOCKS);
  try {
    expect(save.status, save.error ?? save.raw).toBe(200);
    // Lo guardado conserva los datos: enlaces con parámetros, variantes, orden y ocultación del formulario
    const saved = await editorBlocks(page, slug);
    const group = saved.find((b) => b.type === "button_group");
    expect(group.data.items.map((i: { url: string }) => i.url)).toEqual(["/contratar?plan=basico&items=uno", "/configurar?plan=basico&periodo=mensual", "/mas-info"]);
    expect(group.data.items.map((i: { variant: string }) => i.variant)).toEqual(["primary", "outline", "link"]);
    const forms = saved.filter((b) => b.type === "form");
    expect(forms.map((b) => (b.style?.hideOn ?? []).length)).toEqual([3, 0]);

    await page.goto("/admin/cms/paginas/vista-previa/" + slug, { waitUntil: "domcontentloaded" });
    await dismissGuide(page);
    await expect(page.locator("h1")).toHaveCount(1, { timeout: 60_000 });
    await expect(page.locator("h1")).toContainText("Producto de prueba");

    // Botones: tres enlaces con su destino completo
    const href = (name: string) => page.getByRole("link", { name }).first().getAttribute("href");
    expect(await href(/Principal/)).toContain("/contratar?plan=basico&items=uno");
    expect(await href(/Secundario/)).toContain("/configurar?plan=basico&periodo=mensual");
    expect(await href(/Enlace/)).toContain("/mas-info");

    // Acordeón: tres apartados y el primero abierto
    await expect(page.locator("summary")).toHaveCount(3);
    await expect(page.locator("details[open]")).toHaveCount(1);

    // Comparador: cabecera con los tres planes y tres filas de datos
    const table = page.locator("table").first();
    await expect(table).toBeVisible();
    await expect(table.locator("thead th")).toHaveCount(4);
    await expect(table).toContainText("Contractual");

    // Logo sobre fondo oscuro: el contenedor lleva un degradado
    const logo = page.locator("img[alt='Logo ficticio']").first();
    await expect(logo).toHaveCount(1, { timeout: 15_000 });
    const hasGradient = await logo.evaluate((el) => {
      for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
        if (getComputedStyle(n).backgroundImage.includes("gradient")) return true;
      }
      return false;
    }, undefined, { timeout: 15_000 });
    expect(hasGradient).toBe(true);

    // Anclas
    await expect(page.locator("#acciones")).toHaveCount(1);
    await expect(page.locator("#limites")).toHaveCount(1);

    // Formularios: el oculto no existe; el visible tiene sus dos casillas y no se envía
    const visible = page.locator("form", { hasText: "Formulario visible" });
    await expect(visible).toHaveCount(1, { timeout: 15_000 });
    await expect(visible.locator("input[type=checkbox]")).toHaveCount(2);
    await expect(page.locator("form", { hasText: "Formulario oculto" })).toBeHidden({ timeout: 15_000 });

    // Sin desborde horizontal a 1440 ni a 390
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("h1")).toHaveCount(1, { timeout: 60_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  } finally {
    await dispose(page, slug);
  }
});
