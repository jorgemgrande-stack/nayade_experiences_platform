# Zadarma Connect — progreso del trabajo (actualizado 15/12/2026)

Para retomar: rama `feat/zadarma-connect` (PR #1293, borrador). Nada se fusiona ni se despliega sin autorización de Dirección.

## Hecho
- Base actualizada y política de aprovisionamiento en el servidor; España bloqueada.
- Asistente de 4 pasos, panel de la empresa, WhatsApp AI y Voice AI.
- Sección central (API + CRM `feat/zadarma-central`), comisiones, métricas, protección de consumo y simulador.
- Textos de la web (#77), recorrido en navegador (escritorio y móvil), documentación.

## Pendiente
- Autorización de Dirección para fusionar; validación real (`GUION_CUENTA_REAL.md`).
- Lista de límites y bloqueantes: `ENTREGA.md`.

## Variables nuevas (entorno del Core)
- `ZADARMA_ORDER_COUNTRIES`: países donde se permite contratar (ninguno por defecto; ES nunca).
- `ZADARMA_MODALITIES`: `existing_account,reseller_api,partner_link` (por defecto solo la primera; en simulación, todas).
