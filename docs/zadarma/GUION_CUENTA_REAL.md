# Guion para repetir la conexión con una cuenta real de Zadarma

PR #1293 (borrador). **Se ejecuta solo cuando Zadarma habilite la cuenta y Dirección lo autorice por escrito.** Hasta entonces la integración sigue en simulación (`ZADARMA_MODE=simulated`) y nada de este guion se ha hecho. Las pruebas E1–E8 y su evidencia esperada están en `PILOTO.md`, sección 5; este documento es el orden de ejecución y los puntos de parada.

## 0. Antes de empezar (todo lo decide Dirección)
- [ ] Empresa del piloto elegida, con licencias `voice-ai` y `whatsapp-ai` y una cuenta de Zadarma **propia** (no la de Big Elephant).
- [ ] Clave y secreto de la API de esa cuenta, entregados por Dirección. Nunca en el chat, en el repositorio ni en capturas: solo se escriben en el panel de la empresa (Telefonía › Conectar mi cuenta).
- [ ] Autorización expresa y por escrito, **prueba por prueba**, para cualquier gasto: compra de un +34 (E7), recarga de saldo, SMS reales (E6) y llamadas de prueba (E4, E5).
- [ ] Un móvil propio con recepción para llamadas y SMS, y una cuenta de Vapi si se prueba E5.
- [ ] Respuesta de Zadarma al ticket #907940 solo si se van a probar P1 y P2 (acceso de distribuidor).

## 1. Preparar el entorno (sin efectos reales)
1. Migraciones y orden de activación: `PILOTO.md`, sección 3, pasos 1 a 3. Las migraciones se aplican a mano, nunca al arrancar.
2. Paso 4: Core con `ZADARMA_MODE=live`, `PROVIDER_ACCOUNT_CLAIM_URL` y `SUPPORT_JWT_SECRET`. **Parada:** el panel debe decir «cerrado: falta la autorización de esta empresa» al intentar comprar. Si deja comprar, no se sigue.
3. Paso 5: `ZADARMA_PILOT_TENANTS=<id de la empresa>` y `ZADARMA_REAL_ACTIONS=1`. `ZADARMA_SMS_ENABLED=1` solo si va a probarse SMS.
4. Hacer una copia de seguridad de la empresa y anotar el SHA desplegado.

## 2. Orden de las pruebas
Siempre de menos a más riesgo. Tras cada una: captura con el mismo nombre que en el índice de simulación pero con prefijo `real-`, y una línea de resultado en el PR.

| Orden | Prueba | Coste | Qué se hace | Se para si… |
|---|---|---|---|---|
| 1 | E1 · Conectar la cuenta | ninguno (consulta de saldo) | Telefonía › «¿Ya tienes cuenta de Zadarma?» › Conectar mi cuenta. Pulsar «Actualizar desde Zadarma» | el saldo o los números no coinciden con los del panel de Zadarma |
| 2 | E1b · Identificador estable | ninguno | Regenerar la clave en Ajustes › Integraciones y API y comparar `pbx_id` o la lista de SIP con las dos claves | no hay identificador estable: se anota y se decide con Dirección cómo reservar la cuenta |
| 3 | E3 · Centralita | ninguno | «Aplicar» dos veces | la segunda aplicación crea algo nuevo (debe decir «sin cambios») |
| 4 | E2 · Avisos firmados | una llamada entrante a un +34 que ya tenga la cuenta | Configurar el webhook `https://<dominio>/api/zadarma/webhook`, llamar, comprobar una sola fila de llamada, firma válida y rechazo de una firma ajena (`demo-webhook.ts` sirve de modelo con el secreto real) | la firma no valida con ninguna de las dos codificaciones |
| 5 | E4 · Teléfono web | llamada a un móvil propio | Telefonía › Centralita › Teléfono web | falta audio en un sentido |
| 6 | E5 · SIP con Vapi | llamada y transferencia | Troncal `sip.zadarma.com:5061` TLS, entrante y `transferCall`; anotar el formato real | |
| 7 | E6 · SMS | **gasta saldo** | Un SMS a un móvil propio; comprobar «aceptado» frente a «entregado» y el entrante | no hay saldo o el remitente no está aprobado |
| 8 | E7 · Compra de un +34 | **compra real** | Con y sin documentación del titular; una sola compra al repetir; coste igual al mostrado | el coste difiere del mostrado: no se repite |
| 9 | E8 · Meta / WhatsApp AI | según el número | Con el +34 activo, «Conectar con Meta» o los pasos manuales | la app de Meta no está aprobada: se usan los pasos manuales |
| 10 | Desconexión y reconexión | ninguno | Desconectar, recargar, reconectar con la misma clave; asignaciones intactas | se pierden asignaciones |

Las pruebas P1 y P2 solo si hay acceso de distribuidor.

## 3. Capturas que hay que rehacer con la cuenta real
Las mismas pantallas que en el simulador (`capturas/INDICE.md`): Telefonía y Mis números, Voice, WhatsApp AI, Centralita y SMS, en escritorio y a 390 px, más el marketplace de una empresa con el módulo y otra que puede contratarlo. Ocultar claves, correos y números reales que no sean de la empresa del piloto antes de guardarlas.

## 4. Retroceso
- Quitar la empresa de `ZADARMA_PILOT_TENANTS` vuelve a cerrar todo efecto real sin tocar datos.
- Para volver a simulación: `ZADARMA_MODE=simulated` y vaciar las tablas `zadarma_*` de la empresa y `tenant_provider_accounts` del registro.
- Un número comprado o un SMS enviado **no se deshacen** desde el panel: por eso cada uno exige autorización previa.

## 5. Al terminar
Actualizar la tabla de `PILOTO.md` con el estado de cada prueba (*verificado con Zadarma real* / *falla* / *no probado*), enlazar las capturas `real-*` en el PR y dejar la integración con la empresa autorizada solo mientras dure el piloto.
