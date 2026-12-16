# Zadarma Connect: validación (15/12/2026)

Este documento separa tres cosas que no se deben confundir:

- **Verificado contra el proveedor**: se comprobó con Zadarma real, en solo lectura, en la fase 1 del piloto.
- **Validado en simulación**: recorrido completo en navegador (Chromium) con Zadarma simulado, desde Mi Big Elephant. Demuestra que Elephant se comporta bien; no demuestra nada sobre el proveedor.
- **Pendiente de proveedor**: recorrido comercial que solo se puede validar con la cuenta real (alta, compra, llamadas, SMS, liquidaciones).

Esta validación no hizo ninguna consulta real. Los resultados de la fase 1 real se conservan aquí tal como se obtuvieron (`PILOTO_REAL_FASE_1.md` describe el procedimiento).

## Resultados de la fase 1 real (solo lectura)

| Dato | Resultado |
|---|---|
| Peticiones realizadas | 17 |
| Correctas | 15 |
| Rechazadas por falta de permisos de distribuidor (Reseller) | 2 |
| Saldo de la cuenta de pruebas | 0,40 € |
| Tarifa de la cuenta | Standard |
| Países con numeración | 107 |
| Destinos de numeración españoles | 162 |
| Tarifas | 5 |
| Paquetes | 8 |

Conclusión de la fase 1: las lecturas de cuenta, saldo, tarifa, catálogo de países, destinos, tarifas y paquetes funcionan con claves de una cuenta normal. Lo que exige permisos de distribuidor (alta de clientes y operaciones análogas) responde con rechazo y no se ha podido validar.

## Tabla de capacidades

| Capacidad | Verificada real (fase 1) | Validada en simulación | Pendiente de proveedor |
|---|---|---|---|
| Consultar saldo y tarifa de la cuenta | Sí | Sí | |
| Catálogo de países, destinos españoles, tarifas y paquetes | Sí (107 países, 162 destinos, 5 tarifas, 8 paquetes) | Sí (consulta, filtros, orígenes y avisos) | |
| Vincular una cuenta existente con claves de API | Parcial: las lecturas con claves reales se hicieron con el script de la fase 1, no desde el panel | Sí (conexión, desconexión sin perder números, cambio de secreto) | Conexión desde el panel con claves reales y reserva de la cuenta |
| Alta de cuenta con enlace de socio | No | Sí (enlace ficticio, confirmación por la empresa) | Validez del enlace, atribución real y que la comisión se registre |
| Alta de cliente por API de distribuidor | Rechazada (faltan permisos Reseller) | Sí (simulador) | Cuenta de distribuidor (ticket #907940); modalidad aplazada |
| Sincronizar numeración de la cuenta | No (no formó parte de la fase 1) | Sí | Con números reales de una cuenta |
| Asignar un número a Voice AI y a WhatsApp AI | No | Sí (el número sigue siendo de la empresa; Voice y Centralita no comparten número) | Llamada real entrante y respuesta de Voice AI; verificación con Meta |
| Centralita: extensiones, grupo, aplicar sin duplicar | No | Sí | Aplicar sobre una centralita real |
| Contratar numeración, recargar saldo | No (bloqueado a propósito) | Sí (simulado; España bloqueada en servidor) | Compra real autorizada por Dirección |
| SMS enviados y recibidos | No | Sí (simulado) | Envío real y entrega |
| Llamadas, estadísticas reales y avisos (webhook) | No (no formó parte de la fase 1) | Sí (históricos simulados, avisos firmados) | Avisos reales firmados por Zadarma y llamadas de verdad |
| Comisiones del programa de socios, liquidaciones | No | Sí (porcentaje, atribución, apuntes, importación de CSV, conciliación) | Extracto real del proveedor y cobro |
| Mi Big Elephant: activar, costes de terceros, desactivar y reactivar | No aplica | Sí (ver abajo) | |
| Configuración central (CRM › Plataforma › Telefonía) | No aplica | Sí | |

## Recorrido desde Mi Big Elephant, validado en simulación

Pasos del 1 al 17 recorridos con Playwright (escritorio 1440, tableta 768 y móvil 390), con claves ficticias y sin ninguna llamada externa. Script: `scripts/mibe/capturas-zadarma.mjs` sobre la pila local `scripts/mibe/demo-stack.mts`.

1. Elephant Connect en Mi Big Elephant. 2. Localizar Telefonía (buscador; la telefonía está dentro de Elephant Voice). 3. Ficha del producto. 4. Activar el conector. 5. Costes de terceros. 6. Asistente de telefonía. 7. Catálogo de países. 8. España. 9. Destinos, precios y tarifas. 10. Registro con enlace de socio. 11. Vinculación de una cuenta existente. 12. Sincronizar numeración. 13. Asignar un número a Voice AI. 14. Compatibilidad con Centralita. 15. Estado de WhatsApp AI. 16. Panel de telefonía. 17. Desactivar y reactivar.

### Hallazgos corregidos en esta validación

- Con la licencia contratada y «pendiente de configurar» (estado en el que queda un producto recién activado), el panel avisaba «completa su configuración» pero el servidor cerraba el asistente («Tu plan o tu usuario no tienen acceso a esta sección»). Ahora la licencia pendiente abre solo la configuración (conectar la cuenta, catálogo, estado, sincronizar números) y sigue cerrando la operación (asignar números, centralita, SMS, llamadas). Prueba: `server/zadarma/setupAccess.test.ts`.
- Mi Big Elephant no ofrecía «Telefonía» ni forma de encontrarla: se añadió entrada de menú «Telefonía» (misma licencia que Elephant Voice), buscador del catálogo con sinónimos y «Ver ficha» por producto.
- La confirmación de activación mostraba un punto doble («según uso.. Activar»).
- Los botones de las tarjetas del catálogo de Mi Big Elephant se pegaban entre sí.
- El estado de un paso del asistente decía «se hace con el módulo activo» aunque el módulo ya estaba contratado; ahora dice «pendiente». El resumen de licencias dice «Pendiente de configurar» en lugar de «No incluido».
- Las pantallas de telefonía del panel solo existían en español: se internacionalizaron a español y alemán (espacios `telefoniaA`, `telefoniaB` y `telefoniaC`). Los textos libres que genera el servidor o el proveedor (listas «Funciona» y «Necesita tu intervención», nombres de destinos, notas de país, motivos de rechazo) siguen en español.
- En móvil (390) la tarjeta del paso del asistente era más ancha que la pantalla y su contenido quedaba recortado: la rejilla de `ModuleSetupFlow` pasa a una columna con `minmax(0,1fr)`. También beneficia a los asistentes de WhatsApp y Brevo.

### Resultado de las pruebas

- 1440, 768 y 390: pasos 1 a 17, 12b y S1 a S4 sin fallos, sin desbordes, sin textos técnicos y sin errores de consola ni de red propios (0 problemas).
- Vitest (zadarma, i18n, shared): 290 pasadas, 33 omitidas (requieren MySQL). Con MySQL local: e2e de Zadarma 16/16, connectAccount 9, providerAccountIndex 5, telephonyStore 5.
- `tsc --noEmit`: solo los 6 errores previos (sin errores nuevos).

### Pendiente o a revisar

- Textos libres del servidor o proveedor sin traducir al alemán.
- Voice AI (`agente-ia`) con licencia pendiente devuelve 403 en el lote de `vapiCalls.*` (previo a esta rama).
- En el CRM, tras guardar un enlace de socio inválido el aviso queda arriba de una página larga.
- Con Voice AI activo en un número, Centralita lo ofrece sin marcar conflicto: revisar la regla de compatibilidad.

### Condiciones de la simulación

- La pila de demostración no monta algunas rutas del CRM (centro de dominios, tickets, incidencias, copias, finanzas) ni el flujo en vivo de la bandeja de WhatsApp: esas respuestas 404 son de la pila, no de la telefonía, y se filtran en el registro.
- En el enlace de socio, el CRM solo acepta direcciones https del dominio del proveedor; en la demostración se usa un identificador inventado.
