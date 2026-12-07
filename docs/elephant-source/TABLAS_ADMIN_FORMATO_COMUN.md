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

## Estado de la migración (07/12/2026)

**Tanda 1 (hecha):** patrón en CSS y `PanelUi`; Web › Páginas migrada; Oportunidades, Presupuestos y Pedidos revisados.
El bloque de tablas que ya existía en `index.css` («Tablas: cabecera sobria…») se unificó con las variables del patrón
(`--table-head-bg/fg`, `--table-row-hover`, `--table-row-selected`), para que no haya dos criterios.

### A. Patrón completo (estilo + dato principal/secundario + acciones organizadas)

Comprobado en captura (escritorio y móvil, claro y oscuro):

- Web › Páginas (`PagesManager.tsx`): `PanelDataList` + `PanelCellMain` + `PanelRowActions`.
- Oportunidades (`crm/tabs/LeadsTab.tsx`) y Presupuestos (`crm/tabs/QuotesTab.tsx`): `CrmTable` con `actions` («Ver ficha» visible + «⋯»).
- Web › Redirecciones (`cms/Redirecciones.tsx`, tanda 2): `PanelDataList` + `PanelCellMain` + `PanelRowActions` (Modificar visible, Eliminar en «⋯» con confirmación).
- Clientes (`crm/ClientsManager.tsx`, revisada en tanda 3): avatar + nombre/tipo/NIF, contacto y población, fila clicable, acciones por fila (`actions`), paginación y estados de carga/error/vacío propios.
- Gastos (`accounting/ExpensesManager.tsx`, revisada en tanda 3): `EconomyTable`, importes y IVA a la derecha, estado con color y texto, «Editar» visible + «⋯», filtros y paginación conservados.
- Pedidos del CRM (listado «Todos los pedidos», `crm?tab=reservations`): principal/secundario, importes a la derecha, «Ver» + «⋯».

### B. Componente común, jerarquía y acciones sin revisar pantalla a pantalla

Usan `PanelDataList` (heredan estilo; falta confirmar columna principal/secundaria y acciones en «⋯»):

- client/src/pages/admin/commercial/CommercialFollowupDashboard.tsx
- client/src/pages/admin/commercial/EmailAuditTab.tsx
- client/src/pages/admin/commercial/PendingJobsTab.tsx
- client/src/pages/admin/commercial/ResponsiveList.tsx
- client/src/pages/admin/commercial/WhatsAppGHLInboxParts.tsx
- client/src/pages/admin/crm/ProposalsManager.tsx
- client/src/pages/admin/gestoria/GestoriaExpedientes.tsx
- client/src/pages/admin/learning/LearningAdmin.tsx
- client/src/pages/admin/learning/QuoteParticipants.tsx
- client/src/pages/admin/marketing/CuponesManager.tsx
- client/src/pages/admin/marketing/PlatformsManager.tsx
- client/src/pages/admin/marketing/SeoControlParts.tsx
- client/src/pages/admin/operations/BookingsList.tsx
- client/src/pages/admin/settings/SitesManager.tsx
- client/src/pages/admin/shop/OnlineOrders.tsx
- client/src/pages/admin/suppliers/SettlementsManager.tsx
- client/src/pages/DiscountCodesManager.tsx

### B2. Economía con `EconomyTable` (misma estructura que Gastos; sin revisar pantalla a pantalla)

`EconomyTable` ya trae importes tabulares, acciones por fila (`RowActions`: acción habitual + «⋯»), carga/error/vacío y tarjetas móviles. En la tanda 3 se corrigió su celda fija de acciones (ya sigue el tinte de hover/selección):

- client/src/pages/admin/accounting/AccountingDashboard.tsx
- client/src/pages/admin/accounting/AccountingReports.tsx
- client/src/pages/admin/accounting/BankMovementsManager.tsx
- client/src/pages/admin/accounting/CardTerminalBatchesManager.tsx
- client/src/pages/admin/accounting/CardTerminalOperationsManager.tsx
- client/src/pages/admin/accounting/CashRegisterManager.tsx
- client/src/pages/admin/accounting/CostCentersManager.tsx
- client/src/pages/admin/accounting/DailyControlCenter.tsx
- client/src/pages/admin/accounting/ExpenseCategoriesManager.tsx
- client/src/pages/admin/accounting/ExpenseSuppliersManager.tsx
- client/src/pages/admin/accounting/GeneralAccounting.tsx
- client/src/pages/admin/accounting/ProfitLossReport.tsx
- client/src/pages/admin/accounting/RecurringExpensesManager.tsx
- client/src/pages/admin/accounting/TransactionsList.tsx

### C. Solo estilo común (`<table>` directo: cabecera, separadores, hover, selección y foco por CSS)

Pendientes de pasar a `PanelDataList`/`PanelCellMain`/`PanelRowActions` en las siguientes tandas:

- client/src/components/admin/UsersManager.tsx
- client/src/components/admin/crm/ClientImportDialog.tsx
- client/src/components/ui/table.tsx
- client/src/pages/ProposalView.tsx
- client/src/pages/QuoteAcceptance.tsx
- client/src/pages/admin/Automatizaciones.tsx
- client/src/pages/admin/accounting/shared/EconomyUi.tsx
- client/src/pages/admin/cms/Idiomas.tsx
- client/src/pages/admin/cms/MultimediaManager.tsx
- client/src/pages/admin/communities/CommunityDetail.tsx
- client/src/pages/admin/contratos/ContractDetail.tsx
- client/src/pages/admin/crm/CRMDashboard.tsx
- client/src/pages/admin/crm/CancellationsManager.tsx
- client/src/pages/admin/crm/CreditNoteDialog.tsx
- client/src/pages/admin/crm/modals/QuoteDetailModal.tsx
- client/src/pages/admin/crm/shared/ui/bCrmUi.tsx
- client/src/pages/admin/crm/tabs/BonosTab.tsx
- client/src/pages/admin/gestoria/GestoriaParts.tsx
- client/src/pages/admin/home/BusinessSummary.tsx
- client/src/pages/admin/hotel/FolioDialog.tsx
- client/src/pages/admin/hotel/HotelGuests.tsx
- client/src/pages/admin/hotel/HotelPlanning.tsx
- client/src/pages/admin/hotel/HotelReports.tsx
- client/src/pages/admin/hotel/HotelReservations.tsx
- client/src/pages/admin/hr/BatchDetail.tsx
- client/src/pages/admin/hr/BonusManager.tsx
- client/src/pages/admin/hr/EmployeeDetail.tsx
- client/src/pages/admin/hr/EmployeesList.tsx
- client/src/pages/admin/hr/HRFiscalLedger.tsx
- client/src/pages/admin/hr/LeaveManager.tsx
- client/src/pages/admin/hr/PayrollBatchesManager.tsx
- client/src/pages/admin/hr/PayslipsManager.tsx
- client/src/pages/admin/hr/TimeClockManager.tsx
- client/src/pages/admin/loyalty/Loyalty.tsx
- client/src/pages/admin/loyalty/LoyaltyCommunities.tsx
- client/src/pages/admin/loyalty/LoyaltyRewards.tsx
- client/src/pages/admin/marketing/AdsManager.tsx
- client/src/pages/admin/marketing/GeoControl.tsx
- client/src/pages/admin/multicanal/Multicanal.tsx
- client/src/pages/admin/netReports/ReportParts.tsx
- client/src/pages/admin/partners/PartnerBillingManager.tsx
- client/src/pages/admin/partners/PartnersManager.tsx
- client/src/pages/admin/products/ExperiencesManager.tsx
- client/src/pages/admin/products/Inventory.tsx
- client/src/pages/admin/products/LegoPacksManager.tsx
- client/src/pages/admin/settings/ConfigPanel.tsx
- client/src/pages/admin/subscription/ConversionSection.tsx
- client/src/pages/admin/subscription/CustomTermsSection.tsx
- client/src/pages/admin/subscription/PlanComparison.tsx
- client/src/pages/admin/subscription/SubscriptionPage.tsx
- client/src/pages/admin/tpv/TpvBusiness.tsx
- client/src/pages/admin/tpv/TpvDailySummary.tsx
- client/src/pages/admin/tpv/TpvReports.tsx
- client/src/pages/admin/tpv/advanced/AdvAudit.tsx
- client/src/pages/admin/tpv/advanced/AdvReports.tsx
- client/src/pages/admin/tpv/advanced/AdvSessionPanel.tsx
- client/src/pages/admin/tpv/shared/TpvUi.tsx
- client/src/pages/admin/travel/TravelFiles.tsx
- client/src/pages/admin/travel/TravelMargins.tsx
- client/src/pages/admin/travel/TravelOperations.tsx
- client/src/pages/admin/travel/TravelSuppliers.tsx
- client/src/pages/employee/MyDocuments.tsx
- client/src/pages/employee/MyLeaves.tsx
- client/src/pages/employee/MyPayslips.tsx
- client/src/pages/employee/MyTimeClock.tsx
- client/src/pages/gestoria/GestoriaPortal.tsx
- client/src/pages/supplier/SupplierDashboard.tsx

### D. `components/ui/table` (solo estilo común)

- client/src/pages/DiscountCodesManager.tsx
- client/src/pages/admin/DocumentNumbersAdmin.tsx
- client/src/pages/admin/newsletter/Suscriptores.tsx
- client/src/pages/admin/recurring/SesionesRecurrentes.tsx

## Comprobaciones de la tanda 1

- Contraste del texto de cabecera: 9,9:1 (claro) y 9,3:1 (oscuro); antes 4,4:1 en claro.
- Foco de teclado: contorno de 2 px con el color de marca en fila y en cada control de la tabla.
- Páginas: «Vista previa» abre `?locale=<idioma seleccionado>`; «Ver publicada» solo existe si esa versión está publicada.
- Pendiente: «Editar» abre `/admin/studio/<página>` sin parámetro de idioma (comportamiento anterior, sin cambios).

## Tanda de ancho y verificación con datos (07/12/2026, tarde)

Criterio de ancho: ninguna pantalla con tabla lleva `max-w-*`, `mx-auto` ni relleno lateral propio; el único margen es el del `main` del panel (#1234, #1235 y esta PR). Medido a 1440 px, la tabla ocupa de 280 a 1406 px en todas las pantallas revisadas.

Verificadas de punta a punta (código, aplicación con datos de prueba, ancho 1440 y 390 px, jerarquía, importes y estados, filtros y acciones): Páginas, Redirecciones, Clientes, Gastos, Oportunidades, Presupuestos, Pedidos del CRM, Reservas, Facturas, Cobros pendientes, Transacciones, Empleados, Inventario (Existencias), Liquidaciones (tabla y detalle), Caja, Proveedores (liquidaciones y de gasto), Movimientos bancarios, Operaciones TPV, Remesas TPV, Gastos recurrentes, TPV (Cajas/Backoffice, Informes).

Sin datos o sin acceso para verificarlas con filas reales: Fichajes, Nóminas, Vacaciones, Remesas de nómina y Bonus (RR. HH.), TPV Advanced, Blog, Menús, Multimedia, Galería y Carrusel (CMS), y la revisión visual en producción de todas salvo Páginas y Oportunidades.

Cambios de esta tanda: TPV Backoffice y seis pantallas del CMS pierden su relleno lateral propio; el detalle de Liquidaciones no parte importes ni fechas.

Diferencias observadas: Liquidaciones muestra los periodos en ISO («2026-10-01 → 2026-10-31») y no con el formato de fecha del resto; en Movimientos bancarios la columna «Movimiento» sale vacía con extractos CSV sin ese campo. El recorte de «50 por pág.» y el nombre del menú ⋯ de Inventario se corrigieron en la tanda 7.

## Tanda 7 (07/12/2026): paginador, menús ⋯ y verificación de CMS y Pedidos de la tienda

Cambios: el selector «N por página» del paginador común (`EconomyPager`) deja de recortarse (ancho mínimo 9,5 rem, sin partir el texto); el botón ⋯ de cada fila de Inventario se llama «Más acciones de <artículo>» (es) / «Weitere Aktionen für <artículo>» (de).

Verificado con datos de prueba en local (empresa A, 1440 y 390 px, capturas en `capturas/tablas-t7/`):
- Movimientos bancarios (65 filas) y Operaciones TPV (66): «50 por página» completo, trigger de 152 px; elegir 100 muestra todas las filas; sin desborde.
- Inventario: 4 etiquetas ⋯ distintas por fila. Empleados: no tiene menú ⋯ (solo «Ver: <nombre>», desde la #1236), no hay nada que nombrar.
- Seis pantallas del CMS (Blog, Módulos de inicio, Menús, Multimedia, Carrusel, Traducir página): contenedor de 280 a 1406 px a 1440; sin desborde de página a 390 (las pestañas con scroll horizontal son intencionadas).
- Pedidos de la tienda: 8 pedidos sembrados (Pagado, Pendiente, Preparado, Entregado, Cancelado, Pago no completado; uno con dos líneas, total 47,80 €); tabla de 281 a 1405, importes a la derecha, sin desborde. La columna Acciones «Ver pedido» se añade en el cierre (abajo).

Sin verificar por falta de acceso: Empleados con RR. HH. contratado en otro tenant y revisión visual en producción de todo lo anterior (no hay sesión de administrador); pagos online en modo test (se usaron pedidos sembrados); Blog y Módulos de inicio con las filas de edición abiertas. El selector en alemán se comprobó después (abajo).

### Paginador en alemán, tras publicar la #1238 (`2eaf4d9f`)

- Production (Quantum, panel en alemán, Productos): «25 pro Seite» y «50 pro Seite» completos (151 px, sin recorte); con 50 salen las 35 filas. En español, «25 por página» sin recorte.
- Local en alemán (60 filas, 1440 y 390 px): «50 pro Seite» sin recorte en Movimientos bancarios y Operaciones TPV. El menú ⋯ de Inventario se llama «Weitere Aktionen für <artículo>», distinto por fila. Capturas locales con sufijo `-de` en `capturas/tablas-t7/`.
- Sin verificar en production: Movimientos bancarios y Operaciones TPV (Quantum no los tiene contratados) y el menú ⋯ de Inventario con filas reales.

## Cierre (07/12/2026): publicación, Quantum y «Ver pedido»

Tanda 7 (#1238) fusionada con la validación bloqueante en verde (`2eaf4d9f`) y servida en production (`estado`: `al-dia` en controlplane, core y core-gateway).

Quantum, sobre `2eaf4d9f` y con la misma ventana de 1699 px: Páginas ocupa de 280 a 1655 px y Oportunidades de 281 a 1655 px, sin desplazamiento horizontal.

Pedidos de la tienda: columna Acciones con botón de icono (nombre «Ver pedido: <número>»). El número del pedido sigue siendo enlace, y en móvil es la vía de acceso (la columna no se repite en la tarjeta). Para que quepa: menos relleno de celda, Artículos más estrecho por debajo de 1536 px y oculto entre 1024 y 1279 px (se ve en el detalle). Con pedidos sembrados, a 1699, 1440, 1280 y 1024 px no hay desplazamiento horizontal y Enter sobre el botón abre el detalle. Capturas en `capturas/tablas-cierre/`. Las de Pedidos en `capturas/tablas-t7/` tienen los acentos dañados por la carga de datos de prueba, no por la aplicación.

Empleados: Quantum no tiene RR. HH. en su plan y se conserva el plan. La verificación es la del tenant local de pruebas con RR. HH. activo. En production no se conoce un tenant con RR. HH. y sesión de administrador disponible.

Pendiente: periodos en ISO en Liquidaciones; columna «Movimiento» vacía en Movimientos bancarios cuando el CSV no trae ese campo; Fichajes, Nóminas, Vacaciones, Bonus, remesas de nómina y TPV Advanced sin verificar con filas; revisión visual en production del resto de tablas.

### Por comprobar cuando haya acceso: Empleados en production

Hace falta una sesión de administrador en un tenant que ya tenga RR. HH. contratado. No se cambia el plan de Quantum ni de ningún otro tenant para esto.

1. Confirmar con `estado` qué commit sirve production.
2. Abrir Empleados y Oportunidades con la misma ventana (1699 px) y comparar los bordes izquierdo y derecho de las dos tablas, sin desplazamiento horizontal.
3. Comprobar a 390 px que no hay desborde de página.
4. Comprobar que la acción de cada fila se llama «Ver: <nombre>» (Empleados no tiene menú ⋯).
5. Guardar una captura de Empleados y anotar aquí las medidas.
