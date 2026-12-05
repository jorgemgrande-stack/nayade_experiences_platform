# Dominios con Dinahosting (cuenta reseller central)

## Estado: búsqueda y compra (la compra, apagada)
| Pieza | Estado |
|---|---|
| Búsqueda en Configuración › Dominio propio | Implementada |
| Compra: precio → titular → pago → alta → estado → conectar | Implementada; **apagada** salvo `CP_DOMAIN_PURCHASE_MODE` |
| Pago y alta simulados | Implementados (modo `simulated`) |
| Cobro real y alta real | Implementados, sin probar contra Stripe live ni contra la cuenta |
| Devolución del dinero | **Manual** (Stripe) y anotada por el operador |
| Renovación | Manual por un operador, tras el pago; avisos a 30 y 15 días |
| DNS, cambios de contacto, transferencias | No existen |

Pasarela de las peticiones: panel → Core (`domains.*`) → plano de control (`/cp/v1/commerce/tenants/:id/…`) → Dinahosting. Solo el plano de control tiene las credenciales.

## Compra de dominios

### Recorrido y estados
`awaiting_payment` → (pago confirmado) → `registering` → `registered`. Salidas: `review` (sin resultado definitivo: se consulta, nunca se repite el alta), `refund_required` (pagado y no registrado), `refunded`, `cancelled` (sin pago, o caducado a las 24 h).

- El alta se envía **una vez**: antes de llamar se guarda el intento. Si el proceso muere, a los 2 minutos pasa a revisión.
- Tras cobrar se revalida la disponibilidad; si ya está ocupado no se envía nada.
- «No registrado» tras una duda solo se da por bueno si el dominio sigue libre pasados 30 minutos; con respuesta «pendiente», nunca por esa vía.
- Antes de cobrar: precio igual al aceptado, titular completo, saldo del registrador suficiente y, en real, datos fiscales en España (península y Baleares).
- Una sola compra viva por dominio y una por clave de pedido.

### Configuración (servicio controlplane)
| Variable | Contenido |
|---|---|
| `CP_DOMAIN_PURCHASE_MODE` | `simulated` o `real`; sin ella, apagada |
| `CP_DOMAIN_PURCHASE_TENANTS` | Empresas autorizadas separadas por comas, o `*`. Obligatoria |
| `CP_DOMAIN_SALE_PRICES` | Céntimos **sin IVA** por extensión: `{"es":{"first":N,"renew":N},…}`. Sin precio no se vende; por debajo de la mayor tarifa del proveedor (alta o renovación), tampoco |

Además: migración CRM `0054_domain_orders` aplicada y el ámbito `commerce:domain-register` en la entrada del Core de `CP_TOKENS` (añadirlo **después** de desplegar este código). `real` exige Stripe en modo live y `CP_EXTERNAL_LIVE_ENABLED=1` (el enlace de pago de cargos). El arranque registra `{"ctx":"Domains","purchase":…,"reason":…}`.

En `simulated` se consultan disponibilidad y tarifas reales, pero no se cobra ni se envía el alta. El nombre decide la respuesta: contiene `rechazo`, `incierto` o `pendiente`; cualquier otro, registrado.

### Operación (API del plano de control)
- `GET /cp/v1/domain-orders` (`margins:read`): pedidos con motivo y coste.
- `POST /cp/v1/domain-orders/:id/refunded` `{"reference":"re_…"}` (`billing:write`): anotar la devolución hecha en Stripe. Falta hacer también la factura rectificativa.
- Pedidos en `refund_required` o `review` generan el aviso administrativo de error de cobro.

### Renovación (decisión de Dirección, 04/12)
La autorrenovación de Dinahosting queda **desactivada** (no se puede condicionar al pago). La renovación la hace un operador a mano.

Dinahosting la activa por defecto. Tras cada alta real, el plano de control la desactiva (`Billing_Autorenew_GetAll` + `Billing_Autorenew_SetOff`) y la relee. Solo un «desactivada» explícito la marca como verificada; si no, reintenta cada 15 minutos y avisa al operador, que puede comprobarla y anotarla a mano. La forma de la respuesta no está documentada: **se confirma con el primer alta real** (el registro deja los nombres de los campos si no los reconoce).

1. La caducidad se anota como «alta + 1 año» hasta que el operador la confirma con la fecha del registrador.
2. A 30 y 15 días se avisa al contacto principal de la empresa.
3. La empresa paga en «Configuración › Dominio propio» hasta las **23:59 (Madrid) de 3 días antes** del vencimiento; los dos avisos dicen esa fecha. Pagado → «Pendiente de renovación» (aviso al operador).
3b. Pasado ese límite y con el dominio vigente, el panel ofrece «Contactar con soporte» en lugar del pago, sin prometer la renovación. Si el operador comprueba que aún está a tiempo, puede reabrir el pago (`POST /domain-renewals/:id/reopen`). Un pago confirmado fuera de plazo queda marcado para comprobarlo.
4. El operador renueva en Dinahosting y anota la nueva fecha (al menos un año más). Sin pago no se hace nada y el dominio caduca.

Un registro por dominio y vencimiento: no se cobra ni se anota dos veces. API: `GET /cp/v1/domain-renewals`, `POST /domain-renewals/:id/renewed {"expiresOn"}`, `POST /domain-orders/:id/expiry`, `POST /domain-orders/:id/autorenew-off`. Migración CRM `0055_domain_renewals`.

**Antes del primer alta real:** comprobar en el panel de Dinahosting que la autorrenovación está desactivada por defecto y poner `CP_DOMAIN_AUTORENEW_CHECKED=1` (sin ello el modo `real` no arranca). Después de cada alta real, comprobarlo en ese dominio y anotarlo.

**Altas apagadas ≠ renovaciones apagadas.** Quitar `CP_DOMAIN_PURCHASE_MODE` cierra las compras nuevas; avisos, pago de renovación y pantalla del operador siguen funcionando para los dominios ya registrados (basta con las migraciones). Un dominio simulado se cobra siempre de forma simulada; uno real, por el cargo puntual.

### Antes de activar compras reales
1. Confirmar en el panel de Dinahosting que el usuario técnico puede registrar (si no, error `2105`).
2. Saldo o bonos en la cuenta (04/12: 0 €).
3. Precios de venta decididos.
4. El envío de `contacts[...]` como formulario y las claves salen del ejemplo público; se confirman con el primer alta, que necesita autorización expresa (dominio, titular e importe).
5. Condiciones de contratación y desistimiento del dominio, y tratamiento de los datos del titular.

### Límites conocidos
- Un pedido cancelado o caducado en real deja su cargo aprobado y la factura en borrador (los cargos aprobados no se anulan): hay que decidir cómo cerrarlos. No se envía proforma.
- El DNS del dominio comprado se configura a mano para conectarlo; se ofrece `www.<dominio>`.
- Una empresa sin cliente de Stripe previo crea uno al pagar sin vincularlo a su espacio.

## Permiso del token del Core
`commerce:domain-search` abre la búsqueda y **nada más** (no conecta ni desconecta dominios, no ve los conectados, sin tarifas ni saldo). También la abren `commerce:support` y `commerce:purchase`, que ya tiene el token del Core donde están las compras o el soporte. `commerce:support` es mucho más amplio (conectar y desconectar dominios, sedes, solicitudes de contratación y baja, tickets): no se usa para esto.

Para habilitarlo, añadir `"commerce:domain-search"` a los `scopes` de la entrada del Core en `CP_TOKENS` (en live, `core-desistimiento`). El código que conoce el permiso debe estar desplegado **antes**: una entrada con un ámbito desconocido se descarta entera, y lo mismo pasaría al volver a una versión anterior (quitar antes el ámbito).

## Secretos (servicio controlplane)
| Variable | Contenido |
|---|---|
| `CP_DINAHOSTING_API_USER` | Usuario técnico de la API (sin «:») |
| `CP_DINAHOSTING_API_PASSWORD` | Su contraseña |

Sin ellas la tarjeta de búsqueda no aparece y nada más cambia. Se cargan como secretos del servicio; nunca en el repositorio, en el Core ni en el chat.

## Comprobación cuando estén cargadas
Orden fijo: `System_TestSimulation` (con `SIMULATE=true` debe responder `true` y sin él `false`; si no, se para), disponibilidad, tarifa de alta, tarifa de renovación y saldo. Todo son consultas.

- Operador: `GET /cp/v1/domain-registrar/check?domain=<dominio de prueba>` y `GET /cp/v1/domain-registrar/balance` (permiso `margins:read`).
- Local: `node --import tsx scripts/railway/dinahosting-check.ts <dominio>` con las dos variables en el entorno.

## Formato: documentado y por confirmar
Documentado («DH Api Documentation»): POST de formulario a `https://dinahosting.com/special/api.php`, `command`, `responseType=Json`, autenticación Basic, `SIMULATE=true`, parámetros de `Domain_CheckForRegister`, `Billing_Price_Domain` y `Payment_Credit_*`, códigos de error.

**No documentado** (ni en el PDF ni en la web pública), por confirmar contra la cuenta:
1. Forma de la respuesta: confirmada en live (04/12) para las consultas (`responseCode`, `data`).
2. IVA: en live (04/12) las tarifas coinciden con la web pública **sin** IVA (con «Ver impuestos», ×1,21). Deducción, no documentación; confirmar con una factura.
3. Cómo se codifican listas y estructuras (`contacts`, `dnss`) en una petición de formulario.
4. Permisos concretos del usuario técnico (consultar, y para el alta posterior: error `2105`) y si las altas se pagan con saldo o bono.
5. `data` de `Payment_Credit_GetDetailed` (se leen `credit` y `bonos`, del ejemplo documentado).
6. `Domain_Status_Get` de un dominio ajeno, ocupado o libre: `2201` (confirmado en live 04/12).

Diagnóstico 04/12: simulación correcta; disponibilidad, tarifas y saldo responden; saldo y bonos a 0 (un alta fallaría por crédito). Permiso de compra sin comprobar.

La web de Dinahosting ofrece además una versión 1.0 del paquete PHP (no descargada).

## Resultados del alta
| Resultado | Códigos | Qué hacer |
|---|---|---|
| Éxito | 1000 | Confirmar el estado del dominio |
| Pendiente | 1001 | Esperar y consultar |
| Rechazado (no se ejecutó) | 2000–2005, 2100, 2101, 2104, 2105, 2200, 2201, 2303–2307, 2502, 2503, 3607, 3608, 3620, 3621 | Devolver el cobro si lo hubo |
| Incierto | 2302, 2400, 2500, 2501, cualquier otro, sin respuesta o ilegible | **Consultar primero** (`resolveUncertain`) |

`resolveUncertain`: `Domain_Status_Get`; si el dominio figura en la cuenta, no se reintenta. Si no es nuestro y `Domain_CheckForRegister` dice que sigue libre, se puede **proponer** un reintento a una persona. En cualquier otro caso, no se reintenta. El proveedor no documenta clave contra duplicados y `Billing_Buy_Domain` no devuelve identificador.

## Datos de contacto del titular
Según la documentación de `Billing_Buy_Domain` (v1.7):

| Dato | Detalle |
|---|---|
| Contactos | Titular (`registrant`), administrativo (`admin`), técnico (`tech`) y facturación (`billing`) |
| Organización | `OrganizationName` y `LegalForm` solo si el contacto es una organización; formas válidas con `User_Data_GetValidLegalForms` |
| Identificación | `RegistrantIdentification`, `AdminIdentification`, `TechIdentification`, `BillingIdentification`: obligatorias para validar `.es` |
| Fax | `*Fax`, opcional |
| Datos extra por extensión | `extraData`; estructura con `Billing_Help_DomainExtraData(action=create, tld)` |
| Requisitos de transferencia | `Billing_Transfer_GetRequirements` (no aplica al alta) |

Particularidades de **.es**:
- El contacto técnico debe ser persona física.
- Los contactos por defecto de la cuenta pueden no valer (`3620`): hay que enviar los del cliente.
- Después del alta, el titular no se puede cambiar (`3610`).

**.com, .net, .org:** la documentación no recoge requisitos propios.

Claves de cada contacto (ejemplo público de `Billing_Buy_Domain`, prefijos `Registrant`, `Admin`, `Tech`, `Billing`): `FirstName`, `LastName`, `OrganizationName`, `LegalForm`, `Address1`, `City`, `StateProvince`, `PostalCode`, `Country`, `Phone` (`+34.600000000`), `EmailAddress`, `Identification`, `Fax`.

La persona de contacto que rellena el comprador se usa como administrativo, técnico y de facturación.

## Decisiones comerciales pendientes
1. Precio de venta por extensión (`CP_DOMAIN_SALE_PRICES`).
2. Qué planes pueden comprar (hoy: las empresas de `CP_DOMAIN_PURCHASE_TENANTS`).
3. Devoluciones automáticas o a mano, y renovaciones.

## Correo profesional y traer mi dominio

Ambos **apagados** por defecto; desde el 05/12 están a la venta en production. Mismo cobro (cargo puntual), mismo permiso (`commerce:domain-register`) y misma pantalla («Configuración › Dominio propio»).

### Costes consultados en la cuenta reseller (04/12/2026, solo lectura)
Importes que devuelve la API; se asume sin IVA, como en dominios (sin factura que lo confirme).

| Concepto | Alta / traslado | Renovación anual |
|---|---|---|
| Correo (`Billing_Price_Hosting`, `hostingType=10`, 12 meses) | 15,00 € (la web lo anuncia como promoción) | 30,00 € |
| Traslado .es | 4,70 € | 14,00 € |
| Traslado .com | 10,89 € | 17,49 € |
| Traslado .net | 12,14 € | 15,99 € |
| Traslado .org | 11,10 € | 16,49 € |

Plan «Hosting Correo» (web pública, 04/12): **10 cuentas, 50 GB**, transferencia ilimitada. No consta por API (05/12: la ayuda de la API no describe el plan y la cuenta no tiene alojamientos que consultar); confirmar con el primer alta. Por decisión de Dirección (05/12) se anuncian igualmente en el banner y en «Qué incluye»; comprobarlo con la primera alta real.

**Aceptación de condiciones** (migración CRM `0058_domain_service_terms`): las compone el servidor (`server/commerce/domainTerms.ts`) y cada pedido de correo o traslado guarda versión, texto completo y fecha antes de iniciar el pago. Con una versión distinta de la vigente no se crea el pedido (`terms_changed`). Se recuperan en el propio pedido del panel y en la lista de operador (`acceptance`). Las condiciones generales se guardan por su enlace, no su texto.

**Buzón gratuito con el dominio:** la web dice que el dominio incluye «una cuenta de correo», sin publicar capacidad ni si se gestiona por API. **No se ofrece en el panel** hasta confirmarlo con Dinahosting.

**Requisitos de traslado** (`Billing_Transfer_GetRequirements`): las cuatro extensiones exigen datos del titular. Código de autorización del proveedor actual; `.es` se aprueba además en Red.es, el resto por correo al titular.

### Configuración (controlplane)
| Variable | Contenido |
|---|---|
| `CP_DOMAIN_MAIL_MODE` / `CP_DOMAIN_TRANSFER_MODE` | `simulated` o `real`; sin ella, apagado |
| `CP_DOMAIN_SERVICES_TENANTS` | Empresas o `*` |
| `CP_DOMAIN_MAIL_PRICE` | `{"first":N,"renew":N}` céntimos sin IVA; por debajo de 1500/3000 no se vende |
| `CP_DOMAIN_TRANSFER_PRICES` | `{"es":{"first":N,"renew":N},…}` |

`real` exige además Stripe en live, `CP_DOMAIN_AUTORENEW_CHECKED=1` y la migración `0056_domain_services`.

### Recorridos
- **Correo:** precio y MX actuales → pago → alta (una vez) → autorrenovación apagada → propuesta de MX → confirmación → buzones. Solo se cambian registros MX, primero añadiendo y después borrando; fuera de la zona de Dinahosting se muestran para ponerlos a mano.
- **Traslado:** requisitos, DNS actuales y precio → titular → pago → orden con los servidores DNS leídos en ese momento (si no se leen, no se envía) → código (se envía y no se guarda) → estados del registrador → activo: caducidad real, autorrenovación apagada y alta en `domain_orders`, que ya avisa y cobra la renovación.
- Rechazo → devolución pendiente (manual). Respuesta dudosa o proceso interrumpido → revisión, solo consultas.

- **Dominios ya nuestros:** un traslado de un dominio que figura en la cuenta (`Services_GetDomains`), comprado o no en Elephant, se rechaza antes del pago (`already_ours`). Si la lista no responde o no se entiende, no se ofrece el traslado.
- **Condiciones:** se muestran junto a la casilla de aceptación (`Conditions` en `DomainServices.tsx`) y enlazan las generales publicadas. Si cambia el recorrido, la renovación o el trato de un fallo, hay que actualizarlas.
- La capacidad del plan de correo no se anuncia hasta que Dinahosting la confirme.

### Renovación del correo
Avisos a 30 y 15 días con la fecha límite, pago desde el panel hasta las 23:59 (Madrid) de 3 días antes y, confirmado el pago, `Billing_Renew_Hosting` enviado **una sola vez**. Rechazada → devolución pendiente; sin respuesta clara o proceso interrumpido → revisión, que resuelve el operador (`POST /cp/v1/mail-renewals/:id/renewed` o `/not-renewed`). Pasado el plazo, soporte y reapertura del operador. Funciona **aunque las ventas estén apagadas**. La nueva caducidad es la anterior más un año: la API no la devuelve, el operador la comprueba.

### Sin confirmar hasta la primera operación autorizada
1. Codificación de `contacts[...]` y `dnss[...]` en el formulario.
2. Forma de las respuestas de `Hosting_GetMailInfo`, `Domain_Zone_GetTypeMX`, `Hosting_Email_Account_GetAll`, `Services_GetHostings` y `Domain_GetExpirationDate`. Si no se reconocen: sin cambios de DNS y sin dar nada por hecho.
3. Si `Billing_Buy_Hosting` modifica por sí solo la zona DNS de un dominio de la cuenta. Tras cada alta real se avisa al operador para comprobar los registros de la web.
4. Si `Billing_Transfer_Domain` cambia los DNS pese a enviar los actuales, y cómo se devuelve el saldo de un traslado fallido.

### Límites
- No hay borrado de buzones ni cambio de contraseña.
- SPF, DKIM y DMARC no se tocan.
- La devolución del dinero es manual en Stripe.

## Centro de dominios del CRM

API del plano de control `/cp/v1/domain-center/*` (`margins:read`; acciones también `billing:write`), migración `0057_domain_center`. Las vistas se calculan desde los pedidos y servicios originales (`domain_orders`, `domain_renewals`, `domain_services`, facturación y registro de dominios conectados); solo se guardan el umbral, la última foto del registrador, la marca de inicio de avisos y quién resolvió cada incidencia.

- **Conciliación:** al arrancar y cada 6 horas, solo consultas (saldo, `Services_GetDomains`, `Billing_Autorenew_GetAll`). Si el proveedor no responde se conserva el último dato y se anota el fallo. La caducidad real se escribe en el pedido cuando coincide (±2 días) con la estimada; si difiere más, va a la cola.
- **Cobro:** el estado del pago sale de la factura del cargo (la que marca el webhook firmado de Stripe); no se consulta Stripe aparte.
- **Saldo:** el registrador descuenta su tarifa **más IVA** (primera alta real: 11,99 → 14,51). Se comprueba antes de abrir el pago; pagado sin saldo, el pedido espera y se tramita al recargar, sin volver a cobrar.
- **Avisos** (`admin.domain_registered|attention|balance_low|expiring`, destinatarios de Administración configurables en el CRM): apagados salvo `CP_DOMAIN_CENTER_ALERTS=1`; solo lo ocurrido desde que se encienden. Al encenderlos sustituyen a los avisos sueltos de dominios.
- **Margen** mostrado: venta sin IVA − coste del registrador sin IVA, antes de comisiones.

## «Conectar a mi web» con DNS automático

Apagado salvo `CP_DOMAIN_AUTO_DNS=1` (controlplane, con las credenciales de Dinahosting) y los nombres autorizados en `CP_DOMAIN_AUTO_DNS_HOSTS` (separados por comas, o `*`; vacío, ninguno).

- Si al sustituir una web no entra el registro nuevo, se restauran los anteriores. Un fallo posterior (certificado o HTTPS) no deshace nada solo: lo revierte un operador.

- **Alcance:** solo subdominios (`www`) de un dominio que **esa empresa** registró aquí (pedido real `registered`). La cuenta del registrador es común: nada se decide por estar el dominio en ella.
- La zona debe ser **autoritativa** en Dinahosting (todos sus servidores de nombres suyos); si no, instrucciones manuales. El permiso de escritura se comprueba al escribir: si falla, manual.
- Crea el TXT de titularidad (`_elephant-verify.www`), el CNAME de Railway y su TXT de verificación. No toca MX, SPF ni la raíz.
- Si `www` ya apunta a otra web, no se sustituye: la empresa debe confirmarlo (se borran solo A, AAAA o CNAME de ese nombre).
- El dominio **solo figura conectado cuando la comprobación HTTPS responde** (sin cambios respecto al flujo manual).
- Un registro pedido no se vuelve a pedir en una hora. Si falla, se muestran los datos para ponerlo a mano.

Sin confirmar hasta la primera conexión real: que `Domain_Zone_AddTypeCname` admita un destino externo (la documentación menciona un registro A previo «en este dominio»), la forma exacta del nombre relativo y el borrado de registros preexistentes. Desconectar el dominio no borra los registros.
