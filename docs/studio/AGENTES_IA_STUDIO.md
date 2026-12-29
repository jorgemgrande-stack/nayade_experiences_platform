# Elephant Studio para agentes de IA (ES-049)

Este manual explica cómo un agente de IA autorizado (por ejemplo ChatGPT u otro cliente compatible con MCP) puede leer y editar las páginas de una empresa en Elephant Studio. No hace falta ser desarrollador para seguirlo.

## Principio: lo que hace la IA, lo puede hacer y corregir una persona

El agente usa el mismo contenido, las mismas validaciones y el mismo renderizador que el editor visual. Todo lo que escribe queda como un **borrador normal**: un diseñador lo abre en Studio, lo edita con el inspector y lo publica como cualquier otro. No hay APIs privadas ni excepciones por cliente.

## Cómo se conecta

- **Dirección (MCP, JSON-RPC sobre HTTP):** `POST https://<web-de-la-empresa>/api/studio/agent/mcp` con `Content-Type: application/json`. Admite `initialize`, `ping`, `tools/list` y `tools/call`. Un mensaje por petición (sin lotes). Solo POST.
- **Autenticación:** la sesión de una persona autorizada de esa empresa (la misma con la que entra al panel). El agente actúa **con los permisos de esa persona**: no existen claves ni credenciales especiales de agente. Sin sesión la respuesta es 401.
- **Autenticación para clientes externos:** el encargo pide «mecanismos autorizados de integración»; el mecanismo es la sesión de una persona autorizada. No se ha implementado OAuth con proveedor externo (exigiría decisiones y secretos de Dirección). Un cliente MCP debe poder enviar la cookie de sesión (cliente local o extensión del navegador de esa persona).
- **Para pruebas internas:** los mismos servicios existen en tRPC: `studioAgent.tools` (catálogo), `studioAgent.read` y `studioAgent.write` (cada uno con `{ name, args }`).
- **WebMCP (`navigator.modelContext.registerTool`):** con el editor de Studio abierto y la sesión iniciada, si el navegador ofrece `navigator.modelContext` se registran las herramientas disponibles del catálogo; cada una llama a `studioAgent.read/write` (mismos permisos, licencia, límites y auditoría). Si el navegador no la ofrece no ocurre nada. Código: `client/src/components/admin/studio/webMcp.ts`. Esta API es experimental: su comportamiento real en navegadores no está verificado en este entorno.

## Permisos

| Nivel | Herramientas | Quién |
|---|---|---|
| Administración de Studio | `leer_cabecera_pie`, `guardar_cabecera_pie` | `studio.admin` (en la interfaz, `integrations.themeSave` es de administración del panel) |
| Lectura | listar, leer, validar, previsualizar… | quien puede usar Studio |
| Edición | crear, modificar, mover, duplicar, eliminar, lote, interacciones, animación, borrador, deshacer/rehacer | permiso de edición de contenidos |
| Publicación | `publicar`, `restaurar_version` | permiso de publicar |

Además se aplica la licencia del editor de contenidos (CMS Editor) con las mismas reglas que el panel: sin licencia no se lista ni se lee nada (`SIN_LICENCIA`); en solo lectura se puede leer pero no editar ni publicar (`SOLO_LECTURA`); un módulo desactivado se deniega igual. Esto vale por `/api/trpc` y por el endpoint MCP, que ejecuta los mismos guardianes. Un usuario de solo lectura no puede ejecutar herramientas de escritura. La empresa siempre es la de la sesión: ninguna herramienta acepta un parámetro de empresa (si se envía, se rechaza).

## Flujo recomendado

1. `listar_paginas` y `leer_pagina` (anota la `rev`).
2. `leer_bloque` de lo que vayas a tocar (propiedades completas y efectivas).
3. Modifica con `modificar_bloque`, `crear_bloque`, `aplicar_lote`… pasando siempre la `rev` que leíste. Cada respuesta devuelve la `rev` nueva: úsala en la siguiente llamada.
4. `validar_pagina` (errores que impiden publicar, avisos, problemas de interacciones).
5. `previsualizar` por dispositivo (`desktop`, `tablet`, `mobile`).
6. `publicar` (solo con permiso). Queda una versión recuperable.

## Herramientas

Lectura: `listar_paginas`, `listar_tipos_bloque`, `leer_pagina` (`detalle`: `esquema` o `completo`), `leer_bloque`, `leer_publicada`, `listar_versiones`, `listar_medios`, `previsualizar`, `validar_pagina`.
Edición: `crear_bloque`, `modificar_bloque`, `mover_bloque`, `duplicar_bloque`, `eliminar_bloque`, `aplicar_lote`, `configurar_interacciones`, `configurar_animacion`, `guardar_borrador`, `deshacer`, `rehacer`.
Publicación: `publicar`, `restaurar_version` (deja la versión como borrador; la web no cambia hasta publicar).
Páginas y sitio (cierre ES-049): `crear_pagina`, `configurar_pagina`, `duplicar_pagina` (edición, siempre en borrador); `listar_globales`, `leer_global`, `crear_global`, `guardar_global` (borrador de componentes reutilizables y sus variantes); `leer_cabecera_pie`; y, con permiso de publicar, `publicar_global`, `retirar_global` (piden confirmar el número de páginas en vivo afectadas), `guardar_cabecera_pie`, `establecer_menu`, `establecer_portada`.
Medios y capturas: `subir_medio` (edición; base64 de hasta ~200 KB con la MISMA validación que la subida de la interfaz: tipo real, tamaño máximo de la empresa, SVG seguro, cuota y aislamiento por empresa), `capturar_pagina` (JPEG de la página PUBLICADA en 1440/768/390 px, con el Chromium que ya lleva el producto) y `comparar_con_referencia` (captura frente a una imagen de referencia con el comparador de ES-048: porcentaje de coincidencia y regiones). Las capturas solo visitan la propia web verificada de la empresa, sin cookies, en GET y a direcciones públicas, una a la vez. Detalle y limitaciones en `docs/studio/PETICION_CAPTURAS_ES048_049.md`.

El catálogo completo, con el esquema de cada parámetro, se obtiene con `tools/list`.

### Propiedades de un componente

`datos` (contenido) y `estilo` se fusionan campo a campo. `propiedades` sustituye entera cada propiedad indicada: `responsive`, `space`, `label`, `layers`, `divider`, `group`, `effects`, `parts` y las del registro de Studio `interact`, `typo`, `look`, `pos`, `box`, `vec`, `anim`. `quitar` elimina propiedades. Los valores se sanean con las reglas del editor (textos HTML, enlaces, SVG, colores): si algo se ajusta o se descarta, la respuesta lo indica en `avisos`.

### Paridad con Studio (ES-035..048)

Todas las propiedades se escriben con las mismas herramientas y el mismo saneado (`normalizeBlocks`) que usa la interfaz; hay una prueba que compara lo guardado por el agente con lo que guarda el editor.

| Función de Studio | Cómo la usa el agente |
|---|---|
| Posicionamiento (ES-035), dimensiones (036), vectorial (040), estilos (041), tipografía (043), animación (042), componentes y variantes (039), interacciones (038), bloqueo de capa (037) | `modificar_bloque` / `aplicar_lote` con `propiedades: { pos, box, vec, look, typo, anim, comp, interact, locked }` (`configurar_interacciones` y `configurar_animacion` como atajos) |
| Capas, nombre de capa, grupos, visibilidad por dispositivo, responsive | `propiedades: { layers, label, group, responsive }` y la operación `visibilidad` |
| Botones de precisión (045), carruseles (046), comparador | campos del propio bloque en `datos` (`bx`, `pro`, `viewDesktop`, `cols`…) |
| Cabecera, pie y navegación (044) | `leer_cabecera_pie` / `guardar_cabecera_pie` (mismas reglas que Studio) |
| Componentes reutilizables y variantes | `listar_globales`, `crear_global`, `guardar_global`, `publicar_global` |
| Páginas nuevas, ajustes, menú, portada | `crear_pagina`, `configurar_pagina`, `duplicar_pagina`, `establecer_menu`, `establecer_portada` |

Quedan fuera (nivel «administración» de Studio, sin herramienta para agentes): borrar páginas, SEO crítico (robots, datos estructurados), idiomas, dominios y ajustes de marca o analítica.

### Ejemplos

Leer una página:

```json
{ "jsonrpc": "2.0", "id": 1, "method": "tools/call",
  "params": { "name": "leer_pagina", "arguments": { "slug": "inicio" } } }
```

Cambiar varias propiedades a la vez:

```json
{ "name": "modificar_bloque", "arguments": { "slug": "inicio", "rev": "inicio:12.3", "id": "b1abc",
  "cambios": { "datos": { "title": "Nuevo titular" }, "estilo": { "background": "soft" }, "propiedades": { "typo": { "size": 28 } } } } }
```

Varias operaciones atómicas:

```json
{ "name": "aplicar_lote", "arguments": { "slug": "inicio", "rev": "inicio:12.3", "operaciones": [
  { "op": "crear", "tipo": "section", "datos": { "layout": "1-1" }, "lugar": { "posicion": 0 } },
  { "op": "visibilidad", "ids": ["b1abc"], "dispositivo": "mobile", "oculto": true } ] } }
```

Crear dentro de una columna: `"lugar": { "padre": "<id de la sección>", "columna": 1 }`.

## Respuestas y errores

Cada llamada devuelve `{ "ok": true, "resultado": … }` o `{ "ok": false, "error": { "codigo", "mensaje" } }` (en MCP, dentro del texto del resultado con `isError`).

| Código | Qué significa y qué hacer |
|---|---|
| `CONFLICTO` | La página cambió desde que la leíste. No se guardó nada. Vuelve a `leer_pagina` y repite sobre la `rev` nueva (viene en `detalle.revActual`). |
| `VALIDACION` | El contenido o la operación no es válido (mensaje del editor). Corrige y reintenta; en un lote no se aplicó nada. |
| `PERMISO_DENEGADO` | La persona no tiene ese nivel (editar o publicar). |
| `NO_ENCONTRADO` | La página, el bloque o la versión no existe en esta empresa. |
| `ENTRADA_NO_VALIDA` | Parámetros mal formados o desconocidos. |
| `LIMITE` | Demasiadas llamadas (120 lecturas y 30 escrituras por minuto y persona) o respuesta/petición demasiado grande. |
| `SIN_LICENCIA` / `SOLO_LECTURA` | La empresa no tiene el CMS Editor o está en solo lectura. Lo resuelve la administración de la cuenta, no el agente. |
| `NO_DISPONIBLE` | La herramienta aún no existe (ver arriba). |

## Recuperación

- `deshacer` / `rehacer`: sobre los últimos 20 cambios hechos con estas herramientas en esa página. Solo funcionan si nadie más ha tocado la página; el historial vive en la memoria del servidor y se pierde al reiniciarlo.
- Durable: `listar_versiones` + `restaurar_version` (versiones publicadas) y los puntos de restauración que Studio crea al guardar y publicar.
- El borrador de una persona nunca se pisa en silencio: toda escritura exige la `rev` vigente.

## Seguridad y auditoría

- El endpoint MCP lleva además un tope de 120 peticiones por minuto y dirección IP (429).
- Autenticación, permisos, empresa y límites se deciden en el servidor, nunca por parámetros del agente.
- Cada llamada (también las rechazadas) deja un registro estructurado `StudioAgent` con empresa, persona, herramienta, página y revisiones antes/después, sin el contenido de la página. Lo publicado figura con autor «<nombre> (agente IA)» en el historial de versiones.
- Las lecturas no devuelven credenciales ni secretos: solo contenido de páginas y datos de la biblioteca de medios.
- El tamaño de cada llamada está acotado (300 000 caracteres) y también el de cada respuesta (400 000).

## Límites conocidos

- Las dimensiones y posiciones se devuelven como están configuradas (`box`, `pos`, valores efectivos por dispositivo); la geometría medida en pantalla necesita las capturas de ES-048.
- La detección de errores de representación se limita a las validaciones del editor; no hay renderizado en servidor.
- Las capturas necesitan el Chromium del contenedor del producto y solo cubren páginas publicadas; el borrador se ve con `previsualizar`.
- No hay panel de gestión de acceso de agentes en Studio: el acceso es el de las sesiones y permisos de las personas.
