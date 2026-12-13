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

## Límites conocidos
- Productos con cupos propios (p. ej. Elephant Academy): no se venden por esta vía; los gestiona el equipo.
- Reembolsos y disputas de estas facturas: alerta `courtesy_modules_charge_review`, revisión manual.
- Documentos fiscales de estas facturas: pendientes del circuito ordinario.
- En live no se abre ningún pago hasta `CP_COURTESY_MODULES_LIVE=1`. Aplicar antes la migración 0060.
