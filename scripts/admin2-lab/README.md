# Laboratorio local de Admin 2.0

Permite ver y navegar el nuevo administrador en tu ordenador **sin sesión real, sin base de datos y sin backend**.
Todo lo que se ve son **datos ficticios** de una empresa inventada («Casa Ejemplo», fecha fija 26/12/2026).
Es de **solo lectura**: guardar, crear o borrar no hace nada (el simulador responde «correcto» pero no persiste).
No hay llamadas externas, no se envía ningún mensaje y ningún control de teléfono llama de verdad.

## Cómo lanzarlo

Requisitos: Node 22 y las dependencias del repositorio instaladas (`node_modules`).

- **Windows (doble clic):** `scripts\admin2-lab\abrir-laboratorio.cmd` (admite `completa`, `web` o `minima` como argumento).
- **Línea de comandos:**
  `node scripts/admin2-lab/serve.mjs --escenario=completa [--puerto=5390] [--abrir]`

Elige un puerto libre (desde 5390) y escribe en pantalla la URL. La **primera carga tarda 1-2 minutos** (Vite prepara las
dependencias); las siguientes son rápidas. Para parar: Ctrl+C.

## URLs

| URL | Qué abre |
|---|---|
| `/admin?be=1` | Inicio del administrador con Admin 2.0 activado (el lanzador abre esta) |
| `/admin/crm/clientes?be=1` | Listado de clientes |
| `/admin/crm/clientes/3?be=1` | Ficha de un cliente (ids 1 a 48 en `completa`) |
| `/admin?be=0` | El panel antiguo, para comparar |
| `/__lab` | Portada del laboratorio: cambiar de escenario |
| `/__lab/desconocidos` | Procedimientos que la pantalla pidió y no tienen fixture (se respondieron vacíos) |

`?be=1` activa Admin 2.0 solo en `localhost`/`127.0.0.1` y se recuerda en el navegador.
El tema claro/oscuro y el idioma ES/DE se cambian con los controles de la propia aplicación.

## Escenarios

- **completa** — «Casa Ejemplo» con todas las capacidades y mucha actividad: cobros con serie diaria y periodo anterior (7/30/90 días),
  nuevos clientes, solicitudes, embudo, presupuestos por vencer, cobros pendientes, tareas, agenda, actividad reciente y 48 clientes
  con historial (presupuestos, reservas, facturas, correos, notas).
- **web** — solo web y comunicaciones (Studio/CMS, SEO, Voice, WhatsApp AI, Reception AI, teléfono); sin CRM comercial ni facturación:
  para ver el Inicio adaptado.
- **minima** — pocas capacidades, 3 clientes y todo a cero: para ver los estados vacíos.

Cambiar de escenario: arrancar con otro `--escenario=...`, o sin reiniciar entrando en `/__lab` y pulsando el escenario deseado
(después se recarga la página).

Escenarios de Admin 3.0 (una empresa ficticia por producto): **academia**, **solostudio**, **solovoz**, **solorecepcion**,
**solowhatsapp**, **connect**, **ecosistema** y **restringido** (empleado). Idioma del panel: `/__lab/idioma?v=de|es`.

## Cómo se sustituyen o amplían los datos

- `fixtures/escenarios.mjs`: un fixture por procedimiento tRPC (`"coreHome.summary": valor | (entrada) => valor`).
- `fixtures/negocio.mjs`: generadores deterministas (clientes, series de cobros, historial).
- `fixtures/ref-*.mjs`: **cualquier fichero con ese nombre** se carga encima (orden alfabético) y pisa lo anterior:
  `export default (escenario) => ({ "procedimiento.nombre": valor })`. Así se pueden enchufar los fixtures de las ramas
  `feat/admin2-ref-home` y `feat/admin2-ref-clientes` sin tocar los demás.
- Un procedimiento sin fixture nunca rompe: devuelve `[]` si su nombre parece un listado y `{}` en otro caso (las mutaciones
  devuelven `{ success: true }`). Se apuntan en `/__lab/desconocidos` para completarlos.

## Limitaciones

- Datos ficticios y estáticos; nada se guarda. Las pantallas que requieren servidor real (editor Studio, descargas, PDF,
  pasarelas, correo, telefonía, subida de ficheros) pueden mostrarse vacías o sin respuesta.
- La hora «de hoy» de los fixtures es el 26/12/2026, pero la aplicación usa el reloj de tu ordenador para textos relativos
  («hace 2 h») y calendarios.
- No contiene ninguna sesión, cookie, secreto ni dato real de ningún cliente.
- No añade código a la aplicación ni cambia su configuración de Vite: es una carpeta independiente (`scripts/admin2-lab/`).

## Escenario A: datos reales de Big Elephant (NO incluido)

Ver el administrador con los datos autorizados de Big Elephant exige una **sesión autenticada del propietario** contra
el backend real. Eso **no forma parte de este laboratorio** (no lleva sesión, credenciales ni conexión a producción).
Si Dirección lo autoriza, se haría en modo de solo lectura con la sesión del propietario, fuera de este paquete.
