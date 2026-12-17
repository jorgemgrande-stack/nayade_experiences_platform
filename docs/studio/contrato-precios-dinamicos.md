# Contrato del inspector para precios dinámicos (borrador para Web y Studio)

Estado: **propuesta**. No toca checkout ni pagos. Sin código en esta rama; solo el contrato.

## Objetivo
Que un plan de la «Tabla de precios» pueda **mostrar el precio publicado del catálogo** en lugar de un texto escrito a mano, sin romper los bloques existentes y sin que un precio retirado siga a la vista ni se pueda contratar.

## Datos (campo opcional por plan; los bloques antiguos no lo tienen)
```ts
type PlanRef = {
  v: 1;                                 // versión del contrato; una versión desconocida se trata como «no disponible»
  kind: "plan" | "tariff";              // qué es
  key: string;                          // clave ESTABLE del catálogo (no el nombre, no la posición, no un id que se reutilice)
  period?: "monthly" | "annual" | "once"; // periodo a mostrar; sin él, el que marque el selector mensual/anual del bloque
};
// PricingPlan.ref?: PlanRef
```
- Sin `ref` → **exactamente como hoy** (precio, periodo y notas manuales). Ningún bloque existente se migra.
- Con `ref`, los campos manuales **se conservan en los datos pero no se pintan**; quitar la referencia los devuelve (reversible desde el inspector).

## Lo que devuelve la proyección de Web (solo lo referenciado, de la empresa en curso)
```ts
type PlanProjection = {
  key: string; kind: "plan" | "tariff";
  state: "available" | "unavailable" | "retired" | "unknown";
  label?: string;                                         // nombre en el idioma de la página
  price?: { amountMinor: number; currency: string; taxIncluded: boolean };
  periods?: Array<"monthly" | "annual" | "once">;         // los que existen hoy
  contractHref?: string;                                  // destino de contratación que decide el catálogo, nunca el bloque
};
```
Nunca se expone el catálogo completo ni datos de otras empresas. El cliente no calcula precios.

## Reglas de pintado
| Situación | Precio | Botón |
|---|---|---|
| Sin `ref` | el manual | el escrito en el bloque |
| `available` y el periodo existe | el del catálogo (con su periodo) | el del bloque si es un enlace propio; si el plan se contrata, `contractHref` |
| `available` pero el periodo pedido no existe | **nada** (no cae al precio manual) | no se ofrece |
| `unavailable` / `retired` / `unknown` / proyección ausente o con error | **nada**: ni el precio del catálogo ni el manual | **no se renderiza ningún destino de contratación**; texto neutro «No disponible» (traducido) |
| `ref` con versión desconocida | igual que `unknown` | igual |
Un precio manual obsoleto no se muestra nunca mientras exista una referencia. Un botón sin destino válido no se pinta como enlace.

## Inspector (P0: todo desde la interfaz, sin JSON)
- Por plan: control **«Origen del precio»** con «Escrito a mano» (por defecto) y «Del catálogo».
- «Del catálogo»: selector de los planes/tarifas **publicados de la empresa** (con teclado y lector), selector de periodo y vista previa del precio resuelto con su estado (chip Disponible / No disponible / Retirado).
- Si la referencia ya no está disponible: aviso visible en el lienzo y en la validación previa a publicar (bloqueante para publicar el bloque con un plan retirado, con salida: elegir otro o pasar a «Escrito a mano»).
- Mismos permisos que editar el bloque; ver el selector exige poder leer el catálogo publicado. Etiquetas con paridad ES/DE (`tx`).
- Repetible en otra página y en otras empresas (capacidad genérica, sin componentes por cliente).

## Compatibilidad y seguridad
- Campo aditivo: clientes y servidores antiguos lo ignoran y muestran el precio manual (que seguirá guardado).
- El precio se resuelve en el servidor al servir la página; la caché se invalida al cambiar el catálogo (a decidir con Web).
- Sin escritura: este contrato no crea pedidos, no toca Stripe ni el carrito.

## Pruebas previstas
Bloque sin `ref` idéntico al actual; `ref` disponible; periodo inexistente; retirado/ausente/error → sin precio y sin destino; versión desconocida; conserva y recupera los campos manuales; inspector por teclado; paridad DE; el cliente no recibe datos de otro plan; empresas ficticias distintas.

## Preguntas para Web
1. ¿La clave estable del catálogo existe hoy (código de plan) o hay que introducirla?
2. Periodos: ¿`monthly|annual|once` cubre las tarifas actuales?
3. ¿Quién decide `contractHref` (plan contratable) y cómo se invalida la caché al retirar un plan?
