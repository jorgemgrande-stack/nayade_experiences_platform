# Compra de módulos con un plan concedido por cortesía

## Problema
Una empresa con un plan concedido sin cargo (cortesía comercial, p. ej. Enterprise) no tiene pedido, suscripción ni cliente de Stripe.
`ModulePurchaseService.context()` exigía un pedido activo y fallaba con «La empresa no tiene una suscripción activa» aunque el panel
mostrase el botón activo. Afectaba a todos los módulos de Connect y a la gestión/baja de módulos.

## Diseño
- **Plan base** = derecho concedido. No se toca al comprar, cancelar un módulo ni al terminar el pago.
- **Módulos** = suscripción de Stripe PROPIA, solo de módulos, contratada por Checkout (`server/courtesyModules/service.ts`), con sus
  importes y fechas. Tabla `courtesy_module_purchases` (migración CRM 0060), una alta viva por empresa y modo.
- **Elegibilidad**: la misma del catálogo (plan concedido vigente y en `MODULE_PURCHASE_PLANS`, empresa no suspendida, sin condiciones
  personalizadas, módulo disponible con precio mensual aprobado enlazado en Stripe). Los clientes que pagan el plan siguen su recorrido (no hay cambios).
- **Licencia** (origen `module-purchase:<suscripción>`): solo tras el pago verificado por el procesador de eventos.
- **Segundo módulo**: partida nueva en la misma suscripción, con prorrateo; un módulo con licencia vigente, o concedido sin cargo y vigente (operativo o pendiente de configurar), no se vende dos veces. Para comprarlo antes de que venza la concesión, el equipo tiene que retirarla.
- **Cancelar un módulo**: a fin de periodo y sin abonos; la licencia dura hasta `currentPeriodEnd`. El último programa el fin de la suscripción.
- **Cortesía vencida o retirada / empresa suspendida**: no se abre ningún cobro ni se añaden módulos (mensajes propios).

## Si termina la cortesía con módulos pagados
Los módulos ya pagados **siguen mientras se paguen** (su origen es la suscripción, no la concesión) y se pueden dar de baja. No se pueden
añadir más hasta renovar la cortesía o contratar un plan.

## Controles fiscales (CRM 0061)
Los mismos del Checkout ordinario (`server/courtesyModules/fiscal.ts`): solo empresas y profesionales, domicilio completo y NIF,
aceptación de las condiciones publicadas y, en live, Stripe Tax, escenario fiscal aprobado y NIF-IVA comprobado en VIES antes de
crear nada. Cada cobro pagado entra en la facturación propia (`fiscal_documents`); un reembolso deja la rectificativa pendiente.

## Condiciones personalizadas: autorización expresa
El bloqueo se mantiene para todas. Una persona operadora puede autorizar, por empresa, producto y modo, con motivo y caducidad
opcional (CRM central → ficha de la empresa → Licencias; API `/module-authorizations/:tenantId`). La empresa compra solo lo
autorizado, en su propia suscripción: su acuerdo y su plan no cambian. Revocar impide comprar de nuevo; lo ya pagado sigue y se
puede dar de baja.

## Qué ofrece el panel
El catálogo pregunta al mismo servicio que cobra: si la compra está cerrada para esa empresa no se muestra «Contratar»
(tampoco en sesiones de soporte, que no pueden comprar).

## Habilitar cobros reales
Cada paso requiere autorización de Dirección. Ninguno lo hace una fusión por sí sola.
1. Publicar en production aprobando la migración CRM 0061 (**no aditiva**: la publicación ordinaria queda bloqueada hasta entonces).
2. En el plano de control de production: `CP_STRIPE_TAX_POLICY=stripe_tax_exclusive`, `CP_TERMS_VERSION`, `CP_STRIPE_FISCAL_SCENARIOS`
   y `CP_COMMERCE_PURCHASES_ENABLED=1` (las que no estén ya).
3. Último interruptor: `CP_COURTESY_MODULES_LIVE=1`. `GET /stripe/status` → `modulePurchases.liveMissing` debe quedar vacío.
4. Solo para una empresa con condiciones personalizadas: concederle la autorización del módulo en modo live.

Antes del paso 3, enlazar el precio live aprobado de cada módulo que se vaya a vender.

## Límites conocidos
- Productos con cupos propios (p. ej. Elephant Academy): no se venden por esta vía; los gestiona el equipo.
- Las facturas de estas altas no aparecen todavía en el centro de facturación del panel de la empresa (lista por pedidos).
- Particulares: no compran por esta vía.
- Reembolsos y disputas: alerta `courtesy_modules_charge_review`, revisión manual.
- En live no se abre ningún pago mientras falte cualquiera de los pasos anteriores. Aplicar antes las migraciones 0060 y 0061.
