/* Genera docs/zadarma/comparativa-visual-28-12/index.html a partir de las imágenes de la carpeta img/. Uso: node scripts/admin2-lab/indice-comparativa.cjs */
const fs = require("fs"), path = require("path");
const OUT = process.env.COMPARATIVA_DIR || path.join(process.cwd(), "docs", "zadarma", "comparativa-visual-28-12");
const imgs = fs.readdirSync(path.join(OUT, "img"));
const PANT = [
  ["Elephant Voice (laboratorio, datos ficticios)", [
    ["voice-inicio", "Acceso a Elephant Voice, centralita y marcador telefónico", "Pestaña Inicio: marcador, estado del teléfono, recientes y «Hoy en tu teléfono»."],
    ["voice-historial", "Historial de llamadas y columna «Atendió»", "Cada fila indica quién atendió: persona y extensión, IA (con o sin conversación vinculada), perdida, cancelada, rechazada, desvío fallido, fallo técnico o sin identificar."],
    ["voice-historial-final", "Historial: resto de estados", "Final de la lista: perdida, cancelada, rechazada, desvío fallido, fallo técnico, sin identificar y saliente."],
    ["voice-detalle-ia", "Detalle: atendida por la IA", "Evidencia de la atención, resumen de la conversación de IA vinculada y devolución pendiente."],
    ["voice-detalle-ia-inferido", "Detalle: IA con vínculo inferido", "La conversación de IA se asocia por evidencia única coincidente (sin identificador común) y se indica como inferida, no confirmada."],
    ["voice-detalle-ia-transferido", "Detalle: IA que transfirió a una persona", "Aviso: Elea transfirió la llamada (según el proveedor de voz); no consta que alguien respondiera, se comprueba en la centralita."],
    ["voice-detalle-desvio", "Detalle: desvío fallido a la IA", "Llegó a la extensión 103 y no se completó: se explica el motivo y queda por devolver."],
    ["voice-detalle-perdida", "Detalle: llamada perdida", "Nadie atendió; seguimiento y devolución."],
    ["voice-detalle-sin-identificar", "Detalle: sin identificar", "Evidencia insuficiente: no se inventa quién atendió."],
    ["voice-pendientes", "Seguimiento y devolución", "Llamadas por devolver, con la razón del seguimiento (devolver llamada / IA)."],
    ["voice-equipo", "Equipo y extensiones", "100 y 101 personas, 103 Elea (IA) sin activar."],
    ["voice-reception-tab", "Reception AI dentro de la centralita", "Pestaña de Reception AI en Elephant Voice."],
    ["voice-config", "Configuración y estados pendientes", "Pasos de configuración de la centralita."],
    ["voice-vacio", "Estado vacío", "Sin actividad todavía: esperando el primer evento."],
  ]],
  ["Reception AI (laboratorio, datos ficticios)", [
    ["voice-puesta-en-marcha", "Puesta en marcha de la voz: «Conexión telefónica»", "Nivel de preparación SIP (zadarmaVapiReadiness) en la tarjeta de recepción de llamadas telefónicas: configuración del proveedor pendiente; nunca se fuerza. Escritorio, claro (laboratorio)."],
    ["reception-pendiente", "Asistente guiado: configuración pendiente", "Sin asistente elegido; telefonía opcional y aviso de que no atiende hasta la activación."],
    ["reception-asistente", "Asistente guiado con asistente y avisos", "Asistente elegido y webhook configurado; faltan la prueba y el destino telefónico opcional."],
  ]],
];
const V = [["escritorio", "Escritorio"], ["tablet", "Tablet 820 px"], ["movil", "Móvil 390 px"]];
const C = [["light-es", "Claro · ES"], ["dark-es", "Oscuro · ES"], ["light-de", "Claro · DE"], ["dark-de", "Oscuro · DE"]];
const live = imgs.filter((f) => f.startsWith("live-")).sort();
const LIVE_T = { "live-voice-sin-activar.jpg": "Elephant Voice en LIVE: permiso concedido, módulo «pendiente de configurar» (sin conector Zadarma activo)" };
const LIVE_R = (f) => ({ "live-knowledge-1-resumen": "Knowledge · Resumen (sin información cargada)", "live-knowledge-2-asistentes": "Knowledge · Asistentes: uso por asistente, apagado por defecto", "live-reception-1-asistente": "Fase 1 · El asistente", "live-reception-2-lo-que-sabe": "Fase 2 · Lo que sabe (opcional, integra Knowledge)", "live-reception-3-por-donde-atiende": "Fase 3 · Por dónde atiende (chat web / llamadas con Vapi)", "live-reception-4-activacion": "Fase 4 · Activación (la hace el equipo de Elephant)", "live-reception-5-primera-prueba": "Fase 5 · Primera prueba" }[f.replace(/\.jpg$/, "")] || f);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
let html = `<!doctype html><html lang="es"><meta charset="utf-8"><title>Comparativa visual · Elephant Voice y Reception AI · 28/12</title>
<style>body{font:15px system-ui;margin:0;background:#101218;color:#e8eaf0}header{padding:24px 32px;background:#171a22;position:sticky;top:0;z-index:5;border-bottom:1px solid #2a2f3a}
h1{margin:0 0 6px;font-size:22px}h2{margin:40px 32px 8px;font-size:19px;border-bottom:1px solid #2a2f3a;padding-bottom:6px}h3{margin:28px 32px 4px;font-size:16px}p{margin:2px 32px 10px;color:#aab}
nav{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:8px}nav a{color:#8fb4ff;text-decoration:none;font-size:13px}.fila{display:flex;gap:12px;margin:6px 32px;flex-wrap:wrap}
figure{margin:0;flex:1 1 220px;min-width:200px;max-width:340px}figure img{width:100%;border:1px solid #2a2f3a;border-radius:6px;background:#000}figcaption{font-size:12px;color:#99a;margin-top:3px}
.nota{margin:12px 32px;padding:10px 14px;background:#2a2412;border:1px solid #5b4a1a;border-radius:6px;color:#e9d9a8}.live figure{max-width:480px}.movil figure{max-width:170px;min-width:130px;flex:0 1 170px}</style>
<header><h1>Comparativa visual · Elephant Voice y Reception AI</h1><div>28/12/2026 · laboratorio local con datos ficticios y revisión en LIVE (big-elephant.live). Sin llamadas, sin Zadarma ni Vapi reales, sin consumo.</div><nav><a href="#live">LIVE</a>`;
for (const [g, pp] of PANT) for (const [id, t] of pp) html += `<a href="#${id}">${esc(t)}</a>`;
html += `</nav></header>
<div class="nota"><b>Límites.</b> En LIVE, Voice está concedida pero «pendiente de configurar»: pasarla a activa exige un conector Zadarma operativo y no hay autorización para credenciales reales. Por eso el historial, la columna «Atendió» y el detalle de llamada se muestran en el laboratorio con datos ficticios (mismo código que production). Reception AI sí se revisa en LIVE. Capturas del laboratorio: escritorio 1440 px, tablet 820 px y móvil 390 px, claro y oscuro, español y alemán. Teclado: scripts/admin2-lab/comprobar-teclado.cjs (Tab sin trampas, flechas en pestañas, 0 controles sin foco visible ni sin nombre).</div>
<div class="nota"><b>Hallazgos de la revisión.</b><ol><li>Columna «Número» del historial: el teléfono se partía en cuatro líneas en las capturas de escritorio; corregido en #1998 y repetida la captura (escritorio, tablet y móvil).</li><li>Alemán: las capturas anteriores de Reception AI en alemán eran en realidad en español (el laboratorio no aplicaba el idioma a ese escenario) y, ya en alemán, seguían en español los días, el idioma y el tono. Corregido en #1998 (días, idiomas, tonos y tipos traducidos) y repetidas todas las capturas en alemán. Siguen en español, por ser contenido y no interfaz: el nombre por defecto «Recepción» y el saludo de ejemplo; y el aviso «Una conversación de WhatsApp espera a una persona» (otra ventana).</li><li>Una llamada sin identificar muestra el resultado «Atendida» con «Atendió: Sin identificar»: es coherente (el proveedor la dio por atendida) pero conviene validarlo con una llamada real.</li><li>En LIVE, la integración con Knowledge es visible: pestaña «Asistentes» con Reception AI, WhatsApp AI y Elea «Conectado en el código» y todos los interruptores apagados por defecto (no se pulsó ninguno).</li></ol></div>
<h2 id="live">LIVE · big-elephant.live.bigelephant.es (solo lectura)</h2><div class="live">`;
for (const f of live) html += `<h3>${esc(LIVE_T[f] || LIVE_R(f))}</h3><div class="fila"><figure><a href="img/${f}"><img src="img/${f}" loading="lazy"></a></figure></div>`;
html += `</div>`;
for (const [g, pp] of PANT) {
  html += `<h2>${esc(g)}</h2>`;
  for (const [id, t, d] of pp) {
    html += `<h3 id="${id}">${esc(t)}</h3><p>${esc(d)}</p>`;
    for (const [v, vl] of V) {
      html += `<div class="fila ${v === "movil" ? "movil" : ""}">`;
      for (const [c, cl] of C) { const f = `${id}__${v}-${c}.jpg`; html += imgs.includes(f) ? `<figure><a href="img/${f}"><img src="img/${f}" loading="lazy"></a><figcaption>${vl} · ${cl}</figcaption></figure>` : `<figure><figcaption>${vl} · ${cl}: sin captura</figcaption></figure>`; }
      html += `</div>`;
    }
  }
}
html += `</html>`;
fs.writeFileSync(path.join(OUT, "index.html"), html); console.log("index.html", html.length);
