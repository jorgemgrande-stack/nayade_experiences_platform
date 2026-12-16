# Telefonía: programa de socios (modelo principal)

Estado: implementado y probado en simulación y con MySQL real. **Nada verificado con el proveedor real.** Este documento es público: no contiene ningún valor comercial (enlace, porcentajes, condiciones, umbrales); esos datos viven cifrados en el plano de control.

## Modelo
- La empresa se **registra ella misma** en el proveedor con el enlace de socio de Big Elephant y **contrata directamente**. Elephant no crea la cuenta, no contrata, no recarga ni paga.
- El enlace **solo atribuye el registro**: no da permisos de API ni de distribuidor. Para operar, la empresa conecta su cuenta con sus claves (bóveda de la empresa).
- Una cuenta que ya existía **no** recibe el enlace y **no** genera comisión sin confirmación expresa (atribución manual en Comisiones).
- Distribuidor oficial: **aplazado**. Las capacidades se conservan, desactivadas y fuera de las modalidades por defecto (solo se abren nombrándolas en `ZADARMA_MODALITIES`).

## Recorrido (diez pasos, deducidos de hechos: `shared/zadarmaJourney.ts`)
1 Activar · 2 Elegir cuenta · 3 Explorar catálogo · 4 Registro con el enlace · 5 Contratar en el proveedor · 6 Volver · 7 Vincular · 8 Sincronizar números · 9 Configurar servicios · 10 Estado operativo. Los pasos 4–6 solo existen con cuenta nueva.

## Configuración central privada
`telephony_partner_program` (registro 0023): documento JSON cifrado con AES-256-GCM (llavero `REGISTRY_KEYS`, AAD fijo). Campos: enlace, modalidad, porcentaje, «de por vida», condiciones, umbrales de retirada, contrato, requisitos del distribuidor aplazado y estado de conciliación. La traza guarda solo nombres de campos. API: `GET/PUT /cp/v1/telephony/partner-program` (persona con `margins:read` + `billing:write`). El Core pide el enlace por un canal firmado (`/cp/v1/internal/telephony/partner-link`, tipo de token propio, un solo uso) y el plano de control deja constancia por empresa. **No se automatizan retiradas**: los umbrales solo informan.

## Catálogo (solo lectura)
Países, destinos (cuota, alta, SMS, cobro revertido, documentación) y tarifas/paquetes, con origen y aviso de datos orientativos. Claves: las de la empresa si ya está vinculada; si no, las opcionales de consulta de la plataforma (`ZADARMA_CATALOG_KEY/SECRET`), limitadas a la lista cerrada de lecturas. Sin claves, no hay catálogo.

## Variables
Core: `ZADARMA_MODE`, `ZADARMA_MODALITIES`, `ZADARMA_CATALOG_KEY`, `ZADARMA_CATALOG_SECRET` (opcionales), `PARTNER_LINK_URL` (opcional), `SUPPORT_JWT_SECRET` (compartido con el plano de control). Plano de control: `REGISTRY_KEYS`/`REGISTRY_ACTIVE_KEY_ID`, `SUPPORT_JWT_SECRET`.

## Migraciones y orden
Registro `0022` (cuentas y economía) y `0023` (programa de socios): aditivas, con `down`, sin aplicar en ningún entorno. Fusionar **después de #1344** (registro `0021`). Empresa `0102`.
