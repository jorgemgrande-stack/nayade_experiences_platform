# ES-049: operación de la conexión ChatGPT ↔ Elephant Studio (MCP)

Documento operativo único para el operador. Separa **A. implementación técnica** (lo que existe en el código y está probado con pruebas automáticas) de **B. verificación efectiva desde ChatGPT**, que figura como **NO REALIZADA** hasta que ocurra. Nada de B se da por bueno por haber pasado A.

Principio P0 (`docs/elephant-source/PRINCIPIO_EQUIVALENCIA_HUMANO_IA.md`): todo lo que hace el asistente lo puede ver, limitar y revocar una persona desde la interfaz con los mismos permisos. La conexión está **APAGADA por defecto**.

## A. Implementación técnica

### A1. URL definitiva de conexión
El servidor MCP de cada empresa es `https://<host de la empresa>/api/studio/agent/mcp`. El *issuer* de OAuth es el **origen del Host** con el que se llama (en production siempre `https`); el token queda ligado a ese host y a esa empresa, y el servidor rechaza un token cuyo `resource` no sea el MCP del host por el que llega.

| Entorno | URL del servidor MCP | Cuándo usarla |
|---|---|---|
| production | `https://big-elephant.app.bigelephant.es/api/studio/agent/mcp` | Solo cuando Dirección decida encender la conexión en producción |
| LIVE | `https://big-elephant.live.bigelephant.es/api/studio/agent/mcp` | **La de las pruebas.** Es la que debe usarse primero |

Otras direcciones derivadas del mismo host (las muestra la pantalla, con botón de copiar): metadatos del recurso `…/.well-known/oauth-protected-resource/api/studio/agent/mcp`, metadatos del servidor `…/.well-known/oauth-authorization-server`. No mezclar hosts: un token de LIVE no vale en production.

### A2. Dónde se gestiona (pantalla «Conexiones de IA» / «KI-Verbindungen»)
- Ruta: **`/admin/studio-conexiones-ia`**. Se llega desde Elephant Studio → botón «Más opciones» (los tres puntos de la barra superior) → «Conexiones de IA». No hay entrada en el menú lateral (el menú es una ruta protegida y no se ha tocado).
- Protección: la misma que el editor de Studio (sesión; rol admin del panel o capacidades de Studio; licencia `cms-editor`, exigida además por el servidor en cada procedimiento `mcpConnections.*`).
- Contenido: (1) interruptor de la empresa y ajuste de herramientas de administración (ambos apagados por defecto, con confirmación al encender; aviso si el servidor tiene el corte global `MCP_OAUTH_DISABLED`), (2) datos para configurar el conector en ChatGPT con botón copiar, (3) «Mis conexiones» (cada persona ve y revoca las suyas sin ser administradora), (4) conexiones de la empresa con «Revocar» y «Revocar todas» (confirmación), (5) registro de operaciones con filtros (herramienta, resultado, fechas) y paginación; resumen sin contenido ni secretos; retención 13 meses.
- Procedimientos tRPC equivalentes (P0): `mcpConnections.settings`, `setEnabled`, `setAdminTools`, `connections`, `revoke`, `revokeAll`, `auditList` (nivel administración de Studio) y `myConnections`, `revokeMine` (cualquier persona con acceso a Studio; solo las suyas). El rol de soporte delegado no puede usar ninguno.

### A3. Requisitos de cuenta y permisos
- Encender o apagar la empresa: persona con **`studio.admin`** (rol admin del panel en empresas normales).
- Quien conecta el asistente: usuario activo con acceso a Studio y licencia **`cms-editor`** vigente en la empresa. Un usuario de soporte delegado no puede autorizar conexiones.
- Scopes que pide el consentimiento: `studio:read` y `studio:edit` marcados por defecto; `studio:publish` desmarcado (solo si la persona puede publicar hoy); `studio:admin` desmarcado y solo si la persona es admin **y** la empresa activó «herramientas de administración».
- Regla invariante: permiso efectivo = scopes del token ∩ permisos ACTUALES de la persona ∩ licencia ∩ interruptores. El token nunca amplía permisos; cambiar el rol o quitar la licencia surte efecto en la siguiente llamada.
- Cambiar o restablecer la contraseña de una persona revoca sus conexiones (administración y canje de invitación: hecho; ver A6, «restablecer por correo»).

### A4. Herramientas que deben aparecer (lista real de `server/studioAgentTools.ts`)
| Scope necesario | Herramientas |
|---|---|
| read (`studio:read` o `studio:edit`) — 14 | `consultar_capacidades`, `listar_paginas`, `listar_tipos_bloque`, `leer_pagina`, `leer_bloque`, `leer_publicada`, `listar_versiones`, `listar_medios`, `previsualizar`, `validar_pagina`, `listar_globales`, `leer_global`, `capturar_pagina`, `comparar_con_referencia` |
| edit (`studio:edit`) — 17 | `subir_medio`, `crear_bloque`, `modificar_bloque`, `mover_bloque`, `duplicar_bloque`, `eliminar_bloque`, `aplicar_lote`, `configurar_interacciones`, `configurar_animacion`, `crear_pagina`, `configurar_pagina`, `duplicar_pagina`, `crear_global`, `guardar_global`, `guardar_borrador`, `deshacer`, `rehacer` |
| publish (`studio:publish`) — 6 | `publicar`, `publicar_global`, `retirar_global`, `establecer_menu`, `establecer_portada`, `restaurar_version` |
| admin (`studio:admin` + ajuste de empresa) — 2 | `leer_cabecera_pie`, `guardar_cabecera_pie` |

Excepciones que alteran la web VIVA aunque la herramienta sea de edición (exigen además publicar): `configurar_pagina` sobre una página **ya publicada o la portada**, y `crear_pagina` con `enMenuCabecera: true`. Con un token solo-edición devuelven `PERMISO_DENEGADO`. Con scopes read+edit **no** deben aparecer las 6 de publicar ni las 2 de administración en `tools/list`. `consultar_capacidades` devuelve el nivel efectivo, las herramientas usables y los límites (120 lecturas y 30 escrituras por minuto y persona), sin datos sensibles.

### A5. Revocación (de más fina a más gruesa)
1. Una conexión: pantalla → «Revocar» (o `mcpConnections.revoke({ id })` / `revokeMine({ id })`). Efecto en la siguiente llamada (401 `invalid_token`).
2. Todas: «Revocar todas» (`revokeAll`).
3. Apagar la empresa: interruptor (`setEnabled(false)`). Corta al instante; no borra las conexiones (al volver a encender siguen).
4. Corte global del servidor: variable `MCP_OAUTH_DISABLED=1` (requiere reinicio). Apaga metadatos, OAuth y bearer en todas las empresas; la pantalla lo avisa.
5. Datos: `db/migrations/0120_mcp_oauth_agent.down.sql` (borra las tablas nuevas).
La vía de cookie del endpoint MCP (sesión de una persona) no depende de nada de esto y sigue funcionando; con las tablas de 0120 ausentes todo degrada a «apagado» sin excepciones (hay prueba).

### A6. Seguridad aplicada en la revisión (resumen)
Consentimiento con `Referrer-Policy: same-origin` (no se acepta `Origin: null`); autenticación de las rutas de agentes por el mismo camino que `/api/trpc` (`LOCAL_AUTH`) y sin sesiones de soporte; el login vuelve a `/oauth/authorize` con navegación completa y lista blanca estricta; con el plano de control caído y sin caché no se concede ninguna capacidad; las herramientas que cambian la web viva exigen publicar; purga de clientes OAuth sin uso (7 días, sin conexión viva) antes de rechazar un registro por cupo, y purga de códigos/tokens caducados; reutilizar un código ya canjeado revoca lo emitido con él; el refresh rota con `UPDATE` condicional atómico.
**Cobertura de contraseña**: la revocación está enganchada en `setUserPassword` y `redeemInviteToken` (`server/db.ts`). El flujo «restablecer contraseña por correo» vive en `server/passwordReset.ts`, **ruta protegida que esta rama no toca**: hay que añadir allí, tras el `update` de `passwordHash`, `void import("./mcpAgentRevoke").then((m) => m.revokeMcpConnectionsOfUser(resetToken.userId)).catch(() => undefined);` (decisión del Coordinador).

## B. Verificación efectiva desde ChatGPT — **NO REALIZADA**

Ningún paso de esta sección se ha ejecutado. Todo lo marcado SUPUESTO depende del cliente de ChatGPT y no está verificado.

### B0. Requisitos previos (los hace el Coordinador)
Migración 0120 aplicada en la base de la empresa de pruebas (con copia y ensayo; **hoy sin aplicar**); código de F1–F4 desplegado en LIVE; empresa de pruebas con licencia `cms-editor`; persona con rol admin; una segunda persona o conexión con permiso de publicar para B4; `MCP_OAUTH_DISABLED` sin definir; después, desde `/admin/studio-conexiones-ia`, encender el interruptor de la empresa.

### B1. Configuración desde ChatGPT
1. ChatGPT → Ajustes → Conectores (o «Apps») → **modo desarrollador** (SUPUESTO: el nombre y la ruta del menú cambian según plan y versión; en cuentas Team/Enterprise puede exigir que un administrador del espacio lo permita).
2. Crear conector personalizado (MCP): nombre libre; **URL** = la de LIVE de A1 (copiar desde la pantalla); autenticación **OAuth**. Si pide URLs manuales, usar las de metadatos de la pantalla. Registro dinámico de cliente (sin secreto de cliente); no se ha implementado CIMD (SUPUESTO: ChatGPT acepta DCR).
3. Redirect URI: solo se admiten `https://chatgpt.com/connector_platform_oauth_redirect` y `https://chatgpt.com/connector/oauth/{callback_id}`. Si ChatGPT usa otra, el registro falla con `invalid_client_metadata`: anotarla y reportarla, no ampliar en caliente.
4. Esperado (SUPUESTO en el orden exacto): ChatGPT llama al MCP sin credenciales → 401 con `WWW-Authenticate` → descarga metadatos → registra cliente → abre `/oauth/authorize`. Sin sesión de Studio en el navegador, redirige al login y, tras entrar, **vuelve** a la autorización. Pantalla de consentimiento en HTML de servidor (ES/DE según el navegador): muestra el asistente (no verificado), la persona, la dirección de retorno y casillas: leer (fija), editar (marcada), publicar (desmarcada), administrar (solo si procede). Pulsar «Permitir» → vuelta a ChatGPT con conexión activa.
5. Comprobar en la pantalla «Conexiones de IA» que aparece la conexión (cliente, persona, permisos, fechas).

### B2. Prueba real de lectura — NO REALIZADA
Pedir a ChatGPT: «consulta tus capacidades» (`consultar_capacidades`), «lista las páginas» (`listar_paginas`), «lee la página `<temporal>`» (`leer_pagina`). Esperado: con read+edit, 31 herramientas (14 + 17), sin publicar ni administración. SUPUESTO: ChatGPT puede cachear `tools/list`; si cambias permisos, reconecta.

### B3. Prueba de edición sobre página independiente — NO REALIZADA
Crear antes, a mano en Studio, una página **temporal sin menú** (por ejemplo `prueba-es049`; nunca la portada ni los borradores de la réplica). Pedir a ChatGPT que cambie un texto con `modificar_bloque` (necesita la `rev` de `leer_pagina`), `previsualizar`, y comprobar en Studio que es un **borrador** editable por una persona. Negativa: pedir `configurar_pagina` sobre una página publicada con la conexión solo-edición → `PERMISO_DENEGADO`.

### B4. Guardado y recuperación de versiones — NO REALIZADA
Con una conexión que tenga publicar: publicar la página temporal; modificarla y publicar de nuevo; `listar_versiones` → `restaurar_version` (deja el contenido anterior como borrador, la web no cambia hasta publicar). Verificar el autor «(agente IA)» en el historial.

### B5. Publicación controlada — NO REALIZADA
Solo con scope `studio:publish`, sobre la página temporal: `publicar`; comprobar la URL pública; **despublicar después desde Studio** (no hay herramienta de despublicar; es una acción humana). No usar `establecer_menu` ni `establecer_portada`.

### B6. Negativas y revocación — NO REALIZADA
Publicar con read+edit (esperado denegado); bajar el rol de la persona y repetir (denegado al instante); revocar desde la pantalla y repetir una llamada (401 inmediato); apagar la empresa (401 sin `WWW-Authenticate`); `MCP_OAUTH_DISABLED=1` (todo 404/401); caducidad del access a 1 h con refresh transparente (SUPUESTO: ChatGPT refresca solo); revisar en el registro una fila por llamada, sin contenido.

## C. Limitaciones reales y dependencias externas
- **Migración 0120 sin aplicar** hasta que el Coordinador lo haga (aditiva, 5 tablas nuevas; sin ella todo queda apagado). Hay reversión.
- **Despliegue de F1–F4** pendiente; mientras tanto nada de esto existe en LIVE ni en production.
- **Revisión de seguridad independiente** pendiente: las pruebas son automáticas, con clientes simulados; no hay prueba de penetración.
- **Supuestos de ChatGPT sin verificar**: aceptación de la ruta `/api/studio/agent/mcp` (no termina en `/mcp`), respuestas JSON simples a POST sin sesión MCP ni GET/SSE (hoy GET y DELETE devuelven 405), versión de protocolo MCP negociada, uso de `resource` y de `iss`, tamaños y tiempos máximos (`capturar_pagina`, `subir_medio`), caché de `tools/list`, disponibilidad del modo desarrollador por plan.
- **Limitador por instancia**: los límites (120 lecturas/30 escrituras por minuto y persona, límites por token y por empresa, 120 peticiones por minuto y por IP) viven en memoria de cada instancia; con varias instancias el tope real se multiplica. `deshacer`/`rehacer` también viven en memoria y se pierden al reiniciar.
- **Restablecer contraseña por correo** no revoca conexiones hasta que se añada la línea indicada en A6 (fichero protegido).
- Prueba visual de la pantalla en navegador **no realizada** (solo pruebas de código y de contrato).
- Riesgo residual de inyección de instrucciones en contenido leído: el asistente actúa con los permisos de la persona; publicar y administrar exigen consentimiento explícito; toda escritura de edición es borrador reversible.
