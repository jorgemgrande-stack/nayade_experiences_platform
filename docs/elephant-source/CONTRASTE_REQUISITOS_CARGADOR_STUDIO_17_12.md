# Contraste de «Requisitos de integración del cargador» (Studio) con #1435 y el parche separado (17/12)

Documento de Studio: `entrega_fidelidad/REQUISITOS-INTEGRACION-CARGADOR-PARA-WEB.md`. No se ha tocado ninguna rama de Studio. «Parche» = `PROPUESTA-cargador-tras-1440.patch`, que no se aplica hasta que entre #1440.

| Requisito de Studio | Estado en #1435 / parche | Qué falta o diferencia |
|---|---|---|
| §1 `blockStates` aditivo en la respuesta de página | Cumplido en #1421/#1435 (`getTenantPage`; un fallo nunca rompe la página; no se añade si no hay bloques dinámicos) | El documento dice «mapa»; lo que lee #1438 y lo que sale es una **lista** `[{blockId, state, count?}]` con `ready/empty/unavailable`. Conviene corregir la redacción |
| §1 estado desconocido = sin dato | El servidor solo emite los tres estados del contrato; el lector de #1438 descarta lo ilegible | — |
| §1 idioma efectivo | Cumplido (idioma de la petición con su respaldo; nunca el idioma HTML) | — |
| §1 sin mezclar empresas | Cumplido: el estado se calcula por petición con la empresa de la petición; no hay caché de estados | — |
| §2 misma consulta del bloque Productos (`categorySlug` antes del límite, 50, `includeSoldOut`, `slugs` máx. 12) | **Solo con el parche**, y solo tras #1440. #1435 sin parche filtra la categoría después del límite (H-13) | Aplicar el parche al entrar #1440. Probado: 12/12 de paridad DE/ES y `catalogGrande` 5/5 con 65 productos |
| §3 referencia plana `priceRefPlan/Tariff/V` | Ahora cumplido: `readFlatPriceRef` lee los tres campos (ausente = sin enlace; ilegible = roto = `unavailable`, nunca «sin referencia») | Antes #1435 usaba un objeto `{v, plan, tariff}`; el lector plano lo convierte |
| §3 clave de plan | Alineada con `PLAN_KEY` de Studio (`/^[a-z0-9][a-z0-9_-]{0,63}$/`, antes admitía punto y 59 caracteres). Las claves reales del catálogo no tienen punto y miden 28 como máximo | — |
| §3 seis estados | Iguales | — |
| §3 `on_request` sin destino de contratación | Cumplido (`contract: disabled`, solo aviso) | — |
| §3 textos de estado | es y de de «Consultar precio» y «Preis auf Anfrage» coinciden; alineados en inglés («Price on request») y alemán («Demnächst verfügbar») | **Diferencias abiertas:** `retired` y `unavailable` son «No disponible» en Studio, y en #1435 no muestran nada por defecto (decisión B); periodos «/ mes» frente a «/mes» e IVA «+ IVA» frente a «IVA no incluido». Hay dos tablas de textos: conviene una sola fuente |
| §3 solo `available` contrata; revalidación en servidor | `contract` solo se abre con `available`; la revalidación de Checkout existe apagada y sin cablear | Cablearla es decisión F y toca la ventana de Stripe: no se hace |
| §3 ruta/nombre de la fuente y TTL | **Falta darlos.** Nombre: `catalogo-planes`. Lectura con revalidación de versión en cada lectura (ventana 0) si hay sonda; sin sonda, TTL de 30 s | No hay ruta pública cablea­da ni descriptor registrado (decisión A/F); la sonda real está propuesta, sin implementar |
| §4 concesión `catalogo-planes` desde el CRM | La política simulada de mínimo privilegio existe; no hay concesión real | Depende de A; no se concede nada |
| §4 validación previa a publicar con plan retirado | No implementada (es de Studio) | — |

**Requisitos que faltan, en resumen:** (1) aplicar el parche tras #1440; (2) ruta pública de la fuente y su TTL definitivo, una vez decidida F; (3) texto único de estados y periodos entre cliente y servidor, y decidir si `retired`/`unavailable` muestran «No disponible» o nada; (4) concesión real desde el CRM.
