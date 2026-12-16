# Piloto real, fase 1: solo lectura (15/12/2026)

Autorizado por Dirección: consultas de **solo lectura** con una cuenta propia de Big Elephant. No se compra, recarga, llama, envía SMS, crea clientes, cambia tarifas ni toca centralitas, extensiones o webhooks. Zadarma sigue en simulación en el resto de la plataforma.

## Cómo se introducen las credenciales
- Archivo local **fuera de cualquier repositorio**: `~/.big-elephant-secrets/zadarma-pilot.env` (permisos solo para el usuario de Windows), con `ZADARMA_PILOT_KEY` y `ZADARMA_PILOT_SECRET`.
- No va a Railway, a la bóveda de empresa, a GitHub, a capturas ni a registros. El script rechaza un archivo que esté dentro del repositorio.
- La bóveda de Elephant (`credentials/catalog.ts`, proveedor `zadarma`) es el destino de la fase 2, cuando una empresa conecte su cuenta desde «Conectar mi cuenta».

## Qué ejecuta
`pnpm exec tsx scripts/zadarma/pilot-readonly.ts`. No usa servidor, base de datos ni empresa. Solo las rutas de `PILOT_READ_ALLOWLIST` (`server/zadarma/pilotReadOnly.ts`), por GET y contra `api.zadarma.com`. Todo lo demás se rechaza antes de firmar o enviar, también los GET con efecto (llamada, contraseñas, claves, grabaciones, números concretos). La salida contiene la forma de cada respuesta (campos y tipos) y datos no sensibles para contrastar con el panel; nunca claves ni respuestas completas.

## Límites de la cuenta (configurables)
`ZADARMA_RATE_PER_MINUTE` (100) y `ZADARMA_STATS_PER_MINUTE` (10). Un valor no válido se ignora. Cada consulta de estadísticas del conector usa dos peticiones.

## Se mantiene bloqueado
Compras, recargas, llamadas, SMS, alta de clientes, cambio de tarifa, escritura en centralita o extensiones, webhooks reales, Vapi y Meta, y cualquier otra empresa.
