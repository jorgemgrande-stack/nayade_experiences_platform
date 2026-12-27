# Laboratorio local de Elephant Studio

Permite abrir y **usar** Studio en tu ordenador sin base de datos, sin red, sin sesión real y sin secretos. Todo son **datos ficticios**
(empresas, precios y textos inventados; imágenes SVG generadas por el propio laboratorio). A diferencia del laboratorio de Admin 2.0,
**lo que guardas se conserva**: páginas, borradores, publicación, catálogo propio, colecciones y fichas, bloques globales y formularios
quedan en memoria y en `scripts/studio-lab/.lab-data/<escenario>.json` (carpeta ignorada por git). Nada toca datos reales.

## Cómo lanzarlo

Requisitos: Node 22 y `pnpm install` hecho.

- Windows (doble clic): `scripts\studio-lab\abrir-laboratorio-studio.cmd [software|servicios|corporativa|vacia|aislamiento]`
- Línea de comandos: `node scripts/studio-lab/serve.mjs --escenario=software [--puerto=5410] [--abrir] [--reiniciar]`

Puerto desde 5410 (el primero libre). La **primera carga tarda 1-2 minutos** (Vite prepara el cliente; caché propia en
`node_modules/.vite-studio-lab`). Parar: Ctrl+C.

## URLs

Cada empresa tiene su host `*.localhost` (Chrome y Edge lo resuelven solos; `curl` necesita la cabecera `Host`).

| URL | Qué abre |
|---|---|
| `http://127.0.0.1:<puerto>/__lab` | Portada: escenarios, empresas, enlaces y reinicio |
| `http://<empresa>.localhost:<puerto>/admin/studio` | Editor de Studio (escritorio, tableta y móvil con los botones de la barra) |
| `http://<empresa>.localhost:<puerto>/` | Web pública de esa empresa (`/de/...` para alemán) |
| `/admin/cms/colecciones`, `/admin/studio-globales` | Colecciones y bloques globales |
| `/__lab/reiniciar` | Borra lo guardado y vuelve a los datos de partida del escenario |
| `/__lab/escenario?nombre=...` | Cambia de escenario |
| `/__lab/estado`, `/__lab/leads` | Estado de la empresa del host y solicitudes recibidas por los formularios |
| `/__lab/desconocidos` | Procedimientos pedidos que no tienen handler (se respondieron vacíos) |

«Publicar» en el editor publica **en el laboratorio**: la web pública del mismo host muestra el cambio. Claro/oscuro e idioma ES/DE se
cambian con los controles de la propia aplicación.

## Escenarios

- `software` — Nimbus Labs: planes Starter/Team/Business/Enterprise con tarifas mensual y anual en el catálogo propio, precios enlazados
  (`priceRefSource: own`), configurador y formulario de solicitud de presupuesto, bloque global «Banner de novedades».
- `servicios` — Atelier Norte: colección «Servicios» con fichas dinámicas (`/servicio/<ficha>`) y precio desde el catálogo, cotizador.
- `corporativa` — Taller Aurora: inicio, nosotros, contacto con formulario y aviso legal de ejemplo.
- `vacia` — Lienzo Vacío: sin páginas, sin catálogo, sin colecciones (estados vacíos).
- `aislamiento` — dos empresas (A: `a.localhost`, B: `b.localhost`) con contenido y catálogo distintos; lo publicado en una no aparece en la otra.

## Cómo funciona

`serve.mjs` arranca Vite con su propia configuración (no toca la del proyecto) y un middleware con tRPC simulado (`mock/trpc.mjs`,
derivado del de Admin 2.0). La empresa sale del `Host`. Los servicios de **catálogo propio, colecciones y bloques globales** son los reales
del repositorio (cargados con Vite SSR) sobre almacenes en memoria; las páginas, versiones, menú y formularios los simula `mock/estado.mjs`
y `mock/handlers.mjs`. Un procedimiento sin handler nunca devuelve `null` (objeto vacío, lista vacía o `{success:true}`) y queda anotado
en `/__lab/desconocidos`.

## Límites conocidos

- Traducciones: la web pública sirve ES y DE desde los datos de partida, pero la edición de traducciones (estudio de traducción, pie) no está simulada.
- Sin subida de archivos real (las imágenes son SVG generados), sin correo, sin Stripe, sin antirrobots, sin CRM: los formularios solo guardan la solicitud en memoria (`/__lab/leads`).
- Sin SSR de SEO (JSON-LD, canonical, robots reales): solo se sirven `sitemap.xml` y `robots.txt` simples. Para eso están las pruebas del servidor.
- El rendimiento y el aislamiento reales (una base de datos por empresa) no se prueban aquí; el laboratorio solo separa por host.
