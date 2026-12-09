# Tablas del administrador: formato común

Patrón único para las tablas del panel de las empresas (solo `html[data-admin-panel]`). Usa variables de cada empresa
(`--primary`, `--muted`, `--border`), así que respeta su tema en claro y oscuro (en Quantum, el dorado de marca).

## Piezas

| Pieza | Dónde | Qué hace |
|---|---|---|
| Bloque «TABLAS DEL PANEL» | `client/src/index.css` | Cabecera tintada, separadores finos, hover, fila seleccionada, foco de teclado y cifras tabulares en **todas** las tablas del panel, también las de `<table>` directo |
| `PanelDataList` | `components/admin/PanelUi.tsx` | Tabla en escritorio y tarjetas en móvil (`mobile: body / footer / amount`) |
| `PanelCellMain` | idem | Dato principal en negrita; secundario debajo en tono suave; cortado con «…» y `title` |
| `PanelRowActions` | idem | Acción habitual visible, rápidas con icono (nombre accesible) y el resto en «⋯» |
| `StatusBadge` + `lib/panelTones.ts` | idem | Verde publicado/completado, ámbar pendiente o cambios sin publicar, rojo error; texto + icono |
| `CrmTable` | `pages/admin/crm/shared/ui/CrmUi.tsx` | Oportunidades, Presupuestos y listados del CRM; hereda cabecera y hover comunes |
| `useTablasApiladas` | `components/admin/useTablasApiladas.ts` + `index.css` | Tabla que no cabe: en móvil, una ficha «columna: valor» por fila; en escritorio, menos relleno y cabeceras partidas y, si no basta, celdas partidas. Las rejillas (planning, cupo por día) se excluyen con `data-matriz` |

## Criterio de cierre (aprobado el 08/12/2026)

Cada pantalla o diálogo con tabla se prueba con filas: respeta el ancho disponible, el contraste y la jerarquía visual
del administrador; si tiene acciones por fila, la principal es clara y todas tienen un nombre accesible propio. Se usa
el componente común donde haga falta para cumplirlo; no es obligatorio migrar una tabla que ya cumple.

## Estado (09/12/2026, cierre de la tanda 13)

**146 vistas de tabla del panel, las 146 probadas con filas a 1440 px (claro) y 390 px (oscuro).** Se midió ancho,
nombres de las acciones, foco de teclado, filas pulsables sin teclado y contraste. En 145 lo comprobó el medidor
automático; la lista de llamadas del Agente de voz en móvil son tarjetas que el medidor no cuenta y se revisó en
captura. La jerarquía visual no la juzga el medidor: se revisó en capturas de lo tocado, no de todo.

Todo en local, con una empresa de pruebas. Nada de esto prueba datos reales de producción.

### Vistas con datos ficticios en la base local (119)

Todas las de la tabla siguiente salvo las que aparecen en «Vistas con respuestas simuladas».

| Módulo | Pantallas |
|---|---|
| Clientes y ventas | Clientes, Oportunidades, Presupuestos, Propuestas, Pedidos (reservas, facturas, anulaciones, cobros, bonos), Pedidos de la tienda, Descuentos y códigos, detalle de presupuesto, abono, importar clientes, Newsletter e importación |
| Economía | Control diario, Resumen, Transacciones, Informes, Gastos, Recurrentes, Cuenta de resultados, Caja y cierres, Contabilidad general (diario, mayor, sumas y saldos, plan), Movimientos bancarios, TPV (operaciones, remesas, conciliación), Liquidaciones, Proveedores |
| Gestoría | Resumen, IVA, laboral, sociedades, expedientes |
| RR. HH. | Empleados, ficha (nóminas, documentos), Fichajes, Nóminas, remesas y detalle, Bonus, Fiscal, Vacaciones |
| Hotel y SPA | Informes, huéspedes, planning, restricciones |
| Marketing y web | SEO, Anuncios, Páginas, Redirecciones, Idiomas, Multimedia, Plataformas |
| Operaciones y redes | Reservas, Formación, Fidelización (monederos), Comunidades, Multicanal, Travel, Care, Partners (liquidaciones), Inventario, Packs |
| Contratos y atención | Contratos y su detalle, Seguimiento (historial, auditoría de correo), Agente de voz, WhatsApp |
| TPV | Informes, resumen del día, operadores de caja, TPV Advanced (auditoría, informes, sesión y arqueo) |
| Ajustes y suscripción | Usuarios, Sedes, Numeración y su historial, Consumo, límites de la suscripción |

### Vistas con respuestas simuladas (27)

La respuesta del servidor se sustituyó en el navegador porque en local no se puede producir el estado. Prueban la
presentación de la tabla; **no** prueban la consulta ni sus datos.

| Módulo | Vistas |
|---|---|
| Suscripción | Centro de facturación, comparativa de planes, condiciones a medida, contratación |
| Configuración | Registro de cambios (solo existe en instalaciones heredadas) |
| Automatizaciones | Prueba de una regla, historial |
| Seguimiento comercial | Panel, abiertos, pausados, registro de la cola |
| Clientes y ventas | Cuotas próximas del panorama |
| Hotel | Reservas, folio |
| Formación | Pedidos pendientes, presupuestos pendientes, devoluciones parciales |
| Economía | Vista previa de liquidación, accesos de gestoría |
| Partners | Leads y reservas del partner |
| Otros | Fidelización (resumen), GEO, Sesiones recurrentes, TPV (anulaciones y cierres), Travel (operaciones) |

### Búsqueda, filtros, ordenación y paginación

- Búsqueda, filtros y ordenación se ejercitaron en las listas que los tienen; no se vio ninguna que dejara de responder.
- **Paginación: 25 listados**, con 128 a 256 filas ficticias, a 1440 y 390 px: pasar de página y volver.
  - En el servidor (21): Movimientos bancarios, remesas y operaciones TPV, Caja (movimientos), Gastos, Libro diario,
    Transacciones, Newsletter, Oportunidades, Presupuestos, Pedidos, Facturas, Anulaciones, Clientes, Propuestas, Correo
    entrante, cola de envíos, Agente de voz, Cupones, historial de Inventario y Reseñas.
  - En el navegador (4): cierres de Caja, operaciones y caja del Control diario, Productos.
  - Con selector de tamaño (12): se cambió a 25 y a 100, también estando en la página 2, y vuelve a la primera. Son los
    de Economía, Productos y Newsletter. Los otros 13 no ofrecen cambiar el tamaño.

Quedan fuera del inventario los portales de empleado, gestoría y proveedor, las páginas públicas de propuesta y
presupuesto, dos tablas de exportación imprimible, la tabla oculta de un gráfico de Inicio y dos tablas que no se
pueden abrir (`crm/CancellationsManager.tsx`, sin importadores, y el modo incrustado de `ProposalsManager`).

### Desviaciones conocidas

- Planning de hotel y cupo de Multicanal se desplazan en horizontal a propósito (la columna es el día).
- Los diálogos con `max-w-xl`…`max-w-7xl` ya no se quedan en 512 px (#1262); ver «Noche del 09/12».
- Clientes: dos fichas con el mismo nombre dan acciones con el mismo nombre; el correo de la fila las distingue. Lo mismo
  con dos gastos o movimientos de caja idénticos en concepto, fecha e importe, y con ficheros homónimos en Multimedia.

## Corregido en la tanda 8 (08/12/2026)

- Liquidaciones: el periodo usa el formato de fecha del idioma, en la lista y en el detalle.
- Movimientos bancarios: sin el campo «Movimiento» en el CSV se muestra «Más datos» o «Sin concepto en el extracto».
- Ancho: ajuste automático de las tablas que no caben, hueco fijo para la barra de desplazamiento (todas las pantallas
  acaban en el mismo borde, haya barra o no, y no se mueven al abrir menús o diálogos), pestañas con desplazamiento
  propio y varios desbordes de página en móvil.
- Nombres accesibles distintos por fila en las acciones, y etiquetas en filtros y campos sin nombre.
- Contraste: botones y distintivos del mismo tono que su fondo, grises muy tenues y texto blanco sobre tonos claros.
- Nóminas: las tarjetas de totales ya no cortan los importes a 1280 px.

Capturas locales en `capturas/tablas-t8/`.

## Corregido en la tanda 9 (08/12/2026)

- Borrar temporadas de Hotel, categorías y plantillas de SPA pide confirmación con el diálogo del panel y nombra el
  elemento (#1244). Probado a 1440 y 390 px contra la base: Cancelar y Esc conservan las filas; Eliminar quita solo la
  elegida.
- Contraste de los distintivos teñidos y del botón principal al pasar el ratón en oscuro, en `index.css` (#1245).
  Medido con la marca que producía el fallo (`#d0161c` en claro, `#ff3035` en oscuro): los casos que daban entre 4,17 y
  4,44 quedan en 4,83 o más; los distintivos en oscuro ya daban 4,79 o más. El selector de aplazamientos no se pudo
  reproducir (mide 5,42).
- TPV (#1246): la fila de operador ya no saca «Quitar» de la tarjeta a 1280 px, y «Quitar», «Añadir»,
  «Activar/Desactivar» y «Corregir» dicen sobre qué actúan.
- TPV probado con cajas, ventas, turnos y arqueos ficticios: añadir, cambiar permiso y quitar operador (verificado en
  la base), corrección de turno y estados de caja abierta y cerrada, en escritorio y móvil.

## Corregido en la tanda 10 (08/12/2026)

- **Último operador de caja** (#1248): el servidor no deja sin operadores una caja que los tiene, tampoco con dos bajas a
  la vez. Las bajas permitidas piden confirmación. Las cajas sin operadores siguen compartidas.
- **Hotel › Temporadas de precio** (#1249): se ven las fechas y se retira el multiplicador, que no tenía columna ni
  intervenía en el precio. Las cotizaciones no cambian.

## Corregido en la tanda 11 (08/12/2026)

- **TPV Advanced** (#1251): arqueos, turnos y entregas respetan los operadores asignados a la caja, no se declara una
  entrega a quien no podría recibirla y el panel muestra el motivo del rechazo.
- **Operadores de caja** (#1252): cada alta, cambio de permiso y baja es de una sola persona; una pantalla desactualizada
  ya no repone a nadie. Las tres operaciones quedan vetadas a las sesiones de soporte delegado.

## Corregido en la tanda 12 (08/12/2026)

- **Autorizaciones especiales de TPV Advanced** (#1254): pedir, aprobar, denegar, retirar y aplicar exigen el permiso
  de la acción y el acceso vigente a la caja de la solicitud. Listado y detalle enseñan las propias siempre y las ajenas
  solo con acceso a su caja. El panel muestra el motivo del rechazo.

### Bajas de operadores hechas con soporte delegado: sin comprobar

- **Periodo a revisar:** de la publicación de la #1248 (08/12, 17:49 UTC) a la de la #1252 (08/12, 19:19 UTC).
- **No se ha consultado el registro:** solo se ve en el historial de cada empresa en el CRM central y no había sesión de
  operador. No consta ni que hubiera bajas ni que no las hubiera.
- **Cómo cerrarlo:** en ese periodo, buscar eventos `support.*` con el recurso `tpv.removeRegisterOperator`. El código
  trata `tenant_events` como auditoría que no se borra, así que la consulta puede hacerse más adelante.

## Corregido en la tanda 13 (09/12/2026)

- **Móvil:** una tabla apilada con controles en la cabecera la deja a la vista; antes la ordenación de Newsletter y el
  «marcar todo» de Fiscal no se podían usar. Sin desborde en devoluciones parciales de Formación, ficha de Partners y
  líneas y desglose de un pack.
- **Escritorio:** el historial de numeración, el registro de cambios de Configuración y las líneas de un pack ya no cortan
  la última columna.
- **Nombres accesibles por fila:** facturas de la suscripción, Multimedia en lista, Sesiones recurrentes, Seguimiento
  comercial, cola de envíos, Formación, Mayor y Sumas y saldos en móvil, Gastos, Caja y Pedidos.
- **Contraste:** cuotas próximas del panorama y datos de contacto al importar clientes.

## Hallazgos abiertos

Resueltos en la noche del 09/12 (ver «Noche del 09/12» más abajo): presupuestos repetidos (#1259), filtro de la cola por
nombre de plantilla (#1261), devoluciones y anulaciones del TPV por caja (#1260), «conversaciones» (#1261) y el ancho de
los diálogos (#1262).

- **Oportunidades y pedidos repetidos con dos fichas de cliente:** el mismo defecto que en Presupuestos. Corrección
  preparada en la PR #1263 (borrador, sin fusionar: queda fuera de lo pedido). Sin comprobar si ocurre en alguna empresa.
- **Operadores de caja:** una caja restringida no puede volver a ser compartida desde el panel. Pendiente de decisión.
- **Hotel:** el panel no tiene pantalla para las tarifas por temporada, así que una temporada no cambia precios.
- **Foco al cerrar un diálogo:** en «Nuevo cliente», «Nueva oportunidad» y «Nuevo presupuesto», Esc o Cancelar dejan el foco
  en el `body` y no en el botón que lo abrió (igual en la base). Sin corregir.
- **`publicRoutes.test.ts` y `cajaContrasteOscuro.test.ts`:** fallan igual sobre la base anterior a la tanda 13
  (`7a3a31a2`) y **no los ejecuta ningún paso de CI**. El primero compara las rutas de `App.tsx` con la lista del servidor
  (`/:locale/blog`); el segundo espera un gris por debajo de 4,5:1 y mide 5,05. Pendientes de revisar por quien los mantiene.

## Quantum (production, solo lectura)

08/12, sobre `c5b145a0`, antes de publicar la tanda 8, con ventana de 1699 px:

| Pantalla | Bordes | Desplazamiento horizontal |
|---|---|---|
| Oportunidades | tabla 281–1655 | no |
| Redirecciones | tabla 280–1655 | no |
| Clientes | tabla 280–1665 | no |
| Pedidos de la tienda | contenedor 280–1665 (sin filas) | no |
| Todos los pedidos | contenedor 280–1655 (sin filas) | no |
| Gastos | contenedor 280–1665 (sin filas) | no |

La diferencia de 10 px era la barra de desplazamiento, presente solo en las pantallas largas.

Después de publicar la tanda 8 (#1242, `a24c1ab3` servido en controlplane, core y core-gateway), con la misma ventana:
Oportunidades (tabla 281–1655), Redirecciones y Clientes (tabla 280–1655), Pedidos de la tienda, Todos los pedidos y
Gastos (contenedor 280–1655). Los seis acaban en el mismo borde, haya barra de desplazamiento o no, sin desplazamiento
horizontal.

Después de publicar la tanda 13 (#1257, `e6599738` servido en controlplane, core y core-gateway; suite completa en
verde sobre ese commit), el 09/12, solo lectura:

| Pantalla | Comprobado con datos reales |
|---|---|
| Newsletter › Suscriptores, 390 px | 25 filas apiladas, los 6 controles de ordenación visibles, sin desborde |
| Numeración › Historial, 1440 px | 12 filas, sin recorte |
| Suscripción, 1440 px | cada «Descargar PDF» lleva el número de su factura |
| Multimedia en lista, 1440 px | 108 filas, cada acción lleva el nombre del fichero; se repiten cuando hay ficheros homónimos (72 nombres distintos) |

## Pendiente por acceso

Hace falta una sesión de administrador en una empresa que ya tenga el módulo contratado; no se cambia el plan de
Quantum ni de ninguna otra para comprobarlo.

- **Empleados (RR. HH.):** confirmar con `estado` el commit servido, comparar sus bordes con Oportunidades a 1699 px,
  comprobar 390 px sin desborde y que la acción de cada fila se llame «Ver: <nombre>».
- **Movimientos bancarios y Operaciones TPV:** paginador y concepto alternativo con extractos reales.
- **TPV Advanced:** repetir en producción con una caja real (en local, comprobado).
- **Inventario:** menú ⋯ con filas reales.
- **Pedidos de la tienda, Todos los pedidos y Gastos:** bordes de la tabla con filas (en Quantum están vacías).
- **Las 27 vistas con respuestas simuladas:** repetirlas con datos reales según aparezcan empresas en ese estado.

## Noche del 09/12 (presupuestos, TPV y remates)

| PR | Qué | SHA servido |
|---|---|---|
| #1259 | Presupuestos: una fila por presupuesto aunque la oportunidad tenga dos fichas; total, páginas y orden estable | 6c62a565 |
| #1260 | Devoluciones y anulaciones del TPV: además del permiso, acceso vigente a la caja (sede y operadores); listado, decisión y petición | c83b4482 |
| #1261 | Cola de envíos: filtro por nombre, categoría o clave; Multimedia con acciones distinguibles; «conversaciones» | 5402aa0b |
| #1262 | Diálogos: `max-w-xl`…`7xl` se aplican desde `sm` | c6e186c7 |
| #1263 | Oportunidades y pedidos con dos fichas (borrador, sin fusionar) | — |

**Datos ficticios (MySQL local) y pruebas.** Presupuestos: 25 con una oportunidad de dos fichas (sin el cambio contaba 27).
TPV: operador sin permiso, asignación retirada con la solicitud pendiente, administración, caja compartida y otra sede;
cada denegación deja intactos solicitud, venta, pagos, movimientos y sesión. Cola: nombre, categoría y clave, acentos,
comodines, total y páginas del filtro. Panel del TPV con datos reales (1280 y 390 px): la persona asignada sin permiso
ve su solicitud con «Pendiente de que la autorice un supervisor.»; la administración ve «Autorizar: ticket …». El aviso de
denegación se comprobó con una **respuesta simulada** que lleva el texto real del servidor.

**Diálogos revisados (1440 y 390 px, datos ficticios, base frente a rama):** Nuevo cliente 512→672, Nueva oportunidad
512→576, Nuevo presupuesto 512→672, Importar clientes (estado inicial) 512→768; 348 px a 390. Sin desborde horizontal,
scroll interno, último botón visible, Esc cierra. **Sin revisar uno a uno** los otros ~62 de la lista de abajo (heredan el
cambio): ClientFormDialog… (CRM), EditionsPanel, LegoPacksManager, ProductTranslationsPanel, SimpleTranslationsPanel,
Loyalty, Campanas, PlatformsManager, BillingCenter, PlanContractSection, DiscountCodesManager, GuestsDialog, HotelGuests,
SettlementsManager, SuppliersManager, TpvScreen, CalendarView, CommunityDetail, DocumentNumbersAdmin y el resto de
`DialogContent` con `max-w-xl`…`7xl`. La vista previa de «Importar clientes» con fichero no se alcanzó en local.

**Vistas simuladas (27) — qué cambió.** Con datos reales en MySQL se comprobó la **cola de envíos** (59 envíos, 49 del
registro, 2 pausados): nombre de plantilla y clave, acción «Cancelar: correo · plantilla», sin desborde a 1440 px.
Impedimentos concretos para el resto: *Suscripción* (centro de facturación, comparativa, condiciones, contratación) —
el Core pide planes, facturas y compras al plano de control por HTTP (`CP_COMMERCE_URL`) y en local no existe uno con
suscripciones; hace falta un plano de control de prueba con catálogo y facturas ficticias. *Configuración › Registro de
cambios* — solo en instalaciones heredadas (modo de empresa única). *RR. HH.* — Quantum no lo tiene y el entorno local
de la tanda no lo contrata. *TPV Advanced* — en local ya se comprobó con caja; falta una real. Sin intentar: Hotel
(reservas, folio), Formación, Partners, Travel, Fidelización, GEO y sesiones recurrentes.

**Sin hacer.** Historial de bajas de operadores por soporte delegado del 08/12 (18:49–20:19 hora peninsular): no hay sesión
de operador en el CRM central en este equipo (solo una pestaña de Quantum) y no se inicia sesión por la persona usuaria.
