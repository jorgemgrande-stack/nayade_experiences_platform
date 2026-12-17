# Permiso corporativo de gestión de telefonía (diseño, sin código)

Estado: **propuesta para revisión de Dirección**. No modifica autenticación, sesiones ni permisos. Alcance: solo la empresa interna de Big Elephant (sesión de «Mi Big Elephant»). Las empresas clientes no cambian.

## 1. Problema

Hoy la telefonía (`zadarma.*`) se abre con dos condiciones: **licencia** de la empresa (`phone` o `voice-ai`) y permiso de panel `settings.manage` (rol). Las capacidades corporativas de la sesión (`es_corp_caps`) no intervienen: se comprobó con pruebas (PR #1395, sección «Permisos corporativos») que ni conceden ni quitan telefonía. Consecuencia: en la empresa interna, cualquier administrador gestiona numeración, centralita, SMS, voz y revisión del consumo aunque la dirección no le haya dado esa responsabilidad. Además, la guarda actual de Studio y catálogo **solo restringe a quien lleva capacidades firmadas** (sin cookie no hay restricción), de modo que copiarla tal cual dejaría una puerta abierta.

## 2. Principios

1. **Licencia ≠ permiso.** La licencia dice qué contrata la empresa; el permiso dice quién puede administrarlo. Las dos son necesarias (Y), ninguna sustituye a la otra.
2. **Denegar por defecto.** Una acción administrativa de telefonía en la empresa interna sin la autorización correspondiente se rechaza, incluido el caso «sin cookie de capacidades».
3. **Sin escalada.** El permiso no sustituye al rol de panel: se exige además `settings.manage` (a diferencia de Studio, donde la capacidad lo sustituye). Quien no administra el panel no administra telefonía con ninguna capacidad.
4. **Una persona = lo que hace una IA (P0).** Todo lo que hagan el asistente de voz o WhatsApp AI sobre telefonía lo hace con la misma comprobación; no hay camino privilegiado para IA.
5. **Fail-closed por clasificación.** Un procedimiento nuevo de `zadarma.*` sin clasificar exige «gestionar».

## 3. Diseño

### 3.1 Capacidades
Se añade a `CORPORATE_CAPABILITIES` (`server/internalTenants/capabilities.ts`):
- `telephony.manage` — «Gestionar telefonía»: numeración, pedidos, asignaciones, centralita, SMS, voz, conexión de cuenta, resolución de discrepancias de consumo, documentación de titulares.
- (Opcional, decisión D2) `telephony.view` — «Consultar telefonía»: lo que hoy abren los procedimientos de equipo (`staffFor`/`staffSetup`: llamadas, bandeja, grabaciones). Si se rechaza, esos procedimientos siguen por rol, sin capacidad.

Etiquetas y ayuda en `CAPABILITY_LABEL` (el CRM central las lista para conceder ajustes por persona). No hay migración: los ajustes por persona son un mapa `capacidad → permitido`; un identificador desconocido se descarta (`isCapability`), lo que también simplifica la reversión.

### 3.2 Valores por defecto por rol
`ROLE_DEFAULT_CAPABILITIES.admin` deja de ser «todas» y pasa a ser «todas menos `telephony.manage`»; `superadmin` las tiene siempre (no admite ajuste a la baja). El resto de roles, sin ella. La concesión a un administrador es un ajuste explícito por persona, con el registro de auditoría que ya existe para ajustes de capacidades. (Decisión D1: alternativa, mantener `admin` con todas; menos seguro.)

### 3.3 Dónde se aplica
Nueva guarda `corporateTelephonyGate`, junto a `corporateStudioGate` en `server/_core/trpc.ts`, con mapa `path → nivel` en `server/internalTenants/telephonyPermissions.ts` (mismo patrón que `studioPermissions.ts`/`catalogPermissions.ts`):

| Situación | Resultado en procedimiento de gestión |
|---|---|
| Empresa interna, sesión corporativa con `telephony.manage` | pasa a las demás comprobaciones (licencia + `settings.manage`) |
| Empresa interna, sesión corporativa sin `telephony.manage` | `FORBIDDEN` código estable `TELEPHONY_CAPABILITY_REQUIRED` |
| Empresa interna, **sin** cookie de capacidades (entrada local, cookie caducada o ausente) | `FORBIDDEN` con el mismo código (denegar por defecto) |
| Empresa cliente (no interna) | sin cambios: licencia + rol |
| Soporte delegado | sin cambios: ya veta lo administrativo |
| Webhook firmado del proveedor | sin cambios (no es una sesión de persona; se autentica por firma) |

«Empresa interna» se decide con `isCorporateInternal()` (clase de licencia fijada solo por el plano de control), nunca por un dato de la petición. Fuera de multiempresa o sin lector de clase: no es interna (no se supone), así que el comportamiento no cambia en instalaciones sin esa marca.

Procedimientos: los 52 `adminFor`/`adminSetup` actuales → «gestionar»; los 9 `staffFor`/`staffSetup` → «consultar» (D2) o sin cambios. Procedimientos abiertos de información (p. ej. `telephonyPermissions`, equivalente a `studioPermissions`) devuelven a la interfaz qué puede hacer la persona para ocultar o desactivar controles; nunca son la barrera.

### 3.4 Interfaz y CRM central
- Panel de Telefonía: si no hay `telephony.manage`, controles administrativos desactivados con el motivo («Necesitas el permiso de gestión de telefonía») y lectura intacta.
- CRM central (repositorio aparte, PR propia y posterior): pantalla de capacidades por persona muestra la nueva; el pase de entrada y la cookie ya transportan `caps` genéricas, sin cambio de formato. `NAV_CAPABILITIES` no cambia (la navegación no depende de ella).

### 3.5 Límite con otro trabajo
La **revocación con la sesión corporativa abierta** (la cookie vive hasta 30 días) la tratan Web y Core. Esta propuesta solo consume `ctx.corporate.caps`, venga de donde venga; si ese trabajo hace que las capacidades se reevalúen por petición, esta guarda lo hereda sin cambios. No se toca emisión, verificación ni caducidad de la cookie.

**Actualización:** la PR de Core #1415 (borrador, de la sesión de migración a Studio) contrasta la cookie con las capacidades vigentes del plano de control y usa la intersección (revocación en ≤15 s, sin ampliar nunca lo que la cookie lleva). Esta propuesta encaja sin cambios: solo registra `telephony.manage` en `server/internalTenants/capabilities.ts` y lee `ctx.corporate.caps` (ya recortado). Para no chocar con #1415 no toca `server/_core/corporate/*`, `server/internalTenants/api.ts` ni `context.ts`; la implementación debe rebasarse sobre #1415 y la prueba «revocar y reentrar» pasa a cubrir también la sesión abierta.

## 4. Pruebas previstas

1. **Matriz de roles** (puras): `superadmin`, `admin`, `sales`, `support`, `readonly`, con y sin ajuste por persona, para `telephony.manage` (y `view` si D2): superadmin siempre; admin solo con ajuste; el resto nunca por defecto; el ajuste a la baja no afecta al superadmin.
2. **Clasificación completa**: cada procedimiento real de `zadarma.*` está en el mapa o es público a propósito; no quedan nombres obsoletos; uno nuevo sin clasificar exige «gestionar».
3. **Guarda de servidor** (MySQL aislado, empresa interna ficticia con clase corporativa y empresa cliente ficticia): licencia sí + permiso no → 403 `TELEPHONY_CAPABILITY_REQUIRED`; licencia no + permiso sí → 403 de licencia; ambos → 200; **sin cookie en empresa interna → 403**; cookie de otra empresa o de otra persona → 403; persona sin `settings.manage` con permiso → 403 (no escala); empresa cliente → igual que hoy; soporte delegado → igual que hoy.
4. **Revocar y reentrar**: retirar el ajuste y entrar de nuevo cierra la gestión; devolverlo y reentrar la reabre (la sesión ya abierta queda para Web/Core).
5. **Paridad humano/IA**: la misma acción por interfaz y por la herramienta de IA recibe la misma decisión.
6. **No regresión**: el resto de pruebas de telefonía (22 MySQL, unitarias) y Studio/catálogo sin cambios.

## 5. Orden de ejecución y reversión (cuando se apruebe)
1. Núcleo: capacidad + mapa + guarda + pruebas (un PR; incluye la etiqueta). Sin migraciones ni variables.
2. CRM central: pantalla de capacidades (PR propia, después del Core desplegado; mientras tanto el único modo de concederla es un ajuste por persona ya existente).
3. Interfaz del panel de Telefonía.
Reversión: revertir el PR del Core; las personas con ajuste conservan un identificador que se descarta solo; no hay datos que migrar.

## 6. Riesgos y decisiones para Dirección
- **D1** ¿`admin` deja de tener gestión de telefonía por defecto? Recomendado: sí (denegar por defecto); hoy la telefonía está cerrada comercialmente y sin uso real.
- **D2** ¿Un nivel de consulta separado (`telephony.view`) o solo gestión? Recomendado: solo gestión ahora; consulta por rol.
- **D3** ¿Entrada local sin cookie en la empresa interna se deniega (recomendado) o se mantiene el comportamiento actual? Denegar obliga a administrar telefonía solo desde Mi Big Elephant.
- Riesgo: depender de la cookie hasta que Web/Core resuelvan la revocación en sesión abierta; la denegación por defecto lo acota (sin cookie, no hay gestión).
- Coordinación: #1394/#1395 añaden procedimientos (`usage*`); el mapa debe incluirlos al integrarse, y la prueba de clasificación lo detecta si no.
