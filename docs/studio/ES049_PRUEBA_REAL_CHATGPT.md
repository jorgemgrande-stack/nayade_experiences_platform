# ES-049: procedimiento de prueba REAL con ChatGPT

Estado: NADA de esto está verificado. El código de F1–F3 solo tiene pruebas automáticas (vitest) con clientes simulados. La conexión real desde ChatGPT no se ha probado. No se marca ninguna capacidad como verificada hasta ejecutar este guion con ChatGPT real. Requiere la presencia de Jorge (o de quien tenga la ventana de ChatGPT y una cuenta con el modo desarrollador / conectores personalizados).

## 0. Requisitos previos (los hace el Coordinador, no esta rama)
1. Migración `db/migrations/0120_mcp_oauth_agent.sql` aplicada en la base de datos de la empresa de pruebas, con copia verificada y ensayo (`scripts/db/migrate.ts`, ver `docs/runbooks/MIGRACIONES_ELEPHANT_SOURCE.md`). Reversión: `0120_mcp_oauth_agent.down.sql` (borra las 5 tablas nuevas; no toca nada más).
2. Código de las ramas F1+F2+F3 desplegado en un entorno con HTTPS público y host propio de la empresa de pruebas (LIVE o el que decida Dirección). Un token y el issuer van ligados al host: probar siempre por el host de la empresa, nunca por IP ni por otro dominio.
3. Empresa de pruebas con licencia `cms-editor` activa y una persona de prueba con rol de edición (y, para el paso 9, otra con permiso de publicar). Una página de pruebas independiente (NO la portada).
4. El interruptor global `MCP_OAUTH_DISABLED` NO debe estar definido (o debe valer 0/false) en ese entorno. Encender no requiere ninguna variable nueva.
5. Encender el interruptor de la empresa desde la pantalla «Conexiones de IA» (`/admin/studio-conexiones-ia`, Studio → «Más opciones»), con una persona `studio.admin`. Sin esto TODO responde 404/401.
6. (Opcional) `mcpConnections.setAdminTools({ enabled: true })` solo si se quiere probar herramientas de administración. Por defecto, no.

## 1. Datos para el conector en ChatGPT
- URL del servidor MCP: `https://<host de la empresa>/api/studio/agent/mcp` (la ruta NO termina en `/mcp`; es una URL válida pero no está verificado que ChatGPT la acepte tal cual).
- Autenticación: OAuth. Si ChatGPT pide URLs manuales: metadata del recurso `https://<host>/.well-known/oauth-protected-resource/api/studio/agent/mcp`; metadata del servidor `https://<host>/.well-known/oauth-authorization-server`.
- Registro de cliente: dinámico (DCR). Sin secreto de cliente (cliente público + PKCE S256). No se ha implementado CIMD.
- Redirect URI: la que muestre ChatGPT. Solo se aceptan `https://chatgpt.com/connector_platform_oauth_redirect` y `https://chatgpt.com/connector/oauth/{callback_id}` (callback_id de 4–128 caracteres `A-Za-z0-9_-`). Si ChatGPT muestra otra, el registro falla con `invalid_client_metadata`: anotarla y reportarla (no ampliar la lista en caliente).
- Scopes: `studio:read studio:edit` por defecto. `studio:publish` y `studio:admin` aparecen como casillas DESMARCADAS en el consentimiento (admin solo si el ajuste de empresa lo permite y la persona es admin).

## 2. Qué esperar paso a paso
1. Añadir el conector. Esperado: ChatGPT hace `POST /api/studio/agent/mcp` sin credenciales → 401 con `WWW-Authenticate: Bearer resource_metadata="…"` → descarga las dos metadata → `POST /oauth/register` (201, sin `client_secret`).
2. ChatGPT abre `GET /oauth/authorize?...&code_challenge_method=S256&resource=<URL del MCP>`. Sin sesión de Studio en el navegador: redirige a `/login?returnTo=…`; tras entrar vuelve a la autorización.
3. Pantalla de consentimiento (HTML de servidor, ES o DE según idioma del navegador): lectura bloqueada marcada, edición marcada, publicar (si la persona puede) desmarcado. Pulsar «Permitir».
4. Vuelta a ChatGPT por la redirect URI con `code`, `state` e `iss`. ChatGPT canjea en `POST /oauth/token` (200, `Cache-Control: no-store`). Esperado: conector «conectado».
5. `tools/list`: con scopes read+edit NO deben aparecer `publicar`, `publicar_global`, `retirar_global`, `establecer_menu`, `establecer_portada`, `restaurar_version`, `leer_cabecera_pie`, `guardar_cabecera_pie`. Contar herramientas y comparar con el catálogo (`toolCatalog()`).
6. Orden de aceptación sobre la página de pruebas: `listar_paginas` → `leer_pagina` → `modificar_bloque` (con `rev`) → `previsualizar` → comprobar en Studio que el cambio es un BORRADOR editable por una persona → `subir_medio` pequeño → `capturar_pagina`.
7. Negativas: pedir `publicar` con scopes read+edit (esperado `PERMISO_DENEGADO`); reintentar con otra empresa (no hay forma de indicar empresa: el token solo vale en su host).
8. Revocación: revocar desde la pantalla «Conexiones de IA» (el id de conexión es estable: es el `family_id`, no cambia al rotar el token) y repetir una llamada: esperado 401 inmediato con `error="invalid_token"`. Volver a conectar desde ChatGPT.
9. Con una segunda conexión que marque «publicar»: `publicar` sobre la página de pruebas y `restaurar_version`; ver la versión publicada con el autor «(agente IA)».
10. Reducir el rol de la persona en el CRM/Studio y repetir una llamada: esperado denegado al instante (el token no amplía).
11. Apagar `mcpConnections.setEnabled({ enabled: false })` y repetir: esperado 401 sin `WWW-Authenticate`; metadata y `/oauth/*` en 404. Encender de nuevo y comprobar que la conexión sigue (no se borra al apagar).
12. Caducidad: el access dura 1 h; pasada la hora debe refrescarse sola (`refresh_token`, rotatorio). Si ChatGPT reutiliza un refresh antiguo la conexión entera se revoca (es el comportamiento diseñado ante robo).
13. Auditoría: `mcpConnections.auditList` debe mostrar UNA fila por llamada (persona, cliente, canal `bearer`, herramienta, resultado), sin contenido ni secretos.

## 3. Supuestos NO verificados que esta prueba debe aclarar
- Que ChatGPT acepte la ruta `/api/studio/agent/mcp` y respuestas JSON simples a POST sin sesión MCP (`Mcp-Session-Id`) ni GET/SSE. Hoy GET y DELETE devuelven 405 (permitido por la especificación). Si ChatGPT exige GET/SSE, es trabajo de F5.
- Versión de protocolo MCP que negocia ChatGPT (`initialize` hoy responde la fija del servidor).
- Que ChatGPT use `resource` en authorize y token (se exige en authorize; en token es opcional) y acepte `iss` en las redirecciones.
- Tamaño/tiempo máximos de respuesta tolerados (`capturar_pagina`, `subir_medio`).
- Caché de `tools/list` en ChatGPT tras cambiar scopes (puede requerir reconectar).
- Fallos intermitentes de callback («OAuth state not found») citados por la comunidad; no confirmados.

## 4. Si algo sale mal
- Apagado inmediato: `MCP_OAUTH_DISABLED=1` (requiere reinicio/variable) o `mcpConnections.setEnabled(false)` (inmediato). La vía de cookie del MCP no depende de ellos.
- Reversión de datos: `0120_mcp_oauth_agent.down.sql`. Reversión de código: revertir las PR de F3, F2 y F1 por ese orden.
- No pegar tokens, códigos ni `client_id` reales en tickets, chats ni logs al reportar.
