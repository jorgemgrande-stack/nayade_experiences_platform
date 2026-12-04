# Dominios con Dinahosting (cuenta reseller central)

## Estado: primera entrega, solo consultas
| Pieza | Estado |
|---|---|
| Búsqueda en Configuración › Dominio propio (**solo disponibilidad**; sin tarifas) | Implementada |
| Saldo y comprobación de credenciales (equipo operador, API del plano de control) | Implementada, sin pantalla en el CRM |
| Compra, renovación, cambios de DNS o contactos | **No existe ningún comando** en el cliente |

Pasarela de las peticiones: panel → Core (`domains.search`) → plano de control (`/cp/v1/commerce/tenants/:id/domain-search`) → Dinahosting. Solo el plano de control tiene las credenciales.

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

## Alta (preparada, sin implementar)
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

La lista completa de claves de cada contacto (nombre, dirección, país, teléfono, correo…) **no está en el PDF** (remite a un ejemplo de la web). Se obtendrá con las credenciales: `Domain_Contacts_GetAll` de un dominio de la cuenta, `System_MethodHelp` y `Billing_Help_DomainExtraData`. Esos comandos no están todavía en la lista permitida del cliente.

## Decisiones comerciales pendientes
1. Precio de venta y margen por extensión (se configurará en Big Elephant).
2. Qué precio de venta verá la empresa (hoy no ve ninguno: las tarifas del proveedor son de administración interna).
3. Qué planes pueden buscar y comprar (hoy: cualquier administrador de empresa, 15 búsquedas cada 10 minutos).
4. IVA y facturación del dominio.
