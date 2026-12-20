# CAP-07 · Registro versionado de consentimientos de formularios (borrador)

Estado: PR en borrador, apilada sobre #1425 (casilla comercial). Solo local/QA con datos ficticios. Sin migración aplicada en entornos compartidos, sin analítica activada, sin contactar a nadie.

## Qué hace
- Cada casilla **mostrada** en un formulario del Studio genera un registro (dada o no): finalidad, versión exacta del texto, fecha, origen `form:<página>:<bloque>`, idioma (por la ruta) y huella de IP. El servidor decide qué casillas se mostraron (formulario publicado); el navegador solo dice si marcó. Nunca premarcada.
- Textos versionados (`consent_texts`): al cambiar el texto nace una versión nueva; las anteriores no se editan ni se borran.
- Retirada: por **enlace de baja firmado** (`/consentimiento/baja/:token`, GET pide confirmar, POST retira, idempotente, no caduca, firmado por empresa) y **desde la ficha** de la solicitud (queda quién y canal). Nada se borra: se marca la fecha; el historial (`consent_events`) es inmutable.
- Un «no» posterior no revoca un «sí» anterior; solo la retirada lo hace.
- **Destinos cerrados por defecto**: la newsletter y la medición solo leen consentimientos vigentes (dado y no retirado) **si la empresa abrió ese destino** en la política. La analítica sigue gobernada por el banner de cookies (CAP-13); esta PR no la activa.
- **Conservación**: política configurable (`retentionMonths`). Sin duración validada por Dirección (`null`) no se calcula ningún plazo ni existe ninguna purga (el servicio no expone borrado).
- Política editable por un administrador en `/admin/configuracion/consentimientos` (permiso `settings.manage`); lectura y baja desde la ficha para el equipo con los permisos actuales de leads.

## Ausencia de aceptación ≠ oposición expresa
- Casilla mostrada y sin marcar = **«no aceptó»** (estado `not_ticked`): no es retirada ni oposición y no se trata como tal.
- Si la persona indica que no desea comunicaciones, el control «Registrar que no desea comunicaciones» de la ficha (o su enlace de baja) crea un registro propio **ya retirado** (`refused`, origen `oposicion:<canal>`), con autor, fecha y canal; es idempotente y sirve aunque no haya habido casilla. Un sí posterior en un formulario vuelve a valer (nuevo registro).

## Acceso por menú (QA local)
Ajustes → Consentimientos (administración, ambos menús del panel; etiqueta alemana incluida). La ficha de la solicitud (Oportunidades → Ver ficha) lleva el bloque «Consentimientos» para el equipo (`crm.view`). Recorrido real en navegador sobre pila local aislada con datos ficticios: 21/21 comprobaciones (capturas y script en `entrega_fidelidad/migracion-web-corporativa/QA-CAP07-menu-y-ficha-18-12/`). Los registros de la prueba se sembraron por SQL; el camino formulario → registro lo cubren las pruebas de servidor.

## Reutiliza
Formulario a medida y su validación contra lo publicado (E-7/#1425), constancia `studio_form_submissions`, firma de enlaces y secretos de la newsletter (`unsubscribeSecrets`), páginas con marca (`brandedPage`), procedimientos `staff`/`admin` de `crm.leads`, `system_settings` para la política. El motor de consentimientos del CRM central (`crm_contact_consents`) vive en el plano de control, por contacto comercial; esta PR no lo toca: aquí el sujeto es una solicitud de la web de la empresa.

## Migración 0105 (borrador, no aplicada)
`db/migrations/0105_consent_registry.sql` + `.down.sql`. Aditiva (3 tablas). Número autorizado por Dirección el 20/12: en integración ya está la 0103 (Zadarma) y la 0104 la usa #1499 (opiniones del sitio, Indira). No está aplicada en ningún entorno (la rama no está integrada; las migraciones se aplican solo desde integración por el procedimiento protegido). Si cambia el orden de fusión, se renumera al fusionar al siguiente consecutivo libre.

## Pruebas
`server/consentRegistry.test.ts` (22), `consentPublicRoutes.test.ts` (3), `consentRegistry.mysql.test.ts` (5, MySQL real efímero con `REGISTRY_TEST_DATABASE_URL`: migración up/down/up, versionado concurrente, aislamiento, retirada), más las suites de formularios existentes.

## Pendiente de decisión
Duración de conservación (Dirección); ubicación final del opt-in analítico (única fuente = banner CAP-13); aviso de baja al interesado por correo (puerto implementado y probado en memoria, **no cableado** en producción); aplicar 0105 (renumerar si cambia el orden de fusión); enlace de navegación a la página de política.

## Qué hace `retentionMonths = null` (comprobado en código y pruebas, 20/12)
- No se calcula ninguna fecha límite (`server/consent/core.ts`, función de fecha de conservación devuelve `null`) y **no existe ningún proceso de purga**: la prueba de consentimiento se conserva sin caducar mientras no se decida un plazo.
- Retirar un consentimiento no borra nada: marca fecha, canal y autor; el historial es inmutable.
- Todos los destinos (boletín, analítica) están cerrados de serie; solo se abren por política de la empresa.
- **Decisión provisional de Dirección (20/12):** mantener `null` hasta la validación de privacidad. Esto NO autoriza la conservación indefinida de datos personales ni activar tratamientos que dependan del plazo: antes de abrir esos destinos o de usar el registro con datos reales hay que fijar el plazo.
