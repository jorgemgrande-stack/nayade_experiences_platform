# Guion para repetir la conexión con una cuenta real de Zadarma

PR #1293 (borrador). **Se ejecuta solo cuando Zadarma habilite la cuenta y Dirección lo autorice por escrito.** Hasta entonces la integración sigue en simulación (`ZADARMA_MODE=simulated`) y nada de este guion se ha hecho. Actualizado el 15/12/2026 al modelo vigente; sustituye el orden y las pruebas de `PILOTO.md` (secciones 3, 5 y 6) donde difieran.

## 0. Antes de empezar (todo lo decide Dirección)
- [ ] Respuesta de Zadarma al ticket #907940 (modalidad de distribuidor). Sin ella solo se ejecutan las pruebas con **cuenta existente** (R1–R10).
- [ ] Empresa del piloto elegida, con licencias `voice-ai` y `whatsapp-ai` y una cuenta de Zadarma **propia** (no la de Big Elephant).
- [ ] Clave y secreto de la API de esa cuenta. Nunca en el chat, en el repositorio ni en capturas: solo se escriben en el panel de la empresa.
- [ ] Autorización expresa y por escrito, **prueba por prueba**, para cualquier gasto: saldo, SMS reales y llamadas de prueba. **Elephant no compra numeración +34**: si hace falta un número nuevo, lo contrata la propia empresa en Zadarma, a su nombre.
- [ ] Un móvil propio para llamadas y SMS, y una cuenta de Vapi si se prueba R7.

## 1. Preparar el entorno (sin efectos reales)
1. Migraciones a mano (`PILOTO.md`, sección 3): registro `0022` y empresa `0102`. Nunca corren al arrancar.
2. Plano de control: desplegado con la ruta `/cp/v1/telephony` y, en su servicio, las mismas variables `ZADARMA_*` que el Core (calcula con ellas lo «efectivo»).
3. Core con `ZADARMA_MODE=live`, `PROVIDER_ACCOUNT_CLAIM_URL`, `SUPPORT_JWT_SECRET` y `ZADARMA_MODALITIES=existing_account`. `ZADARMA_ORDER_COUNTRIES` vacío.
4. Panel central › Telefonía › Proveedor: modo «simulación», modalidad «cuenta existente», ningún país, ninguna empresa piloto. El modo efectivo es el menor entre entorno y central, así que todavía no hay nada real.
5. **Parada:** la empresa debe ver el asistente y ninguna acción con efecto. Si algo permite comprar, registrar o enviar, no se sigue.
6. Con autorización: en el entorno `ZADARMA_PILOT_TENANTS=<empresa>` y `ZADARMA_REAL_ACTIONS=1`; en el panel central, modo «real» y la misma empresa como piloto. Hacen falta **las dos** autorizaciones. `ZADARMA_SMS_ENABLED=1` solo para R9.
7. Copia de seguridad de la empresa y anotar el SHA desplegado.

## 2. Orden de las pruebas
De menos a más riesgo. Tras cada una: captura con prefijo `real-` y una línea de resultado en el PR.

| Id | Prueba | Coste | Qué se hace | Se para si… |
|---|---|---|---|---|
| R1 | Conectar la cuenta existente | ninguno | Asistente › paso 1 «Ya tengo una cuenta de Zadarma» › claves. Comprobar saldo, tarifa y números | saldo o números no coinciden con el panel de Zadarma |
| R2 | Identificador estable de la cuenta | ninguno | Con dos claves de la misma cuenta comparar `pbx_id` o la lista de SIP | no existe identificador estable: **no se abre a más empresas** hasta resolverlo |
| R3 | Permisos efectivos y campos sin verificar | ninguno | Tarifa (periodicidad, caducidad), estadísticas (sentido, coste, zona horaria de `call_start`), límites de peticiones | algún campo no significa lo que mostramos: se oculta antes de seguir |
| R4 | Número español contratado por la empresa | lo paga la empresa en Zadarma | La empresa lo contrata y documenta en Zadarma; en el asistente «Ya lo he contratado» y «Comprobar mis números» | el número no aparece o aparece con datos erróneos |
| R5 | Centralita | ninguno | «Aplicar» dos veces | la segunda aplicación crea algo nuevo |
| R6 | Avisos firmados | una llamada entrante | Webhook `https://<dominio>/api/zadarma/webhook`; una sola fila, firma válida, firma ajena rechazada | la firma no valida con ninguna codificación |
| R7 | Voice AI (SIP + Vapi) y transferencia | llamada | Troncal `sip.zadarma.com:5061` TLS; audio en ambos sentidos y `transferCall` | sin audio o transferencia no válida |
| R8 | Telefonía del CRM (teléfono web) | llamada | Llamada desde el navegador a un móvil propio | falta audio en un sentido |
| R9 | SMS (requiere numeración compatible) | **gasta saldo** | Un SMS a un móvil propio; «aceptado» frente a «entregado» y entrante | sin saldo o remitente no aprobado |
| R10 | WhatsApp AI y Meta | según el número | Elegir el número sincronizado en el asistente de WhatsApp; verificación de Meta | app de Meta sin aprobar: pasos manuales |
| R11 | Desconectar y reconectar | ninguno | Desconectar, recargar, reconectar | se pierden asignaciones |
| P1 | Alta de otra empresa por la API de distribuidor | ninguno | Solo con acceso de distribuidor y autorización: activar la modalidad en entorno y panel central | permisos distintos de los descritos |
| P2 | Alta por enlace de socio | ninguno | Solo si Zadarma la confirma: URL pública de socio en el panel central. La aplicación **no** completa sola la confirmación de esta vía | no se puede verificar la titularidad |
| C1 | Comisiones | ninguno | Importar el primer CSV real de Zadarma en vista previa (`dryRun`) y conciliar | columnas o importes distintos de los esperados |

## 3. Capturas
Repetir con la cuenta real las 11 del informe (proveedor central, empresas, comisiones, activación, vinculación, contratación guiada, sincronización, panel, WhatsApp AI, Voice AI y métricas), ocultando claves, correos y números ajenos a la empresa piloto.

## 4. Retroceso
- Panel central en «apagado», o quitar la empresa de `ZADARMA_PILOT_TENANTS`: cierra todo efecto real sin tocar datos.
- Volver a simulación: `ZADARMA_MODE=simulated` y vaciar las tablas `zadarma_*` de la empresa y `tenant_provider_accounts` del registro.
- Un SMS enviado o un gasto en Zadarma **no se deshacen** desde Elephant.

## 5. Al terminar
Actualizar la matriz de `ENTREGA.md` (*verificado con Zadarma real* / *falla* / *no probado*) y dejar la empresa autorizada solo mientras dure el piloto.
