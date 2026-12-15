# Zadarma Connect — progreso del trabajo (actualizado 15/12/2026)

Para retomar: rama `feat/zadarma-connect` (PR #1293, borrador). Nada se fusiona ni se despliega sin autorización de Dirección.

## Hecho
- Rama actualizada con la base (`integration/elephant-source`); conflicto de `WhatsAppCloud.tsx` resuelto conservando el asistente por pasos.
- Política de aprovisionamiento en el servidor (`shared/zadarmaPolicy.ts`): modos, modalidades, países; España bloqueada en código.
- Estados del proceso y conflictos de número compartido (`shared/zadarmaProcess.ts`).
- Configuración central leída del registro (`server/zadarma/centralConfig.ts`, tabla `telephony_config` en 0021).
- Pedido y documentación bloqueados en el servidor (`server/zadarma/policy.test.ts`).

## Pendiente
- Recorrido del cliente (asistente por pasos y panel), estados persistentes, WhatsApp AI y Voice AI.
- Sección central (API del plano de control + CRM en `wt-crm-zadarma`), economía y liquidaciones.
- Métricas en Resource Manager, protección de consumo, escenarios del simulador.
- Textos de la web (#77), recorridos en navegador con capturas, documentación, CI e informe final.

## Variables nuevas (entorno del Core)
- `ZADARMA_ORDER_COUNTRIES`: países donde se permite contratar (ninguno por defecto; ES nunca).
- `ZADARMA_MODALITIES`: `existing_account,reseller_api,partner_link` (por defecto solo la primera; en simulación, todas).
