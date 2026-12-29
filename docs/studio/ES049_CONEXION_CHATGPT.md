# ES-049 — Conexión autenticada ChatGPT ↔ Elephant Studio (MCP): documento de diseño

Estado: PROPUESTA para revisión de arquitectura y seguridad del Coordinador. Fase 0 (solo diseño). No hay código, migraciones ni secretos en esta entrega. Nada de lo descrito está verificado en ejecución; ver sección 5 para separar hecho documental de supuesto.

Principio P0 (`docs/elephant-source/PRINCIPIO_EQUIVALENCIA_HUMANO_IA.md`): todo lo que haga la IA debe poder hacerlo (y revocarlo) una persona desde la interfaz con los mismos permisos.

## 1. Estado actual (leído en el código, rama desde 0f5db07b)

| Aspecto | Hecho | Fuente |
|---|---|---|
| Endpoint | `POST /api/studio/agent/mcp`, JSON-RPC, un mensaje por petición, sin lotes, solo POST (otros métodos 405), sin SSE ni GET | `server/studioAgentRoute.ts` (`MCP_PATH`, `r.all`) |
| Autenticación | Solo la sesión de cookie vía `createContext`; sin usuario: 401 (503 si no se pudo comprobar) | `studioAgentRoute.ts` (bloque `ctx.user`) |
| Anti-CSRF | `sameSiteRequest` sobre Origin/Referer/Host. Un cliente externo con bearer no tendría ese Origin | `studioAgentRoute.ts` |
| Licencia | `moduleRouteGuard` + `capabilityRouteGuard` ejecutados sobre petición simulada (`licenseGate`); `studioAgent` → `cms-editor`. Se comprueba en `tools/list` y en cada `tools/call` | `studioAgentRoute.ts` |
| Permisos | `studioAgent.*` exige mínimo `edit`; cada herramienta declara su nivel; `corporateAgentAllow(corp, level)` mapea a capacidades firmadas `content.edit` / `content.publish` / `studio.admin`; con permisos sin verificar no se publica ni administra. Sin sesión corporativa decide `adminProcedure` | `server/routers/studioAgent.ts`, `server/internalTenants/studioPermissions.ts` (líneas 139-165) |
| Empresa | `getTenantIdOrDefault()` del contexto del servidor; ninguna herramienta recibe empresa | `routers/studioAgent.ts` |
| Límites | 120 lecturas y 30 escrituras/min por persona (`AgentRateLimiter`, en memoria); 120 peticiones/min por IP; cuerpo máx. 400 000 caracteres | `studioAgentTools.ts`, `studioAgentRoute.ts` |
| Auditoría | Solo línea estructurada `opsLog` («StudioAgent»): empresa, actor, herramienta, slug, revisiones. No hay tabla; no se registra el token/cliente; no es inmutable | `routers/studioAgent.ts` (`auditToLog`) |
| Historial | Versiones publicadas con autor «<nombre> (agente IA)»; `deshacer` en memoria | `docs/studio/AGENTES_IA_STUDIO.md` |
| OAuth / metadata | No existe: ningún `/.well-known/oauth-*` ni `/oauth/*` (solo hay `.well-known` en dominios custom) | búsqueda en `server/` |
| Panel de conexiones | No existe («No hay panel de gestión de acceso de agentes») | `AGENTES_IA_STUDIO.md` |

Conclusión: el endpoint solo sirve a un cliente que pueda enviar la cookie de sesión de una persona. ChatGPT (conector remoto) no puede: exige OAuth. Hay que añadir autenticación por token sin tocar las reglas de permisos ni la lógica de herramientas.

## 2. Arquitectura propuesta

### 2.1 Idea central
Servidor de autorización OAuth 2.1 propio, embebido en Core, que delega la identidad humana en la sesión existente de Studio. La persona ya autenticada en Studio aprueba la conexión en una pantalla de consentimiento. El token resultante representa «esta persona, en esta empresa, con como máximo estos niveles» y se traduce, en cada llamada, al MISMO contexto que hoy construye `createContext` (usuario real + tenant), de modo que `adminProcedure`, `studioLevelFor`, `corporateAgentAllow`, licencia y límites siguen siendo la única fuente de verdad. No se crea un segundo sistema de permisos.

Propuesta alternativa descartada: proveedor externo (Auth0/otro). Introduce secretos, dependencia y un segundo almacén de identidades, y no resuelve el aislamiento por empresa. Se deja como pregunta abierta (sección 7).

### 2.2 Endpoints (por empresa, mismo host que el sitio de la empresa)
- `GET /.well-known/oauth-protected-resource` (y variante con ruta del recurso): `resource` = URL del MCP, `authorization_servers` = [issuer], `scopes_supported`.
- `GET /.well-known/oauth-authorization-server`: `issuer`, `authorization_endpoint`, `token_endpoint`, `registration_endpoint`, `revocation_endpoint`, `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported: ["none"]`, `grant_types_supported: [authorization_code, refresh_token]`, `scopes_supported`, y `authorization_response_iss_parameter_supported: true` solo si TODAS las respuestas (también errores) llevan `iss`.
- `GET /oauth/authorize`: valida cliente, redirect_uri exacta, `code_challenge` S256 (obligatorio; `plain` rechazado), `resource` (debe ser exactamente la URL del MCP de ESA empresa), `state`. Si no hay sesión de Studio: redirige al login existente y vuelve. Muestra la pantalla de consentimiento.
- `POST /oauth/authorize/decision`: aprobación/denegación con token CSRF de la sesión, cabecera `Sec-Fetch-Site`/Origin del propio sitio. Emite código de un solo uso (TTL 60 s) ligado a cliente, redirect, challenge, empresa, usuario, scopes y recurso.
- `POST /oauth/token`: `authorization_code` (verifica PKCE, redirect y cliente, consume el código atómicamente) y `refresh_token` (rotatorio; reutilización de un refresh ya consumido revoca toda la familia).
- `POST /oauth/register`: Dynamic Client Registration (RFC 7591) restringido: solo `redirect_uris` de la lista blanca (2.4), `token_endpoint_auth_method: none`, sin secretos de cliente; límite de tasa estricto y tope de clientes por empresa. Opcional: soporte de CIMD si se confirma como obligatorio (sección 5).
- `POST /oauth/revoke` (RFC 7009): revoca access o refresh (y su familia).
- `/api/studio/agent/mcp`: acepta `Authorization: Bearer`. Sin bearer ni cookie válida: 401 con `WWW-Authenticate: Bearer resource_metadata="<url protected-resource>"` (y `scope`). Con scope insuficiente: 403 con `WWW-Authenticate: ... error="insufficient_scope"`.

El issuer y el recurso son por empresa (host de la empresa); la metadata se genera por Host solo para elegir el tenant ya verificado por el registro de tenants existente, y el token queda ligado a `company_id`.

### 2.3 Tokens
- Access token: opaco aleatorio (≥256 bits), vida 1 h, guardado SOLO como hash (SHA-256 sobre secreto de alta entropía; no hace falta KDF lento). No JWT: así la revocación y el cambio de rol surten efecto al instante sin lista de revocación.
- Refresh token: opaco, vida deslizante máx. 30 días y tope absoluto (p. ej. 90 días), rotatorio con detección de reutilización, solo hash.
- Cada token lleva: `company_id`, `user_id`, `client_id`, `scopes`, `resource`, `family_id`, `created_at`, `expires_at`, `revoked_at`, `last_used_at`.
- El valor en claro se muestra una única vez al cliente en la respuesta del token y nunca se registra (ni en logs ni en auditoría).

### 2.4 Redirect URIs y clientes
Lista blanca exacta (comparación de cadena completa, sin comodines ni prefijos), configurada por entorno y NO por parámetro de petición. Candidatas según documentación pública de OpenAI (a confirmar en la pantalla de gestión del conector, ver sección 5): `https://chatgpt.com/connector_platform_oauth_redirect` y `https://chatgpt.com/connector/oauth/{callback_id}`. Cualquier otro cliente MCP (p. ej. Claude, clientes locales) solo con URIs añadidas explícitamente por un administrador de plataforma. Los redirect `http://localhost` solo en entorno de pruebas.

### 2.5 Scopes y permisos
Scopes propuestos: `studio:read`, `studio:edit`, `studio:publish`, `studio:admin` (nombres a decidir), alineados con `edit/publish/admin` de `studioPermissions.ts`.
- Regla invariante: permiso efectivo = intersección de (scopes del token) ∩ (permisos ACTUALES de la persona en esa empresa) ∩ (licencia cms-editor vigente) ∩ (interruptores kill-switch). El token nunca amplía permisos; se reevalúa en cada llamada, con lo que cambiar el rol, quitar la licencia o desactivar a la persona surte efecto de inmediato (no hay que esperar a que caduque el token).
- La pantalla de consentimiento solo ofrece scopes que la persona posee hoy y por defecto propone el mínimo (lectura+edición; publicar y administrar como casillas explícitas, desmarcadas).
- Herramientas de nivel `admin` (cabecera/pie, etc.): requieren scope `studio:admin` además del permiso humano. Propuesta: desactivadas por defecto para agentes y activables por empresa.
- `tools/list` filtra el catálogo según scopes/permisos efectivos («consulta de capacidades»); además se añade una herramienta de lectura `consultar_capacidades` (empresa, nivel efectivo, licencia, límites) sin datos sensibles.

### 2.6 Aislamiento multiempresa
- El tenant sale del TOKEN (campo `company_id` verificado), nunca de parámetros ni de cabeceras controlables por el cliente. Se contrasta con el tenant resuelto por el Host: si no coinciden, 403 y registro de auditoría de intento cruzado.
- `resource` y audiencia ligados a la URL de la empresa; el endpoint rechaza tokens cuyo `resource` no sea el suyo (requisito documentado de OpenAI).
- Todas las consultas a las tablas nuevas filtran por `company_id`; índices compuestos empezando por él.
- Un usuario con acceso a varias empresas autoriza cada una por separado (un token = una empresa).
- Pruebas de aislamiento obligatorias (fase 3): token de A contra host de B; código de A canjeado en B; refresh de A en B; revocación de A no afecta a B; auditoría de A no visible desde B; id de cliente de A inutilizable en B.

### 2.7 Interfaz humana (equivalencia P0)
Pantalla «Conexiones de IA» en Studio (fase 4): lista de conexiones activas de la empresa (cliente, persona, scopes, creada, último uso, caducidad), botón Revocar, revocar todas; vista del registro de operaciones del agente filtrable (persona, herramienta, resultado, rango de fechas) con enlace a la versión/página afectada; indicador del interruptor de la empresa. Cada persona ve y revoca las suyas; quien tenga `studio.admin` ve y revoca las de la empresa. Revocar y consentir son acciones humanas; la IA no puede crear ni ampliar conexiones (las rutas OAuth no son herramientas MCP).

## 3. Seguridad

| Amenaza | Medida |
|---|---|
| Robo de token | Vida 1 h, solo hash, refresh rotatorio con detección de reutilización, revocación inmediata, `Cache-Control: no-store`, sin tokens en URL ni en logs, HTTPS obligatorio (HSTS ya existente a confirmar) |
| Interceptación del código | PKCE S256 obligatorio, código 60 s de un solo uso, redirect exacto, `iss` en respuestas |
| Confused deputy / token de otro recurso | Verificación de `aud/resource` en cada petición; token no reutilizable entre empresas ni entre recursos |
| CSRF en consentimiento | Sesión + token CSRF + Origin/`Sec-Fetch-Site`; `X-Frame-Options`/CSP `frame-ancestors 'none'` en la pantalla (anti-clickjacking) |
| Open redirect | Solo redirect URIs registradas y en lista blanca; errores antes de validar redirect nunca redirigen |
| Registro abierto abusivo (DCR) | Solo URIs de lista blanca, límite de tasa, tope por empresa, clientes sin secreto, purga de clientes sin uso |
| SSRF en `capturar_pagina` | Ya limitada a la web verificada de la empresa, GET, sin cookies, IP públicas, una a la vez (`PETICION_CAPTURAS_ES048_049.md`); fase 5 la revalida con bearer y añade pruebas de redirecciones a IP privadas |
| Inyección de instrucciones en contenido leído | El contenido de páginas/medios es dato no confiable. Mitigaciones: (a) las salidas de herramientas marcan el contenido como datos de usuario; (b) el agente no puede ampliar permisos ni crear conexiones; (c) publicar y administrar exigen scope explícito y se recomienda confirmación humana; (d) toda escritura es borrador reversible, historial de versiones; (e) auditoría detecta ráfagas. No se puede eliminar el riesgo en el modelo de ChatGPT: se documenta como riesgo residual |
| Abuso por exceso de llamadas | Límite por token y por empresa (además del actual por persona e IP); el limitador actual es en memoria: moverlo a almacén compartido si hay varias instancias (pregunta abierta) |
| Cargas grandes | Mantener 400 000 caracteres de petición/respuesta; `subir_medio` ~200 KB; revisar tope de respuesta frente a ChatGPT (sección 5) |
| Manipulación del log | Tabla de auditoría solo de inserción (sin UPDATE/DELETE desde la aplicación; retención por purga programada con registro propio); sin contenido de páginas ni secretos; argumentos resumidos y recortados; hash de la petición opcional |
| Kill switch | Global (variable de entorno / ajuste de plataforma, «apagado» por defecto) y por empresa (ajuste editable por administrador). Apagado: el endpoint de autorización y token devuelven error, los bearer existentes se rechazan con 401/503 sin borrarlos |
| Cabeceras | `no-store`, `X-Content-Type-Options: nosniff`, CSP estricta en consentimiento, sin CORS permisivo (solo orígenes necesarios para metadata) |

Qué NO se expone: credenciales ni secretos de la empresa, sesiones, hashes de token, acceso SQL/BD, otras empresas, funciones de nivel plataforma, ajustes de pago/dominios/SEO crítico (siguen fuera según `AGENTES_IA_STUDIO.md`), ni capacidad de gestionar conexiones OAuth.

Sin dependencia de código externo para renderizar: no cambia; el agente usa el mismo renderizador y las capturas usan el Chromium del producto.

## 4. Modelo de datos — REQUIERE MIGRACIÓN, A COORDINAR (no se crea aquí)

Nombres, tipos y numeración a fijar con el responsable de migraciones (no editar migraciones existentes; ver cola de numeración).

`mcp_oauth_clients`: `id` (PK, varchar/uuid), `company_id` (idx), `client_id` (único por empresa), `client_name`, `redirect_uris` (JSON, solo lista blanca), `token_endpoint_auth_method` ('none'), `registered_via` ('dcr'|'cimd'|'manual'), `created_at`, `last_used_at`, `disabled_at`.

`mcp_oauth_codes`: `code_hash` (PK), `company_id`, `user_id`, `client_id`, `redirect_uri`, `code_challenge`, `scopes`, `resource`, `expires_at`, `consumed_at`. Retención: purga a las 24 h.

`mcp_oauth_tokens`: `id`, `company_id` (idx compuesto con `user_id`, `revoked_at`), `user_id`, `client_id`, `family_id` (idx), `token_hash` (único), `kind` ('access'|'refresh'), `scopes`, `resource`, `created_at`, `expires_at` (idx para purga), `revoked_at`, `revoked_reason`, `last_used_at`, `replaced_by`. Retención: purga de caducados tras 30 días (conservar metadatos de la familia revocada para forense).

`mcp_agent_audit`: `id` (bigint autoincremental), `company_id` (idx compuesto con `created_at`), `user_id`, `token_id`, `client_id`, `tool`, `kind` (read|write), `slug` (nullable), `args_summary` (recortado, sin secretos ni contenido), `result` ('ok'|código de error), `rev_before`, `rev_after`, `ip_hash`, `request_id`, `created_at`. Solo inserción. Retención propuesta 13 meses (pregunta abierta), con purga registrada.

Ajustes (tabla existente de ajustes o nueva `mcp_company_settings`): `enabled` por empresa, scopes máximos permitidos a agentes, `admin_tools_enabled`.

## 5. Compatibilidad con ChatGPT

### HECHO documental (leído en documentación pública de OpenAI, `developers.openai.com/plugins/build/auth`, esta sesión; NO probado contra ChatGPT)
- Metadata de recurso protegido en `/.well-known/oauth-protected-resource` (o URL de `WWW-Authenticate` en 401) con `resource` y `authorization_servers`.
- Metadata de servidor de autorización en `/.well-known/oauth-authorization-server` u `openid-configuration` con `issuer`, endpoints, `code_challenge_methods_supported` y soporte de registro (CIMD o DCR).
- Authorization code + PKCE con `S256`; si no se anuncia S256 el servidor no es compatible.
- Registro: CIMD preferido (`client_id` = `https://chatgpt.com/oauth/client.json` o `.../oauth/{callback_id}/client.json`); DCR admitido (ChatGPT registra una vez por conexión y reutiliza el cliente: no invalidar clientes registrados).
- Redirect URI: `https://chatgpt.com/connector_platform_oauth_redirect` (estable, si el servidor soporta identificación de issuer) o `https://chatgpt.com/connector/oauth/{callback_id}`; hay que añadir a la lista blanca la URI exacta que muestre la página de gestión del servidor MCP.
- ChatGPT envía `resource=<URL del MCP>` en authorize y token; el servidor debe verificar audiencia y rechazar tokens de otro recurso.
- Si se anuncia `authorization_response_iss_parameter_supported`, todas las respuestas (errores incluidos) llevan `iss` idéntico al `issuer`; ChatGPT rechaza omisiones o discrepancias.
- Scopes anunciados en `scopes_supported`; el servidor debe aplicarlos en cada petición y responder con `WWW-Authenticate` cuando falten.
- Transportes: la documentación pública y fuentes de terceros indican soporte de Streamable HTTP y SSE, con URL habitual terminada en `/mcp`. Un `userinfo` con `email`/`email_verified` se menciona solo para restricciones de dominio de workspace.

### SUPUESTO / NO VERIFICADO
- Que ChatGPT acepte nuestra ruta `/api/studio/agent/mcp` (no termina en `/mcp`; es una URL, debería valer, pero no consta).
- Que baste con respuesta JSON simple a POST (modo «sin estado», sin GET/SSE de notificaciones) o que ChatGPT exija sesión con `Mcp-Session-Id`/GET SSE. Hoy el endpoint responde 405 a GET. Fase 3 debe decidir tras probar; plan B: soportar GET con SSE vacío/keep-alive.
- Versión del protocolo MCP que negocia ChatGPT (`initialize` hoy fijo; validar `protocolVersion`).
- Tiempos de espera de herramienta y tamaño máximo de respuesta que tolera ChatGPT (no documentado en lo leído). `capturar_pagina` y `subir_medio` base64 pueden ser problemáticos; plan: respuestas de captura con tamaño reducido y pruebas con tiempos reales.
- Si hace falta CIMD además de DCR, si exige endpoint `userinfo`, y si exige el scope `openid`. Si el entorno de pruebas del conector de ChatGPT permite redirecciones a un dominio de LIVE no productivo.
- Que ChatGPT soporte conectores de empresa con cuentas Team/Enterprise o solo modo desarrollador; los foros reportan fallos intermitentes de callback («OAuth state not found») no confirmados por OpenAI.
- Que `tools/list` con filtrado por scope sea aceptado en la caché de ChatGPT (puede cachear catálogo; ver procedimiento de refresco).

### Cómo se probará de verdad (lo ejecutan Dirección/ChatGPT; yo no puedo desde aquí)
Requisitos previos: despliegue en un entorno con HTTPS público (LIVE o production según decisión), kill switch encendido solo para la empresa de pruebas, persona de prueba con rol de edición, página independiente de pruebas (no la portada corporativa).
1. En ChatGPT, añadir conector MCP personalizado con la URL del endpoint de esa empresa; anotar la redirect URI que muestre ChatGPT y confirmar que está en la lista blanca.
2. Observar: ChatGPT recibe 401 con `WWW-Authenticate`, lee la metadata de recurso y de servidor, registra cliente (DCR/CIMD) y abre la pantalla de consentimiento de Studio.
3. Iniciar sesión (si hace falta), revisar scopes, aprobar. Resultado esperado: vuelta a ChatGPT con conexión activa.
4. `tools/list`: esperado, solo herramientas permitidas por los scopes concedidos (con scope de edición no deben aparecer `publicar` ni las de administración). Contar herramientas y comparar con el catálogo del panel.
5. Orden de aceptación: `consultar_capacidades` → `listar_paginas` → `leer_pagina` (página de pruebas) → `modificar_bloque` con `rev` → `previsualizar` → verificar en Studio que la edición es un borrador editable por una persona → `subir_medio` pequeño → `capturar_pagina` → con scope de publicar: `publicar` en la página de pruebas y `restaurar_version`.
6. Negativas: intentar publicar sin scope (esperado `PERMISO_DENEGADO`/403), operar sobre otra empresa (esperado denegado y registrado), revocar desde «Conexiones de IA» y repetir una llamada (esperado 401 inmediato), reducir el rol de la persona y repetir (esperado denegado), apagar el kill switch (esperado rechazo), caducar el access y comprobar refresh transparente.
7. Revisar en «Conexiones de IA» el registro de operaciones: una fila por llamada con persona, token, herramienta, resultado.
No se marca ninguna capacidad como verificada hasta completar este guion en ChatGPT real (instrucción de Dirección).

No se puede probar desde aquí: el flujo real con ChatGPT, la redirect URI efectiva, tiempos y tamaños reales, ni nada en LIVE/production.

## 6. Plan por fases (PR separadas, en este orden)

| Fase | Contenido | Riesgo | Rollback |
|---|---|---|---|
| 0 | Este diseño (solo .md) | Ninguno | Revertir el commit |
| 1 | Migración de 4 tablas + ajustes; auditoría persistente (escritura en `mcp_agent_audit` también para la vía de cookie); kill switch global y por empresa APAGADO por defecto | Migración en production; numeración | Interruptor apagado; tablas sin uso; revertir PR (las tablas pueden quedar) |
| 2 | Servidor OAuth: metadata, authorize, consentimiento, token, register, revoke; sin enlazar al MCP | Superficie pública nueva | Kill switch; rutas devuelven 404 si apagado |
| 3 | Transporte MCP con bearer: `WWW-Authenticate`, validación de token, aud/resource, scopes, tenant del token, filtrado de `tools/list`, `consultar_capacidades`, límites por token/empresa; pruebas de aislamiento | Regresión en la vía de cookie | Bearer solo si interruptor encendido; la vía de cookie intacta |
| 4 | UI «Conexiones de IA» y visor de auditoría; textos con alemán en `shared/i18n/studioLabels/` | Colisiones en Inspector/panel | Ocultar entrada de menú |
| 5 | Prueba real ChatGPT, endurecimiento (SSE/GET si hace falta, tamaños, tiempos, CIMD), manual actualizado | Descubrir incompatibilidades | Apagar interruptor de la empresa |

Cada fase: pruebas unitarias/integración propias, pero sin dar por verificada la capacidad hasta la prueba real de la fase 5.

## 7. Preguntas abiertas para el Coordinador
1. Responsable de seguridad que revisa y aprueba este diseño (modelo de tokens, DCR, retención) y el de arquitectura/migraciones (numeración de las 4 tablas).
2. Issuer y dominio público por entorno: ¿LIVE (¿qué host?) y production? ¿Un issuer por empresa (host de la empresa) o uno central? Condiciona `iss`, redirect y la regla de aislamiento.
3. Interruptor global: ¿dónde vive (variable de entorno, ajuste de plataforma) y quién lo enciende? ¿Encendido por empresa lo decide el administrador de la empresa o Big Elephant?
4. Retención de auditoría (propuesta 13 meses) y quién puede consultarla (administrador de empresa vs plataforma). ¿Hace falta exportación?
5. ¿Se permite scope de publicación y de administración a agentes desde el principio o solo edición en la primera prueba real? (Recomendación: solo lectura+edición hasta la prueba, publicar después.)
6. ¿Limitador compartido? El actual es en memoria: ¿cuántas instancias de Core hay en production?
7. ¿OAuth propio (recomendado) o proveedor externo?
8. Cuenta de ChatGPT con la que se hará la prueba (plan y modo desarrollador) y quién la ejecuta.
9. Clientes distintos de ChatGPT que deban admitirse (lista blanca de redirect).
10. ¿Se sigue permitiendo la vía de cookie en `/api/studio/agent/mcp` una vez exista bearer? (Recomendación: sí, para pruebas internas, sujeta al mismo interruptor.)

Fuentes públicas consultadas: documentación de autenticación de OpenAI (`https://developers.openai.com/plugins/build/auth`) y hilos de la comunidad de OpenAI (no oficiales).

## 8. Implementación (F1–F4) y decisiones

Biblioteca OAuth: `@modelcontextprotocol/sdk` 1.32.3 (manejadores `server/auth` del SDK oficial de MCP) en lugar de `oidc-provider` de panva. Motivos: (1) los manejadores del SDK implementan exactamente lo que MCP/ChatGPT exigen (PKCE S256 obligatorio, DCR RFC 7591, revocación RFC 7009, errores RFC 6749, límites de tasa) y solo piden implementar una interfaz de almacenamiento (`OAuthServerProvider`) contra nuestro MySQL/Drizzle, sin escribir el protocolo; (2) `oidc-provider` es un servidor OpenID Connect completo sobre Koa que exige claves de firma JWKS y claves de cookies (secretos y rotación de claves que no necesitamos con tokens opacos), un adaptador de persistencia propio y su propia gestión de sesión/interacciones, difícil de casar con la sesión de Studio, Express 4 y un issuer por empresa; (3) el SDK trae su propio Express 5 como dependencia anidada (pnpm lo aísla del Express 4 del Core) y sus routers se montan sin problema en Express 4. Lo que el SDK no cubre y se hizo aquí, con pruebas: lista blanca de redirect, interruptores, issuer por empresa, consentimiento humano, rotación con detección de reutilización, auditoría. Los manejadores se montan por separado (no `mcpAuthRouter`) para poder responder 404 por empresa y servir metadata por Host.

Desviaciones respecto a este diseño: la pantalla de consentimiento es HTML de servidor sin JavaScript (CSP `default-src 'none'`, `frame-ancestors 'none'`) y no una página React: menor superficie y no toca el enrutado protegido de la SPA. Migración: `db/migrations/0120_mcp_oauth_agent` (carril nuevo con `.down`), no `drizzle/`. No se añadió la herramienta `consultar_capacidades` ni CIMD. `studio:read` implica lectura; `tools/list` y la ejecución se filtran por scope. En una empresa interna (corporativa) el bearer usa las capacidades vigentes del plano de control; sin plano de control configurado, fail-closed. La pantalla «Conexiones de IA» (React) NO está hecha: sí los procedimientos tRPC `mcpConnections.*` (interruptores, conexiones, revocar, auditoría).
