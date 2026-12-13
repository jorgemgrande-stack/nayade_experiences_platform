# Estado de módulo en Elephant Connect: patrón e inventario de adopción (13/12/2026)

## Patrón

- `shared/connectModuleState.ts`: fases (`setup`, `awaiting_activation`, `operational`, `read_only`), pasos y vuelta desde Integraciones (lista cerrada).
- `client/src/components/admin/connect/ModuleSetupHeader.tsx`: cabecera con icono y color del módulo, estado (icono y texto), progreso y una acción principal.
- `client/src/components/admin/connect/useModuleLicence.ts`: hasta saber la licencia no se consulta nada.
- Menú: automático para cualquier módulo Connect pendiente (`resolveNav`).

Para adoptarlo en una pantalla: (1) añadir icono y color en `IDENTITY` y el token `--module-*`; (2) con `pending_setup`,
llamar solo a las consultas de `SETUP_QUERIES`; (3) definir los pasos; (4) añadir la ruta a `MODULE_HEADER_ROUTES`.

## Inventario

«Consultas que hoy se rechazan» sale de cruzar los `useQuery` de la pantalla con `SETUP_QUERIES`; no se ha abierto cada
pantalla. Todas enseñan, mientras tanto, la banda «Pendiente de configuración» del panel.

| Módulo | Pantalla | Estado | Consultas que hoy se rechazan estando pendiente |
|---|---|---|---|
| WhatsApp AI | `/admin/atencion-comercial/whatsapp-business` | Adoptado | ninguna |
| Campaigns | `/admin/marketing/campanas`, `/admin/marketing/brevo` | Adoptado | ninguna |
| Voice | `/admin/atencion-comercial/agente-ia/puesta-en-marcha` | Pendiente (prioridad 1) | ninguna en la puesta en marcha; revisar `/agente-ia` |
| Reception AI | `/admin/atencion-comercial/recepcionista` | Pendiente (prioridad 1) | `conversations`, `conversation`, `stats`, `previewPrompt`; su conocimiento sigue cerrado |
| Ads Manager | `/admin/marketing/ads` | Pendiente (prioridad 2) | `campaigns`, `dashboard` |
| SEO Control | `/admin/marketing/seo` | Pendiente (prioridad 2) | `audit`, `dashboard`, `keywords`, `keywordHistory`, `reviews`, `searchPerformance` |
| Copilot avanzado | `/admin/copilot` | Pendiente (prioridad 3) | `conversations`, `conversation`, `quick` |
| Automatizaciones | `/admin/automatizaciones` | Sin configuración propia: muestra «Pendiente de activación» | ninguna (la pantalla no se abre) |
| TPV Advanced | `/admin/tpv/avanzado` | Sin configuración propia: muestra «Pendiente de activación» | ninguna |

Los paquetes (Communications, Marketing, Finance, AI Suite) no tienen pantalla propia: muestran las de sus componentes.
Los Connect de contratación directa (People, Tax, Partners, Deals, Finance Sync, GEO) no pasan por `pending_setup`.
