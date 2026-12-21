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
  "/ruta-extra": `<body><main><h1>Ruta extra de lote</h1><p>Pantalla con contenido suficiente para medir como funcional en el laboratorio de autoprueba.</p><button>Ok</button><a href="#x">a</a></main></body>`,
};
export default async function plan() {
  const server = http.createServer((q, s) => { const p = pages[q.url.split("?")[0]]; s.writeHead(p ? 200 : 404, { "content-type": "text/html; charset=utf-8" }); s.end(p ?? "no"); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  process.on("exit", () => server.close());
  return {
    title: "Autoprueba del validador",
    journeys: [],
    targets: [{ name: "T", origin, routes: [{ group: "core", path: "/ok-fixed" }, { group: "core", path: "/mal-contraste" }, { group: "rutas", path: "/ruta-extra" }, { group: "core", path: "/panel-con-password" }, { group: "core", path: "/pantalla-login" }] }],
  };
}
