# Aceptación y activación · Elephant Voice + Reception AI (Elea)

Documento **único y autosuficiente**. Se ejecuta solo con Jorge presente, en big-elephant. Nada de lo descrito se ha hecho todavía en los proveedores y **nada está verificado con una llamada real**.

El recorrido principal es el único que hay que seguir. Las alternativas están en el Anexo A y solo se usan si el paso que las cita falla.

## Recorrido de una llamada

Cliente → número virtual → escenario 11 de Zadarma → extensiones 100 y 101 a la vez (20 s) → extensión 103 → desvío SIP `+<NÚMERO-VIRTUAL>@<ID-CREDENCIAL>.sip.vapi.ai` → número de la troncal en Vapi (región US) → Elea → historial de Big Elephant.

## Lo que hay que saber antes

- Elea está conectada en «Llamadas IA». Reception AI reutiliza ese asistente: **no se crea otro** ni se vuelven a introducir claves.
- Zadarma usa el número virtual como identificador de llamante. **No cuente con ver el número del cliente en Elea**; esas llamadas no se asocian solas a ningún cliente.
- Que la centralita dé una llamada por contestada **no significa** que el cliente fuera atendido.
- Hoy existen las extensiones 100 y 101. La 103 hay que crearla.

## 0. Preparación (sin coste)

| # | Acción | Correcto si |
|---|---|---|
| 0.1 | El Coordinador confirma el SHA servido en production e incluye las correcciones de Voice | Las pantallas «Llamadas IA», «Recepcionista IA» y «Telefonía» cargan |
| 0.2 | En «Mi Big Elephant» (CRM), marcar **Elephant Reception AI** (y Elephant Voice) como operativos («Completar configuración»). Hoy están concedidos sin cargo, «Pendiente de configuración»: así solo se puede preparar; las herramientas no se ejecutan, «Actualizar instrucciones» se rechaza con la recepcionista activada, Elea no se puede encender y «Conectar» no asigna el número. Lo hace un operador con permiso de activación; no enciende la atención | La suscripción los muestra activos |
| 0.3 | Elephant Phone: el número virtual figura sincronizado | Aparece en la lista de números |
| 0.4 | Captura del escenario 11, de las extensiones y de sus desvíos | Guardada fuera del repositorio |
| 0.5 | Captura en Vapi del asistente Elea y de los números que existan | Guardada; no copiar destinos SIP completos en documentos |
| 0.6 | Saldo suficiente en Zadarma y Vapi | Comprobado |

## 1. Vapi (sin coste)

1. Crear una credencial `byo-sip-trunk` con un gateway de **entrada** por cada subred de Zadarma (`inboundEnabled: true`, `outboundEnabled: false`):

| IP | Máscara |
|---|---|
| 185.45.152.0 | 24 |
| 185.45.154.0 | 24 |
| 185.45.155.0 | 24 |
| 195.122.19.0 | 27 |
| 103.109.103.64 | 28 |
| 91.203.21.0 | 27 |
| 31.31.222.192 | 27 |

2. Anotar el identificador de la credencial.
3. Crear un número `byo-phone-number` con `+<NÚMERO-VIRTUAL>` (idéntico, con «+»), `numberE164CheckEnabled: false` y esa credencial. **Sin asistente**: sin él, Vapi rechaza las llamadas y no hay consumo.

## 2. Zadarma (sin coste)

1. Mi Centralita → Extensiones: crear la 103.
2. Extensión 103 → «Desvío y correo de voz» → activar, condición «Siempre», tipo «Servidor externo (SIP URI)» → `+<NÚMERO-VIRTUAL>@<ID-CREDENCIAL>.sip.vapi.ai`. Si el panel no admite ese formato: Anexo A.1.
3. Escenario 11: etapa 1 = 100 + 101, 20 s; etapa 2 = 103, 60 s. Guardar y aplicar.

## 3. Big Elephant (sin coste hasta el paso 3.6)

1. «Recepcionista IA»: revisar nombre, saludo, descripción, horarios y conocimiento, y activar la recepcionista. El chat no se publica en ningún sitio por este recorrido.
2. Opcional, para que Elea consulte el conocimiento: «Conocimiento» › Asistentes → «Herramienta de voz».
3. Opcional, para que Elea pase llamadas a personas: en «Recepcionista IA», activar «Pasar la llamada a un teléfono del equipo» con el móvil de una persona (nunca el número virtual ni la 103); después, en «Llamadas IA», elegir en «Pasar llamadas de Elea a una persona» el móvil o la extensión 100/101. Las solicitudes en el CRM y las devoluciones de llamada que permita «Recepcionista IA» llegan a la voz de Elea al actualizar sus instrucciones (paso siguiente).
4. «Llamadas IA»: **«Actualizar instrucciones de Elea»**. Si Vapi lo rechaza, anotar el código y no continuar con la transferencia.
5. «Llamadas IA»: la tarjeta de atención telefónica muestra `+<NÚMERO-VIRTUAL>@<ID-CREDENCIAL>.sip.vapi.ai`.
6. Pulsar **«Encender a Elea»**. Desde aquí cada minuto de conversación se factura.

## 4. Pruebas

| # | Acción | Esperado | Si falla |
|---|---|---|---|
| E | Llamar y contestar en el ordenador (100) antes de 20 s | Atiende una persona; Elea no interviene; un solo registro | Reversión |
| F | Igual, contestando en el iPhone (101) | Igual, con 101 | Revisar el registro de la 101 |
| G | Dos pestañas de Centralita, una oculta | Suena y se registra una sola vez | Cerrar pestañas |
| H | Con el desvío de la 103 desactivado, no contestar | Una llamada perdida y un pendiente | Anular duplicados; reactivar el desvío |
| I | Devolver desde Pendientes | El intento queda anotado y no se cierra solo | Reabrir a mano |
| J | Contestar hacia el segundo 19 y, en otra llamada, a los 22 s | A los 19 s atiende la persona; a los 22 s ya está en la 103 | Ajustar la etapa 1 |
| K | No contestar; hablar con Elea **más de 70 s** | Elea saluda, la llamada no se corta, queda resumen | 401/403: revisar gateways e ID. Sin llamada en Vapi: Anexo A.1. Corte a los 60 s: ampliar la etapa 2 |
| L | Preguntar un dato que está en el conocimiento y otro que no | Responde el primero; del segundo dice que no lo sabe | Apagar «Herramienta de voz» |
| M | Pedir hablar con una persona, con alguien disponible | Suena el destino elegido y **contesta**; sin bucle. El aviso del panel solo acredita que la transferencia se inició | Cambiar el destino por un móvil y actualizar instrucciones |
| N | Pedir una persona fuera del horario del equipo | Elea pide nombre y teléfono, crea **una** solicitud en el CRM y solo entonces la confirma; si falla, lo dice y la llamada queda «Pendiente de revisión» | Comprobar «Solicitudes» activadas, recepcionista activada e instrucciones actualizadas |
| O | Quitar Elea del número («Apagar a Elea») y llamar | No la atiende la IA; sin consumo de Vapi | Revisar el número en Vapi |
| P | Revisar historial y detalle de las llamadas | Cada una con su identidad; lo no vinculado queda «pendiente de conciliación» | Conciliar a mano |
| Q | Telefonía › Pendientes | Las llamadas que la IA no atendió bien aparecen en «Llamadas que la IA no llegó a atender» o como pendiente, una sola vez | Anotar la llamada y revisar |
| R | Contar registros y consumos | Una llamada = un registro y un consumo | Reversión e informar |

## 5. Datos a anotar en la primera llamada

Identificador de la llamada en Vapi (enviarlo a su soporte), número de llamante recibido, hora de inicio, `X-CID`, motivo de fin, IP de origen del INVITE, `pbx_call_id` y hora en Zadarma, extensión que figura como contestada.

## 6. Activación definitiva

Solo si E–R pasan. Jorge decide y se anota fecha y hora. Se mantienen el desvío de la 103, el escenario 11 y Elea encendida.

## 7. Recuperación (con Elea ya activa)

- Vapi caído o sin saldo: desactivar el desvío de la 103. No hay ruta alternativa automática demostrada.
- Cada día: Telefonía › Pendientes, incluidas las llamadas que la IA no atendió.
- Error 401/403: revisar los gateways y el identificador de la credencial.

## 8. Reversión

1. Panel: «Apagar a Elea».
2. Zadarma: desactivar el desvío de la 103.
3. Zadarma: restaurar el escenario 11 según la captura 0.4.
4. Panel: desactivar la recepcionista.

No se borra ningún recurso. Con los pasos 2 y 3 la centralita queda como antes.

## Coste y tiempo (estimación, sin precios confirmados)

Sesión de 60 a 90 minutos y unas 12–15 llamadas. Vapi factura por minuto de conversación según el plan y el modelo; el precio por minuto no está confirmado.

---

## Anexo A · Alternativas (solo si el recorrido principal falla)

**A.1 · Zadarma no admite el identificador de credencial en el destino.** Usar `+<NÚMERO-VIRTUAL>@sip.vapi.ai` (formato de la guía de Zadarma). Vapi no lo ha confirmado.

**A.2 · Tampoco entra la llamada.** Destino SIP nativo del recurso «Elea · atención telefónica» (`<ID-secreto>@sip.vapi.ai`). No crea recursos, pero ningún proveedor ha confirmado este desvío. El identificador es un secreto. Con la troncal creada, ese destino se enciende con **«Encender a Elea por el destino SIP alternativo»**; «Apagar» la quita de todos los números.

**A.3 · La transferencia SIP a 100/101 no funciona.** Usar el móvil de una persona. El comportamiento del `refer` y del mensaje de respaldo no está documentado.

## Anexo B · Filas de la matriz que cierra cada paso

| Paso | Filas |
|---|---|
| 2 | A-02 |
| E, F, G | H-01, A-T-E, A-T-F, A-T-G, H-26 |
| H, I | A-T-H, A-T-I |
| J | H-02, H-03, A-14, A-T-J |
| K | A-01, A-11, A-12, A-14, B-04, B-09, B-10, H-04, A-T-K |
| L | C-01 a C-06, C-08, C-10, C-11, A-T-L |
| M | B-16, E-01, E-02, D-05, A-T-M |
| N, O | B-17, E-08, H-05, A-T-N, A-T-O |
| P, Q, R | D-11, B-11, B-12, H-18, A-T-P, A-T-Q, A-T-R |
| 6, 8 | G-14, A-T-S, A-T-T |
