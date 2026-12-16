# Soporte: causa del ticket #1 de Several Energy, inventario y siguiente entrega

Fecha: 16/12/2026. Alcance: tickets de soporte del CRM central y del Core (`server/_core/support/tickets.ts`,
`server/support/customerTickets.ts`, `server/controlPlane/tickets.ts`, `/admin/soporte`, CRM `Tickets.tsx`).

## 1. Ticket #1 «pagina web several» — causa comprobada

Lectura del CRM de producción (solo lectura, sin escribir nada):

| Evento | Actor | Visibilidad |
|---|---|---|
| Ticket creado | `customer:several-energy/canales@severalenergy.com` | público |
| Prioridad Normal → Alta | `operator:jorge` | (cambio de sistema) |
| Comentario «si la web ya esta en produccion por favor mandenos la imagenes» | `operator:jorge` | **Nota interna** |

- La contestación **se guardó**, pero como **nota interna**: el formulario del CRM arrancaba con «Nota interna»
  marcada y un único botón «Enviar». El portal de la empresa filtra `internal` por diseño
  (`customerTimeline`), por eso solo ve su pregunta.
- **Aviso al solicitante:** no hubo. Las notas internas nunca avisan (`!opts.internal`). El estado del ticket sigue «Abierto».
- **Mismo correo agente/solicitante:** el actor es `operator:jorge` y el solicitante `canales@…`, así que aquí no se
  suprimió nada. Pero el servicio comparaba con `actor.includes(requester)`: (a) suprimía el aviso si el
  identificador de un agente contenía el correo y (b) un cliente `ba@x.com` suprimía el aviso de `a@x.com`.
  Ahora la comparación es exacta y solo para actores del lado de la empresa (`customer:`, `user:`).

## 2. Qué cambia (PR acotada, Core + CRM)

- **CRM:** «Responder al cliente» y «Añadir nota interna» son dos botones; no hay casilla ni valor por defecto.
  El formulario nombra al destinatario y la visibilidad. Cada respuesta pública muestra «Visible para el cliente»,
  el destinatario y el estado del aviso, con «Reintentar aviso» si falló u se omitió.
- **Core (plano de control):** `POST /tickets/:id/comments` devuelve `eventId` y `notice`; `GET /tickets/:id`
  devuelve `notices` por respuesta, leído del **registro de envíos** (`mail_outbox`, clave
  `ticket:<id>:replied:<evento>`); `POST /tickets/:id/comments/:evento/notice` reintenta sin duplicar
  (nueva clave `:rN` solo si el intento anterior fue `failed` o `skipped`).
- **Portal de la empresa:** el hilo se refresca solo (30 s y al volver a la pestaña).
- Estados que se pueden acreditar: `delivered`, `accepted` (aceptado por el proveedor; **no** prueba lectura),
  `pending`, `failed`, `skipped` (+ motivo), `no_recipient`, `not_recorded`.

## 3. Inventario cruzado (CRM + Core)

| Capacidad | Estado | Notas |
|---|---|---|
| Ciclo de estados y transiciones | Existe | open → in_progress ⇄ waiting_customer → resolved → closed |
| Historial con actor, notas internas | Existe | |
| Prioridad manual; alta automática en Business/Enterprise | Existe | la empresa no la ve |
| Alta, respuesta y reapertura desde el panel de la empresa | Existe | aislamiento por tenant probado |
| Avisos al solicitante (recibido, respuesta, resuelto, reabierto) | Existe | ahora con estado acreditable |
| Alertas internas (creado, urgente, reabierto) | Existe | |
| Filtros por estado/prioridad, búsqueda, orden, resumen | Existe | |
| Responsable | **Incompleto** | texto libre; no se valida contra operadores; sin «mis tickets» |
| «Esperando al cliente» | **Incompleto** | el agente lo cambia a mano al responder; el CRM no lo propone |
| **Aviso al equipo cuando el cliente responde** | **Falta** | una respuesta del cliente no genera alerta ni cambia la cola |
| Colas (por categoría, equipo, plan) | **Falta** | solo filtros; sin cola de entrada ni reparto |
| Plazos de atención (primera respuesta, resolución, vencidos, pausa en «esperando cliente») | **Falta** | `Ticket` no guarda fechas límite |
| Respuestas predefinidas con variables | **Falta** | |
| Adjuntos en tickets | **Falta** | |
| Fusionar/relacionar tickets, reasignación en bloque | **Falta** | |
| Entrada por correo y valoración al cerrar | **Falta** | |
| Métricas de atención (tiempos, carga por agente) | **Falta** | |

## 4. Prioridad propuesta para la siguiente entrega

No he encontrado en el repositorio una «tabla de prioridades» específica de soporte; la más cercana es
`INFORME_RESULTADOS_OVERNIGHT.md` §8, que no trata colas ni plazos. Propongo este orden, a confirmar:

1. **Aviso al equipo cuando el cliente responde** + paso automático a «En curso» (ya existe) y alerta (falta). Es lo que evita que el equipo no vea contestaciones.
2. **Colas:** vistas «Sin asignar», «Mis tickets» y «Esperando al cliente» con contadores; responsable validado contra operadores. Sin migración.
3. **Plazos de atención:** objetivo de primera respuesta y resolución por prioridad/plan, indicador de vencimiento y pausa en «esperando cliente». Requiere migración (campos de fecha límite) → aprobación.
4. **Herramientas del agente:** respuestas predefinidas, vista previa de lo que verá el cliente y adjuntos.
