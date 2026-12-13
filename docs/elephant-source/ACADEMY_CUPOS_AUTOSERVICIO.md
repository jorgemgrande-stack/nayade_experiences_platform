# Elephant Academy en autoservicio por cupo de alumnos

## Qué había
Academy solo tenía un cupo de **almacenamiento** (10 GB, `learning_storage_gb`). No existía ningún límite de alumnos: la
métrica `academy.students.active` solo se medía. La compra suelta (plan concedido o autorización) la rechazaba por tener
cupo propio, aunque la ficha ofrecía «Contratar».

## Oferta propuesta (pendiente de aprobar)
| Producto | Clave | Alumnos activos | Al mes, sin IVA |
|---|---|---|---|
| Academy Inicio | `connect-academy-50` | 50 | 29 € |
| Academy Crecimiento | `connect-academy-150` | 150 | 59 € |
| Academy Escala | `connect-academy-500` | 500 | 119 € |

Por empresa, sin cuota de alta. Los tres incluyen los 10 GB de siempre.

## Qué cuenta como alumno
Cada persona distinta con una matrícula activa que no ha vencido, **también** las programadas o pendientes de activar.
No cuentan demostraciones ni matrículas vencidas, suspendidas o revocadas. Difiere de la métrica de uso
`academy.students.active`, que solo cuenta las que ya están en fecha.

## Dónde se aplica el límite
- Se rechaza: matricular a mano, reactivar y prorrogar una matrícula vencida, si la persona no ocupa ya plaza.
- **No se rechaza una compra ya pagada** por un alumno: se concede y queda el aviso `AcademySeats paid_over_limit`.
  La tienda tampoco deja de vender cursos al llenarse el cupo (ver «Pendiente de decidir»).

## Cómo funciona
- Cada tramo concede `learning` más la marca `learning-students-<n>` con el mismo origen (`shared/academyTiers.ts`).
- Sin marca, sin límite: incluida en el plan, activada por el equipo, concedida sin cargo o contratada antes de los
  tramos. A quien ya la tiene no se le vende un tramo.
- Ampliar sustituye la partida (nunca dos cobros de Academy) y Stripe cobra la diferencia proporcional. Los tramos de
  150 y 500 son paquetes que sustituyen a Academy y a los inferiores.
- No se baja de tramo comprando: es una baja y un alta, o lo hace el equipo.
- La autorización expresa de `connect-academy` cubre sus tramos.

## Activar la venta (acciones de Dirección, en orden)
1. Aprobar la oferta (importes, cupos y unidad).
2. Ejecutar `catalog-review` en simulación y, si la línea `ACADEMY-TRAMOS` no trae conflictos, aplicarla: crea los tres
   productos como «Próximamente» con el precio en borrador.
3. Aprobar cada precio en el CRM.
4. Crear en Stripe los tres precios (mensual, EUR, `tax_behavior` exclusive, con los metadatos que indica
   `stripePending`) y sincronizar el catálogo.
5. Repetir `catalog-review`: pasa a «Disponible» los tramos enlazados.

Mientras no haya tramos a la venta: quien tiene plan pagado sigue viendo la contratación actual de `connect-academy`
(29 €, sin límite de alumnos); quien usa la compra suelta ve por qué no puede contratar. No hace falta migración.

Antes de repetir `catalog-review` con `apply`, revisar la línea `OTRAS-REVISIONES`: la orden aplica todas.

## Pendiente de decidir
- Si la tienda debe **bloquear la venta** de un curso cuando el cupo está lleno.
- Cómo presentar los tramos en la web pública: hoy no salen como productos y la ficha de Academy sigue diciendo 29 €.
- Textos comerciales definitivos de cada tramo.

## Patrón para otros conectores
Catálogo → selección → importe → pago → activación → configuración guiada. Reutilizable: `tiers` y `blockedReason` en el
catálogo del panel, la sustitución por paquete para ampliar y la marca de cupo que viaja con la licencia. Sigue haciendo
falta intervención humana con dependencias reales (autorización de un proveedor externo o acuerdo especial).
