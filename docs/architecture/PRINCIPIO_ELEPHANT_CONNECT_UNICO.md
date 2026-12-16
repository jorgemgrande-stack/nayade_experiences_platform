# Principio permanente: Mi Big Elephant usa las mismas herramientas que sus clientes

**Nuestra empresa debe utilizar las mismas herramientas que desarrollamos para nuestros clientes.** Cualquier mejora del producto
beneficia automáticamente a Big Elephant y cualquier problema de la empresa interna es un problema del producto.

## Reglas

1. **Un solo Elephant Connect.** El marketplace es el de Elephant Core (`/admin/ampliar`). La empresa corporativa interna lo
   usa con el mismo código, fichas, imágenes, buscador, filtros, carruseles y traducciones. Compartir solo los datos del
   catálogo no basta: no se construye un segundo marketplace en el CRM ni en otro lugar.
2. **El contexto lo decide el servidor** (`connect.catalog → corporate`), nunca el cliente. Un cliente comercial no recibe
   ese contexto y no puede acceder a las condiciones corporativas.
3. **Lo que cambia entre contextos es solo una función pura** (`shared/connectCorporate.ts`): la acción de cada producto
   (Contratar ahora → Activar; Contratar e iniciar implantación → Activar y configurar; Elegir cupo y contratar → Configurar
   capacidad; Contratado → Activo; Renovar → Gestionar; Solicitar información → Consultar requisitos), la presentación del
   precio («Incluido en tu licencia corporativa», valor comercial de referencia y costes externos aparte) y el destino
   (el CRM, donde viven permisos por empleado, autorización de costes externos, medición y auditoría).
4. **El CRM no copia componentes del producto.** Solo conserva lo que tiene responsabilidad propia: licencia interna,
   activación/desactivación, permisos por empleado, recursos y presupuestos, auditoría.
5. **Una pantalla corporativa específica solo se admite si su responsabilidad es propia** (gobierno de la licencia interna).
   Si repite una pantalla del producto, se sustituye por la del producto con contexto corporativo.
6. **Los estados no se cambian artificialmente** para que algo «encaje»: el catálogo refleja la realidad técnica.

## Cómo se aplica
- Nueva mejora del marketplace → se hace en `client/src/components/connect/*` / `shared/connectShowcase.ts`; sirve a ambos contextos.
- Nueva acción distinta para la empresa interna → solo en `shared/connectCorporate.ts`, con prueba.
- Antes de crear una pantalla corporativa nueva: comprobar si existe la del producto y si basta un contexto.
