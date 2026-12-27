# Cadena pendiente de telefonía y WhatsApp: orden, dependencias, reversión y compatibilidad (17/12)

Estado de referencia: `integration/elephant-source` = 5c9dfb16 (suite completa verde, intento 2 del job 3/3 por una carrera de la prueba corregida en #1432). CRM `integration/elephant-source` = 3b70b289. **Nada se fusiona ni se publica mientras Soporte tenga la ventana.** Sin contactos, pilotos reales, compras ni ventas. WhatsApp IA sigue sujeto a la revisión de Meta (no se activa nada).

## 1. Orden

| # | PR | Repo | Base | Head | Migración | Depende de |
|---|---|---|---|---|---|---|
| 1 | #1415 revocación de capacidades | Core | integración | 3a8c66be | no | — |
| 2 | #1417 permiso de telefonía | Core | #1415 | 598bebc7 | no | #1415 |
| 3 | #1420 permiso de WhatsApp IA | Core | #1417 | 137959b0 | no | #1417 |
| 4 | #1383 recursos de telefonía | Core | integración | ca367dc1 | no | #1415→#1417 (permiso) |
| 5 | #1394 reconciliación de consumo | Core | #1383 | cb486e2c | **0103** (`zadarma_call_usage`) | #1383 |
| 6 | #1395 revisión de discrepancias | Core | #1394 | 2c3d0dcb | usa 0103 | #1394 |
| 7 | #1430 asistente por referencia (G1–G6) | Core | integración | ba5cc580 | no | ninguna (independiente) |
| 8 | CRM #301 enlace comprobado (G7) | CRM | integración | effbb545 | no | #1430 para que el Core lo entregue |
| — | #1432 corrección de la prueba de WhatsApp | Core | integración | a4ec3a1b | no | ninguna; puede ir primero |
| — | #1418 documentación Meta | Core | integración | 996aaf64 | no | ninguna; solo documentos |

Orden confirmado por Dirección: **#1415 → #1417 → #1420 → #1383 → #1394 → #1395**. #1432 y #1418 no tienen dependencias; #1430 va después de que la ventana de Soporte se libere, en cualquier punto posterior; CRM #301 puede publicarse antes o después de #1430 (ver §3), pero **no se entrega ningún enlace de referencia** hasta que ambas estén en producción.

Entre cada paso: esperar CI verde del SHA exacto, y suite completa si cambia el contenido de la integración.

## 2. Reversión (por paso)

- **#1432, #1418, #1430, CRM #301:** revertir el commit de fusión. Sin migraciones ni variables. #1430: el registro de autorización vive en `zadarma_pbx_config.config` y el código anterior lo ignora; los secretos SIP se borran con `clearSipCredentials` o al desconectar la cuenta.
- **#1415, #1417, #1420:** revertir en orden inverso (#1420 → #1417 → #1415). Sin migraciones. Revertir #1415 sin los demás deja las capacidades revocadas sin efecto sobre sesiones corporativas.
- **#1383:** sin migración propia; revertir el commit.
- **#1394 / #1395 (migración 0103):** preferible **no revertir el esquema**: revertir solo el código deja la tabla `zadarma_call_usage` inerte. Si hubiera registros: copia de seguridad → `RENAME TABLE` a `*_arch_<fecha>` → `down` → `up` → `INSERT…SELECT` (verificado en local; ver `docs/whatsapp-ai-permiso-gestion-corporativa.md` §0103 en #1420).

## 3. Pruebas de compatibilidad

| Par | Qué se comprueba | Resultado / dónde |
|---|---|---|
| Cadena de permisos ↔ cadena de consumo | Fusión de `App.tsx` (rutas envueltas en `TelephonyAccessGate`, incl. `telefonia/consumo`) y de `demo-stack.mts` (conservar ambos bloques QA) | `server/internalTenants/secuenciasTelefoniaRegresion.test.ts` (roja con la resolución ingenua, verde con la correcta) y `scripts/mibe/qa-secuencias-telefonia.mjs`: sin problemas a 1440 px (#1420) |
| #1430 ↔ cadenas | Mismos archivos (`router.ts`, `pbx.ts`, `Centralita.tsx`) en líneas distintas; ramas combinables sin conflicto con 493cdbb7; QA de navegador de #1430 necesita el arnés de #1417 | 281 pruebas, tsc 6=6, QA 1440/768/390 sin problemas (#1430) |
| #1430 (Core) ↔ CRM #301 | `referralVerifiedOn` opcional en lectura y en PUT. **CRM antiguo + Core nuevo:** el enlace guardado no se entrega (seguro). **CRM nuevo + Core antiguo:** el campo se ignora en lectura (`undefined`) y, si se envía, el Core antiguo lo descarta; sin efecto | Pruebas de formulario del CRM (6) y `telephonyPartnerVerified.test.ts` (3); build CRM sobre `effbb545` verde |
| #1432 ↔ todo | Solo toca la prueba MySQL de WhatsApp; independiente | 9/9 con y sin demora inyectada |
| 0103 ↔ #1430 | #1430 no añade migraciones: no compite por el número | `db/migrations` termina en 0102 en la integración |

## 4. Riesgos y bloqueos

- Ventana de Soporte: sin fusiones ni publicaciones hasta que la libere.
- Meta: WhatsApp IA y #1420 no activan nada por sí solas; sigue pendiente la revisión de Meta.
- Si otra PR reclamara 0103 antes, #1394 y #1395 se renumeran juntas (las dos usan 0103).
- #1430 y CRM #301: el enlace de referencia no se entrega hasta que ambas estén publicadas y se anote la comprobación en el CRM.

## 5. CRM #301 con CRM #299 integrado (18/12)

- CRM #301 actualizado con la integración vigente del CRM, que ya incluye #299 (solicitud de retirada de adjuntos de Soporte): cabeza `8924ffdd5461d3ed88fb3e68dccdb3054f188609`, fusión sin conflictos, CI del CRM en verde, `tsc` limpio y 51 pruebas de telefonía y Soporte en verde.
- Compatibilidad: #299 cambia solo `api.ts`, `App.tsx`, `TenantView.tsx`, `Tickets.tsx` y `soporte/*`; #301 cambia `telephony.ts`, `PartnerTab.tsx` y su prueba. No comparten ficheros ni contratos. El contrato con el Core no cambia: el campo `referralVerifiedOn` solo se envía si la vista de lectura lo incluye.
- Reversión de #301: revertir su commit de fusión; no toca datos ni migraciones. El Core nuevo sigue aceptando el CRM anterior. Revertir #299 es independiente de #301.
- Orden recomendado sin cambios: Core #1430 → CRM #301.
