# Zadarma en Elephant Connect — entrega (12/12/2026)

Rama `feat/zadarma-connect` (PR en borrador, sin fusionar). Todo está **apagado** salvo que se defina `ZADARMA_MODE=simulated|live`. No se ha comprado numeración, recargado saldo, enviado SMS ni hecho llamadas. No se tocó Stripe, Railway ni la cadena de publicación.

## 1. Qué se puede recorrer hoy (con `ZADARMA_MODE=simulated`)

| Módulo | Ruta | Estado |
|---|---|---|
| Mis números (alta de cuenta por código/enlace, zona → número → coste/requisitos → pedido, estados reservado/documentos/activo, asignaciones por módulo) | `/admin/atencion-comercial/mis-numeros` | Implementado · probado con simulación |
| Elephant Voice (asignar número, destino humano, plan SIP sin secretos, últimas llamadas) | `/admin/atencion-comercial/agente-ia/puesta-en-marcha` | Implementado · probado con simulación · audio SIP real y payloads de Vapi **pendientes de validación real** |
| WhatsApp AI («Usar mi número» / «Contratar un número», pasos Zadarma ≠ Meta) | `/admin/atencion-comercial/whatsapp` (pestaña Conexión) | Implementado · simulación · el botón «Conectar WhatsApp» lleva a los pasos Meta actuales (#1284 no está en esta base) |
| Centralita (número, extensiones, grupo, saludo, si nadie responde, aplicar con resultado por elemento, llamadas, perdidas, grabación, llamar, teléfono web) | `/admin/atencion-comercial/centralita` | Implementado · simulación · grupos con estrategia y audio WebRTC **pendientes de validación real** |
| SMS (remitente, destinatarios, plantillas, historial, bandeja solo si hay número con recepción) | `/admin/atencion-comercial/sms` (requiere `ZADARMA_SMS_ENABLED=1`) | Implementado · simulación |

Las pantallas se muestran en el menú solo si el modo no está apagado (`zadarma_enabled`) y cada módulo exige la capacidad `voice-ai` o `whatsapp-ai`.

## 2. Comprobaciones
- `vitest server/zadarma`: 7 archivos, 56 pruebas verdes (firma, pedidos idempotentes y timeout, webhooks duplicados/desordenados, llamada multi-extensión/perdida/grabación tardía, SMS sin recepción, dos empresas separadas, Centralita, puente Voice).
- `migrate.ts verify`: 102 migraciones válidas (`0102_zadarma_numeracion`; el número definitivo se asigna al fusionar).
- `tsc`: sin errores nuevos en archivos de Zadarma/telefonía (los ~35 existentes son previos).
- Pendiente en CI: la prueba «los procedimientos que usa el panel existen en el servidor» no pudo ejecutarse en local (falta `pdf-lib` en el `node_modules` enlazado).
- **No hecho:** capturas del navegador de los 4 recorridos, prueba MySQL real de `TenantDbZadarmaStore`, entorno de pruebas de Railway, Stripe TEST (no eran necesarios).

## 3. Decisiones
- **Reutilización de número:** un número por empresa con asignaciones independientes por módulo; quitar una no libera el número ni toca las demás. Los pedidos se registran antes de llamar a Zadarma y, tras timeout, se consulta el estado antes de repetir.
- **Voice:** Zadarma pone numeración/transporte (SIP `sip.zadarma.com:5061` TLS, `set_sip_id` hacia el motor); Vapi se mantiene como motor. Solo se construye el plan; nada se ejecuta contra Vapi.
- **Meta:** confirmación de correo Zadarma, validación del teléfono de contacto y verificación Meta son pasos distintos y se muestran separados.
- **Teléfono web:** clave WebRTC pedida al servidor (72 h); personalización y dominio en el panel de Zadarma.
- **Firma de avisos:** se aceptan las dos variantes (hex→base64 y binaria→base64) hasta capturar un aviso real.
- **Seguridad:** credenciales por empresa en la bóveda (proveedor `zadarma`, archivo sensible `catalog.ts`); credenciales de distribuidor solo en variables de entorno; aviso en `/api/zadarma/webhook` (montaje aislado en `server/_core/index.ts`).

## 4. Piloto mínimo (siguiente día)
1 cliente de prueba, 1 número +34, 1 centralita, 2 extensiones, con `ZADARMA_MODE=live` y `ZADARMA_REAL_ACTIONS` abierto solo para ese cliente:
1. Alta de cuenta y número (estado, documentos, coste). 2. Asignar a Centralita y Voice; 3. WhatsApp: código de registro y verificación Meta. 4. Llamada entrante (suenan 2 extensiones), saliente, transferencia a persona. 5. SMS solo si el número admite recepción.

## 5. Dependencias y la prueba que las desbloquea
| Dependencia | Necesita | Prueba |
|---|---|---|
| Alta de empresas y claves por API (`reseller/*`) | Acceso de distribuidor (ticket #907940) | Registrar una empresa de prueba y recuperar sus claves |
| Compra de número, estados y documentos reales | Cuenta Zadarma con saldo + autorización de compra | Pedir un +34 y ver el paso por documentos |
| Firma de avisos (hex vs binaria) | Cuenta existente | Capturar un aviso real y comparar con las dos variantes |
| Edición de grupos/colas (JSON) | Cuenta existente | Aplicar un grupo y comprobar firma y estrategia |
| Audio SIP con Vapi (BYO trunk, transferCall) | Cuenta existente + Vapi | Llamada real entrante y transferencia |
| Estados de entrega SMS | Cuenta existente | Zadarma no documenta entrega: solo «aceptado» y rechazados |
| Zona horaria de `call_start` | Cuenta existente | Comparar un aviso con la hora real |
| Teléfono web (audio, micrófono, dominio) | Cuenta existente | Llamada desde el navegador |

Con una cuenta Zadarma ya existente (sin distribuidor) se pueden validar: firma de avisos, grupos, SIP/Vapi, WebRTC y SMS. Solo el alta de empresas por API y las claves por empresa requieren distribuidor.

## 6. Qué solo existe en el panel de Zadarma
Nombres de extensión, horarios, audio del saludo (no hay síntesis), menús con teclas y colas avanzadas. Matriz del resto del catálogo (saldo/tarifas, Verify, HLR, call tracking, eSIM, Teamsale): `shared/zadarmaMatrix.ts`; sin pantallas propias.
