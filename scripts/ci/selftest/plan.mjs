// Plan de autoprueba del validador (sin pila de laboratorio): sirve páginas de prueba con defectos conocidos.
import http from "node:http";
const pages = {
  // Contraste correcto: texto blanco en un contenedor fixed inset-0 oscuro que cubre la página (el caso de /admin/tpv)
  "/ok-fixed": `<body style="background:#fff"><div style="position:fixed;inset:0;background:#0b1020"></div><div style="position:fixed;inset:0;color:#fff"><main><h1>Terminal de venta</h1><p>Texto legible sobre fondo oscuro fijo con contenido suficiente para considerarse pantalla real del laboratorio.</p><button>Cobrar</button><a href="#x" style="color:#fff">Enlace</a></main></div>`,
  // Defecto real: gris claro sobre blanco
  "/mal-contraste": `<body style="background:#fff"><main><h1 style="color:#444">Pantalla con contenido suficiente</h1><p style="color:#c8c8c8">Texto casi invisible sobre fondo blanco que debe contar como contraste insuficiente en la medición.</p><button>Aceptar</button><a href="#x">Enlace</a></main></body>`,
  // Campo de contraseña legítimo dentro del panel (con menú lateral): NO es login
  "/panel-con-password": `<body><div style="display:flex"><aside><nav><a href="#a">Inicio</a><a href="#b">Ajustes</a></nav></aside><main><h1>Credenciales de integración</h1><p>Token de acceso del proveedor de correo con contenido suficiente para medir.</p><input type="password" aria-label="Token"><button>Guardar</button></main></div></body>`,
  // Login real: sin armazón de panel
  "/pantalla-login": `<body><main><h1>Acceder</h1><input type="email" aria-label="Correo"><input type="password" aria-label="Contraseña"><button>Entrar</button><a href="#x">Olvidé mi contraseña</a></main></body>`,
  // Animación de entrada de 1,8 s (opacidad 0 -> 1): a los 500 ms el texto está a medias y NO es un defecto de contraste
  "/anim-entrada": `<style>@keyframes ent{from{opacity:0}to{opacity:1}}.e{animation:ent 1.8s ease-in-out both}</style><body style="background:#0b1020;color:#fff"><main class="e"><h1>Punto de venta</h1><p>Texto blanco sobre fondo oscuro que aparece con una animación de entrada y contenido suficiente.</p><button style="color:#fff;background:#7f1d1d">Crear caja</button><a href="#x" style="color:#fff">Volver</a></main></body>`,
  // Tailwind 4: fondos en oklch/color-mix (no rgb): el validador los ignoraba y medía contra blanco (/admin/tpv, 1,00)
  "/oklch-oscuro": `<body style="background:#fff"><div style="position:fixed;inset:0;background:color-mix(in oklab, oklch(0.14 0.03 265) 96%, transparent)"></div><div style="position:fixed;inset:0;color:#fff"><main><h1 style="color:#fff">Punto de venta</h1><p>Todavía no tienes ninguna caja. Texto claro sobre fondo oscuro en espacio de color moderno con contenido suficiente.</p><button style="color:#fff;background:#7f1d1d">Crear caja</button><a href="#x" style="color:#fff">Volver</a></main></div>`,
  // Formulario de configuración con valores y un texto de ayuda con "todavía no": NO es una lista vacía (antes salía sin-datos)
  "/formulario-config": `<body><main><h1>Ajustes del sitio</h1><p>Datos de la empresa. Si todavía no has indicado la dirección, se usa la fiscal; con contenido suficiente.</p><form><label>Campo 1 <input value="dato 1"></label><label>Campo 2 <input value="dato 2"></label><label>Campo 3 <input value="dato 3"></label><label>Campo 4 <input value="dato 4"></label><label>Campo 5 <input value="dato 5"></label><label>Campo 6 <input value="dato 6"></label><label>Campo 7 <input value="dato 7"></label><button>Guardar</button></form></main></body>`,
  // Lista realmente vacía: sin filas y con texto de estado vacío => sin-datos
  // Pantalla con datos sembrados [LAB] y otra zona con «no hay…» (recepción, sala, GEO): funcional
  "/con-marca-lab": `<body><main><h1>Recepción</h1><p>[LAB] Huésped de ejemplo en casa con contenido suficiente.</p><p>No hay salidas previstas hoy.</p><button>Salida</button><a href="#x">Reservas</a></main></body>`,
  "/con-evidencia": `<body><main><h1>SEO</h1><p>Posición media 7 de 1 palabra clave con datos.</p><p>Aún sin auditoría. No hay reseñas.</p><button>Ok</button><a href="#x">x</a></main></body>`,
  "/lista-vacia": `<body><main><h1>Clientes</h1><p>No hay clientes todavía en esta lista de laboratorio con texto suficiente.</p><input aria-label="Buscar"><button>Nuevo</button></main></body>`,
  "/ruta-extra": `<body><main><h1>Ruta extra de lote</h1><p>Pantalla con contenido suficiente para medir como funcional en el laboratorio de autoprueba.</p><button>Ok</button><a href="#x">a</a></main></body>`,
};
export default async function plan() {
  const server = http.createServer((q, s) => { if (q.url === "/viejo") { s.writeHead(302, { location: "/ruta-extra" }); return s.end(); } const p = pages[q.url.split("?")[0]]; s.writeHead(p ? 200 : 404, { "content-type": "text/html; charset=utf-8" }); s.end(p ?? "no"); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  process.on("exit", () => server.close());
  return {
    title: "Autoprueba del validador",
    journeys: [],
    targets: [{ name: "T", origin, routes: [{ group: "core", path: "/ok-fixed" }, { group: "core", path: "/mal-contraste" }, { group: "rutas", path: "/ruta-extra" }, { group: "core", path: "/panel-con-password" }, { group: "core", path: "/formulario-config" }, { group: "core", path: "/lista-vacia" }, { group: "core", path: "/con-marca-lab" }, { group: "core", path: "/con-evidencia", evidencia: "Posici[oó]n media\\s+7" }, { group: "core", path: "/pantalla-login" }, { group: "core", path: "/anim-entrada" }, { group: "core", path: "/oklch-oscuro" }, { group: "core", path: "/viejo" }, { group: "core", path: "/viejo", expect: /^\/ruta-extra/ }] }],
  };
}
