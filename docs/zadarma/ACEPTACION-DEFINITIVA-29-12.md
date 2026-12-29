# Aceptación definitiva · Elephant Voice + Reception AI (Elea) · 29/12

Documento ÚNICO y ejecutable paso a paso. Sustituye el bloque 9 de `RECORRIDO-ACEPTACION-REAL-28-12.md` (los bloques 1–8c de ese recorrido siguen valiendo para la centralita). Se ejecuta SOLO con Jorge presente, en big-elephant. Nada de lo siguiente se ha hecho todavía: todo lo marcado «desarrollo» está probado con datos sintéticos; **nada está verificado con una llamada real**.

## Arquitectura recomendada y alternativas (resumen; detalle en `docs/reception-ai/ZADARMA-VAPI-DESTINO-SIP.md`)

Flujo: cliente → número virtual <número virtual de la empresa> → escenario 11 de Zadarma → 100 y 101 a la vez (20 s) → 103 → desvío SIP → Vapi (recurso «Elea · atención telefónica») → Elea → historial en Big Elephant.

| Opción | Destino de la 103 | Recursos nuevos en Vapi | Cuándo |
|---|---|---|---|
| **1. SIP nativo (primera)** | `<ID-secreto>@sip.vapi.ai` (la dirección SIP nativa que ya tiene el recurso de Elea, sin «sip:») | **Ninguno** | Primero. Aprovecha el recurso existente. |
| 2. BYO con número virtual | `+<NÚMERO-VIRTUAL>@sip.vapi.ai` | credencial `byo-sip-trunk` + número `byo-phone-number` | Solo si Zadarma rechaza un destino que no sea el número virtual. |
| 3. BYO con credencial en el host | `<NÚMERO-VIRTUAL-SIN-+>@<ID-credencial>.sip.vapi.ai` | los mismos | Solo si con la 2 Vapi no encuentra el número. |

Por qué la 1 es la primera: es la única que no crea ni modifica nada en Vapi, el recurso ya existe y activo, el SIP nativo de Vapi no pide autenticación ni registro (documentación de Vapi) y el desvío de Zadarma a un servidor SIP externo es gratuito y está confirmado por el soporte de Zadarma. **Es una hipótesis, no un hecho:** Zadarma confirmó el formato con número virtual; que acepte otro usuario SIP en el desvío de la 103 solo se sabe al guardarlo/probarlo. El identificador SIP es un secreto: no se pega en chats, capturas ni documentos.

Puntos que SOLO resuelve la llamada real (no se declaran confirmados): (a) que Zadarma guarde el destino nativo; (b) que Vapi atienda sin 401/403/404; (c) si el «+» importa (solo en las opciones 2/3); (d) si el segundo tramo de 60 s limita la conversación o solo el timbrado; (e) el número de llamante que ve Elea; (f) región EU o US del recurso (el recurso actual es `sip.vapi.ai`, US; la UE exige plan Premier según Vapi).

Semántica de los 60 s: en el escenario 11 el tiempo de la segunda etapa es el de espera/timbrado antes de pasar a la siguiente acción. **Hipótesis:** no corta una llamada ya contestada. Se comprueba en la prueba K con una conversación de más de 70 s. Si la corta, se pone el tramo en el máximo permitido o se reordena.

## A. Comprobaciones previas
1. Ninguna otra persona con la extensión 100 abierta; una sola pestaña de Centralita.
2. Coordinador confirma que el código de #PR de esta misión está publicado en LIVE y production y que las pantallas de Voice y Reception AI cargan.
3. Voice activa en LIVE (requiere conector Zadarma real: decisión de Dirección). Reception AI con asistente conectado.
4. En Vapi: el recurso «Elea · atención telefónica» está activo y el asistente Elea figura asignado al recurso; si el recurso no tiene asistente, Vapi rechaza la llamada (esto es lo esperado con el interruptor apagado). El webhook (informe de fin de llamada) apunta a Big Elephant.
5. No hay llamadas en curso. Saldo de Zadarma y de Vapi suficientes (ver estimación de coste al final).

## B. Copia de la configuración existente (antes de tocar nada)
- Zadarma: captura del escenario 11 (etapas, extensiones, tiempos), del desvío de la 103 (estado, condición, destino) y de las extensiones 100–103. Guardar fuera del repositorio.
- Vapi: captura del recurso telefónico (nombre, proveedor, asistente asignado: **vacío o Elea**, servidor) y del asistente Elea. No copiar el SIP completo en ningún documento.
- Big Elephant: estado de Reception AI («Pendiente», pasos) y de Voice.

## C. Configuración exacta que habrá que realizar (la hace Jorge; nada se aplica antes)
Zadarma (Mi Centralita):
1. Extensión 103: conectar (hoy desconectada) y activar su desvío: condición **«Siempre»**, tipo **«Servidor externo (SIP URI)»**, destino = opción 1.
2. Escenario 11: etapa 1 = 100 + 101, espera 20 s; etapa 2 = 103, espera 60 s. Guardar y aplicar.
Vapi: nada que crear en la opción 1. Asignar el asistente Elea al recurso SIP **solo en el paso S** (hasta entonces Vapi rechaza la llamada sin consumo).

## D. Datos que habrá que introducir y de dónde salen (sin publicar secretos)
- ID SIP nativo del recurso de Elea: panel de Vapi → Phone Numbers → «Elea · atención telefónica» (se copia y pega; nunca por chat).
- Número virtual: Zadarma → Números (<número virtual de la empresa>).
- Clave y secreto de webhook de Vapi: ya están en la bóveda de la empresa (Configuración › Integraciones). No se vuelven a introducir.
- Teléfono humano de transferencia (opción de Reception AI): móvil de una persona, **nunca** el número virtual ni la 103 (el panel y el asistente lo rechazan: provocaría un bucle).

## E–R. Pruebas (cada una: acción · esperado · aceptación · señal de fallo · recuperación)

| # | Prueba | Acción | Esperado y criterio de aceptación | Señal de fallo | Recuperación |
|---|---|---|---|---|---|
| E | Ordenador | Llamar al virtual desde un móvil; contestar en el ordenador (100) antes de 20 s | Suena 100 y 101; al contestar la otra deja de sonar; Historial: **Atendió: persona, ext. 100**; Elea no interviene; 1 llamada, 1 consumo | La 103 suena/aparece; dos registros | Revertir escenario (T) |
| F | iPhone | Igual, contestar en el iPhone (101) | **Atendió: persona, 101**; sin pérdida ni pendiente | Sin audio / duplicado | Revisar registro 101 |
| G | Varias pestañas | Dos pestañas de Centralita, una oculta | Suena una vez; se contesta desde la visible; sin duplicados | Dos avisos/registros | Cerrar pestañas sobrantes |
| H | Perdida | Llamar y NO contestar nada (tras 20 s la pasa a la 103: ver K). Para probar la perdida pura, **desactivar antes el desvío de la 103** | Una llamada perdida y un pendiente | Más de un pendiente | Anular duplicados |
| I | Devolución | Desde Pendientes llamar al número; anotar | Saliente desde 100; el pendiente conserva el intento; no se cierra solo | Se cierra solo | Reabrir a mano |
| J | 20 segundos | Llamar y contestar justo en el segundo ~19 y, en otra llamada, a los 22 s | A los 19 s contesta la persona y la 103 no suena; a los 22 s ya está en la 103 | Elea contesta con persona atendiendo; ambos | Ajustar tiempo de la etapa 1 |
| K | Elea recibe | Con el desvío de la 103 activo y el asistente asignado al recurso: llamar y no contestar 20 s | Elea saluda con el saludo aprobado; la conversación aguanta **más de 70 s** (semántica de los 60 s); Historial: **Atendió: Elea** (vínculo inferido o firme) con resumen y, si procede, transcripción | 401/403/404, silencio, corte a los 60 s, Vapi sin llamada | Opción 2 → 3 (apartado de alternativas) o revertir (T) |
| L | Knowledge | Preguntar por un dato que SÍ está en el conocimiento y por uno que NO | Responde con lo autorizado; ante lo que no sabe lo dice y ofrece solicitud/humano; no inventa precios | Inventa un dato | Apagar Knowledge de la empresa; revisar fuentes |
| M | Transferencia | Pedir «hablar con una persona» con alguien disponible (móvil humano configurado) | Elea avisa y transfiere; suena el móvil, **no** vuelve a la 103; Historial muestra el resultado; sin bucle | Vuelve a Elea / silencio | Quitar la transferencia (panel) |
| N | Sin humano | Pedir una persona sin nadie disponible | Elea lo dice y ofrece dejar una solicitud de devolución; queda registrada y como pendiente | Cuelga o silencia | Revisar plan de respaldo |
| O | Fallo de IA | Quitar el asistente del recurso (Vapi) y llamar | La llamada no se atiende (Zadarma no tiene ruta alternativa) y el panel muestra «desvío fallido, llegó a la 103»; **sin consumo de Vapi** | Cobro de Vapi | Reasignar asistente |
| P | Historial | Revisar columna «Atendió» y detalle de las llamadas E–O | Cada una con su identidad correcta; la coincidencia ambigua = «Sin identificar» | Atribución errónea | Corregir a mano (conciliar) |
| Q | Registro comercial | Revisar contacto, solicitud/oportunidad, resumen, transcripción y consumo | Contacto/solicitud creados sin duplicados; resumen presente; consumo = una llamada | Duplicados | Fusionar a mano |
| R | Sin duplicados/bucles | Contar registros de E–O | Una llamada = un registro y un consumo; sin llamadas circulares | Duplicado | Informar y revertir |

## S. Activación definitiva
Solo si E–R pasan: Jorge decide. Se activa Reception AI en producción (interruptor de la empresa) y se mantiene el desvío de la 103 + escenario 11. Se anota la fecha y quién lo activó. Las llamadas reales a partir de aquí consumen crédito de Vapi.

## T. Reversión inmediata (si falla cualquier prueba)
1. Zadarma: desactivar el desvío de la 103 (o desconectar la extensión) → la llamada vuelve a ser solo humana (100+101).
2. Zadarma: dejar el escenario 11 como estaba en la copia (B) (etapas 101 y 100).
3. Vapi: quitar el asistente del recurso (rechaza sin consumo); no se borra ningún recurso.
4. Big Elephant: apagar el interruptor de Reception AI; las pantallas indican «desactivado».
Con 1+2 la centralita queda exactamente como antes de la sesión.

## Tiempo y coste estimados (estimaciones, no precios confirmados)
Tiempo de sesión: 60–90 min (E–J 30 min, K–R 40 min, S/T 10 min). Llamadas de prueba: unas 12–15, de 20 s a 2 min; la K de más de 70 s. Zadarma: desvío SIP externo gratuito (confirmado en el ticket); el tramo entrante a móviles/ordenador es del plan y los 100/101 internos no cuestan; las salientes de devolución (I) se tarifican como salientes normales. Vapi: se factura por minuto de conversación de Elea; el coste exacto por minuto depende del plan y del modelo y **no está confirmado**: se estima de un orden de pocos euros para toda la sesión. Confirmar el saldo antes de empezar.
