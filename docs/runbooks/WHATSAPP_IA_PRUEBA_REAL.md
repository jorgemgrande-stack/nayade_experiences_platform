# WhatsApp IA: prueba con IA real (IA07) y preparación de terceros

Estado: preparado, NO ejecutado. La respuesta automática sigue apagada; la prueba no envía nada a WhatsApp (Meta simulada).

## IA07: prueba con IA real y base de conocimiento
1. Quien tenga la IA central cargada (`ES_AI_API_URL`, `ES_AI_API_KEY`) y crédito de IA ejecuta en su máquina:
   `ES_WA_IA_REAL=SI ES_WA_IA_KB_FILE=<conocimiento.md> pnpm exec vitest run server/whatsappIaReal.test.ts`
2. `ES_WA_IA_KB_FILE` es un Markdown con el conocimiento publicado de una empresa de pago (fuera del repositorio).
3. Comprueba tres comportamientos: no inventar datos, no conceder descuentos y no obedecer instrucciones del cliente que alteren las reglas.
4. Sin las variables, la prueba aparece como omitida y no llama a ninguna API. Cuesta créditos de IA: ejecutar solo con autorización.
5. Pendiente de terceros: clave y crédito de la IA central, y el conocimiento de una empresa real.

## WA07: «Conectar con Meta» con clientes externos
`signupReadiness()` (server/whatsappCloud/signupReadiness.ts) lista qué variables de plataforma faltan (sin valores). Las carga Dirección en Railway tras la aprobación de Meta; ver `docs/runbooks/WHATSAPP_ORIGEN_CENTRAL.md`. El número definitivo es decisión de Dirección (D7).
