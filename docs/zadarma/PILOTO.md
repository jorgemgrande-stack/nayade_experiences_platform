# Zadarma en Elephant Connect — preparación del piloto real

Estado de partida: PR #1293 en borrador, sin fusionar. Todo lo de este documento está **implementado y probado en simulación**; **nada se ha verificado con Zadarma real**.

## 1. Entorno de pruebas local (reproducible, datos ficticios)

| Pieza | Cómo |
|---|---|
| MySQL de pruebas | contenedor propio (`mysql:8.0`, puerto 33610); bases `registro_demo` (registro) y `es_demo` (empresa) |
| Empresa y operador | `scripts/zadarma/demo-provision.ts`: crea la empresa `demo`, aplica la migración de registro, licencias `voice-ai` y `whatsapp-ai`, usuario `operador@demo.example` |
| Servidor | `TENANT_MODE=multi`, `CAPABILITY_ENFORCEMENT=on`, `ZADARMA_MODE=simulated`, `ZADARMA_SMS_ENABLED=1`; `tsx server/_core/index.ts` |
| Acceso | `scripts/zadarma/demo-proxy.cjs`: el Core rechaza `*.localhost` a propósito, así que el proxy reescribe `Host`/`Origin` a `demo.elephantsource.es` |
| Avisos ficticios | `scripts/zadarma/demo-webhook.ts llamadas|sms`: avisos firmados con el secreto simulado |

Lo simulado: Zadarma entero (cuenta, números, documentos, centralita, SMS) vive en memoria del proceso; al reiniciar hay que vaciar las tablas `zadarma_*` de la empresa y la tabla `tenant_provider_accounts` del registro. El código de confirmación (483920) y los botones «Zadarma aprueba/rechaza» solo existen en modo simulado.

## 2. Empresa del piloto

- En pruebas: empresa `demo` («Empresa de prueba»).
- En el piloto real: la elige Dirección; se autoriza únicamente con `ZADARMA_PILOT_TENANTS=<id de empresa>` (variable de la plataforma, la empresa no puede cambiarla).

## 3. Orden de activación

1. **Migración del registro 0021** (`tenant_provider_accounts`): `scripts/registry-migrate.ts` en plan; después `--execute --confirm-database`. Es aditiva.
2. **Plano de control** con el endpoint `POST /cp/v1/internal/provider-accounts/claim` y el mismo `SUPPORT_JWT_SECRET` que el Core. Sin él, el Core falla cerrado (no vincula cuentas).
3. **Core** con la migración de empresa (número que se asigna al fusionar, 0102 libre hoy; nunca en el arranque) y `ZADARMA_MODE=live`, `PROVIDER_ACCOUNT_CLAIM_URL`, `SUPPORT_JWT_SECRET`.
4. **Autorizar a la empresa**: `ZADARMA_PILOT_TENANTS=<empresa>` y `ZADARMA_REAL_ACTIONS=1`. `ZADARMA_SMS_ENABLED=1` solo cuando se vaya a probar SMS.
5. Webhook en Zadarma apuntando a `https://<dominio de la empresa>/api/zadarma/webhook`.

Sin los pasos 4, el modo real queda cerrado: compra, alta, centralita, llamadas y SMS responden «cerrado: falta la autorización».

## 4. Pruebas que pueden empezar YA con una cuenta de Zadarma existente

Nueva vía en el panel: **Telefonía › «¿Ya tienes cuenta de Zadarma?» › Conectar mi cuenta** (clave y secreto de Zadarma › Ajustes › Integraciones y API). Se comprueba contra Zadarma (saldo), se reserva la cuenta en el índice global (una cuenta, una empresa) y solo entonces se guardan las claves en la bóveda.

| Caso | Qué se comprueba | Efecto real |
|---|---|---|
| E1 Conexión | claves válidas → activa y saldo; claves erróneas → rechazo claro; misma clave en otra empresa → rechazo | ninguno |
| E2 Webhook | firma (hex frente a binario), `NOTIFY_START/INTERNAL/END`, DOCUMENT no llega por aviso (se consulta) | llamada de prueba |
| E3 Centralita | extensiones y grupo/cola (forma del JSON de grupos), aplicar dos veces sin duplicar | cambios en la cuenta |
| E4 WebRTC | clave de teléfono web, registro y llamada desde navegador | llamada |
| E5 SIP con Vapi | troncal propio `sip.zadarma.com:5061` TLS; el formato de `transferCall` está sin verificar | llamada |
| E6 SMS | «aceptado» frente a «entregado», zona horaria de `call_start` | SMS (autorizado) |
| E7 Compra de un +34 | coste real, documentos reales del titular, estado de la numeración | **compra con saldo real: solo con autorización expresa** |
| E8 Meta (WhatsApp AI) | verificación del número en Meta; el registro embebido necesita la app de Meta configurada (#1284) | alta en Meta |

## 5. Pruebas que esperan a la solicitud #907940 (acceso de distribuidor)

- Alta automática de la cuenta de otra empresa (`reseller/*`) y obtención de sus claves.
- Confirmación por código/enlace en el alta real y localización por correo tras un timeout.
- Claves del usuario creado por el distribuidor y comprobación de titularidad.

Hasta entonces `registerAccount` responde que falta el acceso de distribuidor y la única vía real es la sección 4.

## 6. Casos preparados

- **Webhook**: `demo-webhook.ts` reproduce llamada multi-extensión atendida, llamada perdida y SMS entrante; sustituir el secreto simulado por el de la cuenta real y comparar las dos codificaciones de firma.
- **WebRTC**: tras E1, pedir clave de teléfono web desde Voz y llamar a un móvil propio.
- **SIP + Vapi**: crear la extensión SIP, registrar el troncal en Vapi y marcar; anotar el formato real de transferencia.
- **Meta**: con el +34 activo, seguir los pasos de «Conectar WhatsApp» y verificar el código de Meta.
