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

## Estado (08/12/2026)

Comprobado en local con una empresa de pruebas y datos ficticios, a 1440 px (oscuro), 390 px (oscuro) y 1280 px (claro):
191 rutas y sus pestañas (314, 294 y 314 medidas), con un medidor automático de desplazamiento horizontal, nombres de
controles repetidos o vacíos y contraste. El medidor no juzga la jerarquía visual; esa se revisó mirando capturas de
las pantallas tocadas, no de todas.

### Verificado con filas

| Módulo | Pantallas |
|---|---|
| Clientes y ventas | Clientes, Oportunidades, Presupuestos, Propuestas, Pedidos (reservas, facturas, anulaciones, cobros, bonos), Pedidos de la tienda, Descuentos y cupones, Códigos de descuento |
| Economía | Control diario (caja), Resumen, Transacciones, Informes, Gastos y sus catálogos, Recurrentes, Cuenta de resultados, Caja y cierres, Contabilidad general (plan de cuentas), Movimientos bancarios e importaciones, Operaciones, remesas y conciliación TPV, Liquidaciones, Proveedores |
| Gestoría | Resumen, IVA, laboral, sociedades, expedientes |
| RR. HH. | Empleados, ficha (nóminas, documentos), Fichajes, Nóminas, remesas y su detalle, Bonus, Fiscal, Vacaciones |
| Hotel y SPA | Reservas, informes, huéspedes, planning |
| Marketing y web | Newsletter e importaciones, SEO (palabras clave, Search Console), Anuncios, Páginas, Redirecciones, Idiomas |
| Operaciones y redes | Reservas, Formación, Fidelización, Comunidades (miembros), Multicanal, Travel (expedientes, operaciones, proveedores, márgenes, informes), informes de Care, Partners y sus liquidaciones |
| TPV | Informes, TPV Advanced (auditoría, informes y sesión de caja), operadores de caja y resumen del día |
| Ajustes | Usuarios, Sedes, Numeración, Consumo, Agente de voz y recepcionista, Auditoría de correo |
| Diálogos | Folio de hotel, detalle de presupuesto, abono, importar clientes |

### Sin comprobar con filas

- Suscripción: comparativa de planes, condiciones a medida y contratación (dependen del estado de pago de la empresa).
- Registro de cambios de Configuración, Multimedia en forma de tabla, resumen de negocio de Inicio, detalle de contrato
  (el dato sembrado no es válido) y las pantallas cuya lista no se pudo poblar (sesiones recurrentes, historial y avisos
  de Automatizaciones, GEO).
- Portales de empleado, gestoría y proveedor y páginas públicas de propuesta y presupuesto: no son el panel de
  administración y quedan fuera de este inventario.

### Desviaciones conocidas

- Planning de hotel y cupo de Multicanal se desplazan en horizontal a propósito (la columna es el día).
- Varios diálogos piden un ancho mayor (`max-w-2xl`, `max-w-3xl`…) y se quedan en 512 px porque el componente común
  fija `sm:max-w-lg`. Sus tablas caben; cambiarlo afecta a unos 66 diálogos. Queda para una tanda propia.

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

## Hallazgos abiertos

- **Operadores de caja:** una caja restringida no puede volver a ser compartida desde el panel. Pendiente de decisión.
- **Devoluciones y anulaciones de caja:** quien tiene `tpv.authorize` puede resolverlas en cualquier caja, aunque no esté
  asignado a ella (`tpv.decideReturn`). Fuera del alcance de la tanda 12.
- **Hotel:** el panel no tiene pantalla para las tarifas por temporada, así que una temporada no cambia precios.
- Aviso de WhatsApp: «conversaciónes» (`components/WhatsAppNotification.tsx`).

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

## Pendiente por acceso

Hace falta una sesión de administrador en una empresa que ya tenga el módulo contratado; no se cambia el plan de
Quantum ni de ninguna otra para comprobarlo.

- **Empleados (RR. HH.):** confirmar con `estado` el commit servido, comparar sus bordes con Oportunidades a 1699 px,
  comprobar 390 px sin desborde y que la acción de cada fila se llame «Ver: <nombre>».
- **Movimientos bancarios y Operaciones TPV:** paginador y concepto alternativo con extractos reales.
- **TPV Advanced:** repetir en producción con una caja real (en local, comprobado).
- **Inventario:** menú ⋯ con filas reales.
- **Pedidos de la tienda, Todos los pedidos y Gastos:** bordes de la tabla con filas (en Quantum están vacías).
