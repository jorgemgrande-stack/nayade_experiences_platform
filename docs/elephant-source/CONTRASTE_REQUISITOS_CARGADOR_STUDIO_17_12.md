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

## Actualización: decisión de integración (17/12 noche)

**Decisión:** `retired` y `unavailable` dicen «No disponible» (es), «Nicht verfügbar» (de) y «Not available» (en) por defecto. En el inspector se distinguen: *retirado* = el catálogo está sano y el plan ya no se ofrece; *sin datos fiables* = fallo del catálogo, importe no válido o referencia ilegible (`PriceView.diagnostic` y `diagnosticLabel`). La alternativa que configure la empresa por estado e idioma manda sobre el texto de serie; un texto vacío vuelve al de serie. Nunca se pinta el precio manual de un plan enlazado, ni se abre la contratación sin una tarifa válida; un plan enlazado sin respuesta del catálogo también dice «No disponible» (como el error del cliente de Studio). Sin referencia nada cambia.

**Textos y periodos alineados con Studio (#1442):** periodos «/ mes», «/ año», «/ Monat», «/ Jahr», «/ month», «/ year»; IVA «+ IVA», «zzgl. MwSt.», «+ VAT» y «IVA incluido», «inkl. MwSt.», «VAT included». Los textos manuales de un bloque sin referencia (p. ej. «IVA no incluido» del borrador de Portada) no cambian.

**Paridad medida con el cliente de Studio.** Se llevó la proyección que enviaría el servidor (`toPublicProjection`: solo estado, importe, moneda e IVA) a la función de vista de Studio (`linkedPriceView` de #1442) y se comparó con `priceView` en los tres idiomas, las dos tarifas y todos los estados (precio, periodo, nota de IVA, texto de estado y contratación). **Resultado: idénticos salvo el formato de los importes redondos**: Studio pinta «29,00 €» (alemán igual, inglés «€29.00») y la web actual y `priceView` «29 €» («€29»). Con céntimos reales (279,50 €) coinciden. Hace falta un ajuste de una línea en Studio (sin decimales cuando el importe es entero) para conservar la fidelidad con la web actual y con el borrador de Portada («29 €»). Esa prueba de paridad se hizo con un fichero temporal ya retirado: no depende del código de Studio en el repositorio.

**No verificado:** el renderizado en navegador de un plan enlazado y su vista previa en QA. Requiere la rama de Studio con el inspector (#1442) más una ruta pública de la fuente, que no existe ni se cablea hasta decidir F; la comprobación es por función, no por pantalla.

**Contrato del descriptor `catalogo-planes`:** preparado en `planCatalogDescriptor.ts` y sin registrar (`SOURCE_DESCRIPTORS` sigue vacía): clave `catalogo-planes`, acceso por concesión, sin borradores, propietaria la plataforma, estado `provisional` (no admite concesiones) hasta que Dirección lo autorice. Colecciones `planes` y `tarifas`; públicos: identidad, estado y tarifa; solo con concesión que los nombre: límites e inclusiones del plan y versión del catálogo; ningún campo interno. Pruebas en aislamiento (8): coincidencia con la fuente real, ausencia de campos internos, revocación en dos réplicas con caché caliente, aislamiento entre empresas y colecciones, retirada visible por la sonda sin esperar al TTL, cierre seguro con la fuente caída y recuperación, invalidación y TTL. No se ha creado ninguna concesión real.
