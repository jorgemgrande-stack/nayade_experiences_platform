/* Comparativa visual de Elephant Voice y Reception AI en el laboratorio (datos ficticios, sin Zadarma ni Vapi).
 * Uso: PUERTO_ES=5390 PUERTO_DE=5392 node scripts/admin2-lab/capturas-voice-reception.cjs   (con el laboratorio en marcha)
 * Salida: docs/zadarma/comparativa-visual-28-12/ (imágenes + index.html navegable). */
const fs = require("fs"), path = require("path");
const { chromium } = require("@playwright/test");
// COMPARATIVA_DIR: carpeta PRIVADA fuera del repositorio (las capturas pueden incluir datos de LIVE; el repo es público).
const OUT = process.env.COMPARATIVA_DIR || path.join(process.cwd(), "docs", "zadarma", "comparativa-visual-28-12");
const IMG = path.join(OUT, "img"); fs.mkdirSync(IMG, { recursive: true });
const BASES = { es: `http://127.0.0.1:${process.env.PUERTO_ES || 5390}`, de: `http://127.0.0.1:${process.env.PUERTO_DE || 5392}` }; // el idioma lo da el fixture uiLocale.get: un laboratorio con LAB_VOZ_LOCALE=de
const CENTRALITA = "/admin/atencion-comercial/centralita%3Fbe%3D1";
const RECEPCION = "/admin/atencion-comercial/recepcionista%3Fbe%3D1";
const VARIANTES = [];
for (const [w, h, disp] of [[1440, 900, "escritorio"], [820, 1180, "tablet"], [390, 844, "movil"]].filter(([, , d]) => !process.env.DISPOSITIVOS || process.env.DISPOSITIVOS.split(",").includes(d)))
  for (const tema of ["light", "dark"].filter((x) => !process.env.TEMAS || process.env.TEMAS.split(",").includes(x)))
    for (const idioma of ["es", "de"]) VARIANTES.push({ w, h, disp, tema, idioma });

/** Pantallas: id, grupo, título, escenario, ruta y acción previa. */
const PANTALLAS = [
  { id: "voice-inicio", grupo: "Elephant Voice", titulo: "Inicio y marcador telefónico", esc: "telefonia", ir: CENTRALITA, tab: 0 },
  { id: "voice-historial", grupo: "Elephant Voice", titulo: "Historial de llamadas con la columna «Atendió»", esc: "telefonia", ir: CENTRALITA, tab: 1 },
  { id: "voice-historial-final", grupo: "Elephant Voice", titulo: "Historial: perdidas, canceladas, rechazadas, desvío fallido, fallo técnico, sin identificar y saliente", esc: "telefonia", ir: CENTRALITA, tab: 1, scroll: true },
  { id: "voice-detalle-ia", grupo: "Elephant Voice", titulo: "Detalle de una llamada atendida por la IA (conversación vinculada, resumen y devolución)", esc: "telefonia", ir: CENTRALITA, tab: 1, fila: 1 },
  { id: "voice-detalle-ia-transferido", grupo: "Elephant Voice", titulo: "Detalle de una llamada de IA que Elea transfirió a una persona (aviso; no consta que alguien respondiera)", esc: "telefonia", ir: CENTRALITA, tab: 1, fila: 10 },
  { id: "voice-detalle-desvio", grupo: "Elephant Voice", titulo: "Detalle de un desvío fallido a la IA", esc: "telefonia", ir: CENTRALITA, tab: 1, fila: 6 },
  { id: "voice-detalle-perdida", grupo: "Elephant Voice", titulo: "Detalle de una llamada perdida", esc: "telefonia", ir: CENTRALITA, tab: 1, fila: 3 },
  { id: "voice-detalle-ia-inferido", grupo: "Elephant Voice", titulo: "Detalle de una llamada de IA con vínculo INFERIDO (evidencia única coincidente, sin identificador común)", esc: "telefonia", ir: CENTRALITA, tab: 1, fila: 9 },
  { id: "voice-detalle-sin-identificar", grupo: "Elephant Voice", titulo: "Detalle de una llamada sin identificar (evidencia insuficiente)", esc: "telefonia", ir: CENTRALITA, tab: 1, fila: 8 },
  { id: "voice-pendientes", grupo: "Elephant Voice", titulo: "Seguimiento y devolución de llamadas", esc: "telefonia", ir: CENTRALITA, tab: 2 },
  { id: "voice-equipo", grupo: "Elephant Voice", titulo: "Equipo: extensiones 100, 101 y 103 (Elea)", esc: "telefonia", ir: CENTRALITA, tab: 3 },
  { id: "voice-reception-tab", grupo: "Elephant Voice", titulo: "Pestaña Reception AI dentro de la centralita", esc: "telefonia", ir: CENTRALITA, tab: 4 },
  { id: "voice-config", grupo: "Elephant Voice", titulo: "Configuración y estados pendientes", esc: "telefonia", ir: CENTRALITA, tab: 5 },
  { id: "voice-vacio", grupo: "Elephant Voice", titulo: "Estado vacío: sin actividad todavía", esc: "telefoniavacia", ir: CENTRALITA, tab: 1 },
  { id: "voice-puesta-en-marcha", grupo: "Reception AI", titulo: "Puesta en marcha de la voz: «Conexión telefónica» con el nivel de preparación SIP (configuración del proveedor pendiente; nunca forzado)", esc: "web", ir: "/admin/atencion-comercial/agente-ia/puesta-en-marcha" },
  { id: "reception-pendiente", grupo: "Reception AI", titulo: "Asistente guiado: configuración pendiente (sin asistente elegido)", esc: "completa", ir: RECEPCION },
  { id: "reception-asistente", grupo: "Reception AI", titulo: "Asistente guiado con asistente y avisos recibidos; telefonía opcional", esc: "web", ir: RECEPCION },
];

(async () => {
  const b = await chromium.launch();
  const hechas = [];
  for (const v of VARIANTES) {
    await fetch(`${BASES[v.idioma]}/__lab/idioma?v=${v.idioma}`).catch(() => undefined); // idioma del panel del servidor de este idioma
  for (const s of PANTALLAS.filter((x) => !process.env.IDS || process.env.IDS.split(",").includes(x.id))) {
      const ctx = await b.newContext({ viewport: { width: v.w, height: v.h }, colorScheme: v.tema });
      await ctx.addInitScript(([l, t]) => { localStorage.setItem("be.admin2", "1"); localStorage.setItem("nayade-admin-theme", t); for (let i = 0; i < 12; i++) localStorage.setItem("panel.uiLocale." + i, l); }, [v.idioma, v.tema]);
      const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
      const nombre = `${s.id}__${v.disp}-${v.tema}-${v.idioma}.jpg`;
      if (fs.existsSync(path.join(IMG, nombre))) { hechas.push({ s, v, nombre, errs: 0 }); await ctx.close(); continue; }
      try {
        await p.goto(`${BASES[v.idioma]}/__lab/escenario?nombre=${s.esc}&ir=${s.ir}`, { waitUntil: "networkidle", timeout: 240000 });
        await p.waitForTimeout(1500);
        if (s.tab != null) {
          await p.waitForSelector('[role="tablist"]', { timeout: 30000 });
          await p.locator('[role="tab"]').nth(s.tab).click(); await p.waitForTimeout(900);
          if (s.fila != null) {
            const fila = p.locator("tbody tr").nth(s.fila);
            await fila.locator("button, a").last().click(); await p.waitForTimeout(900);
          }
          if (s.scroll) { await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await p.mouse.wheel(0, 4000); await p.waitForTimeout(500); }
        }
        await p.screenshot({ path: path.join(IMG, nombre), type: "jpeg", quality: 72, fullPage: !s.scroll });
        hechas.push({ s, v, nombre, errs: errs.length });
      } catch (e) { hechas.push({ s, v, nombre: null, error: String(e).slice(0, 160) }); }
      await ctx.close();
    }
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, "resultado.json"), JSON.stringify(hechas.map((h) => ({ id: h.s.id, ...h.v, nombre: h.nombre, error: h.error || null, erroresPagina: h.errs || 0 })), null, 1));
  console.log(`${hechas.filter((h) => h.nombre).length}/${hechas.length} capturas`);
  hechas.filter((h) => !h.nombre).forEach((h) => console.log("FALLO", h.s.id, h.v.disp, h.v.tema, h.v.idioma, h.error));
})();
