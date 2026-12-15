# Configuración de módulos: patrón e inventario (13/12/2026)

## Patrón

- `shared/connectModuleState.ts`: fases (`setup`, `awaiting_activation`, `operational`, `read_only`), pasos, y vuelta desde Integraciones al mismo paso (lista cerrada).
- `ModuleSetupHeader.tsx`: miga, icono y color del módulo, título de acción, estado (icono y texto; «Requiere una acción» si un paso ha fallado) y progreso.
- `ModuleSetupFlow.tsx`: un paso cada vez (lista a la izquierda; en móvil, plegada), datos con «¿Dónde lo encuentro?», cómo se verifica, una acción principal, «Pedir ayuda», avisos y errores en su sitio. Con un solo paso, una sola tarjeta.
- `useModuleLicence.ts`: hasta saber la licencia no se consulta nada.

Para adoptarlo: (1) icono y color en `IDENTITY` y token `--module-*`; (2) con `pending_setup`, llamar solo a `SETUP_QUERIES`;
(3) definir los pasos a partir de comprobaciones reales del servidor; (4) añadir la ruta a `MODULE_HEADER_ROUTES` y, si usa
Integraciones, a `INTEGRATION_RETURNS`. Las consultas cuyo error define un paso se llaman una sola vez por página.

## Inventario de configuración del cliente

Sale de leer el código; las pantallas no adoptadas no se han abierto una a una. «Administración» = `adminProcedure`.

### Con el diseño común

| Módulo | Ruta | Quién configura | Primer paso | Listo cuando |
|---|---|---|---|---|
| WhatsApp IA | `/admin/atencion-comercial/whatsapp-business` | Administración | Datos de la cuenta (Integraciones) | Pendiente: cuenta, claves, número y suscripción verificados en Meta. Activo: número conectado |
| Campañas (Brevo) | `/admin/marketing/campanas`, `/brevo` | Administración | Clave API (Integraciones) | Brevo responde con sus listas y hay una elegida |

### Connect pendientes de adoptar

| Módulo | Ruta | Quién | Primer paso | Listo cuando | Qué falta |
|---|---|---|---|---|---|
| Voice | `/admin/atencion-comercial/agente-ia/puesta-en-marcha` | Administración | Clave privada de Vapi | Clave, asistente, número, webhook y llamada de prueba | Tiene asistente propio; coordinar con la rama de telefonía (#1293) |
| Recepción IA | `/admin/atencion-comercial/recepcionista` | Administración | Ajustes del asistente | Chat activado, o voz con clave y secreto | Cabecera y pasos; `conversations`, `conversation`, `stats` y `previewPrompt` se rechazan pendiente |
| Ads | `/admin/marketing/ads` | Administración | Meta o Google Ads (Integraciones) o CSV | Hoy no hay comprobación: solo presencia de credenciales | Definir la verificación y la vuelta desde Integraciones |
| SEO | `/admin/marketing/seo` | Administración | Conectores opcionales (Integraciones) | Hoy: campos presentes | Igual que Ads |
| Copilot | `/admin/copilot` | Sin configuración del cliente | — | Licencia activa | No aplica: la IA la pone la plataforma |
| Automatizaciones | `/admin/automatizaciones` | Administración | Sin conexión; reglas desde plantillas | Licencia activa | No aplica |
| TPV Advanced | `/admin/tpv/avanzado` | — | Sin conexión (datáfono integrado aún no disponible) | Licencia activa | No aplica |

### Otros recorridos de configuración (no son módulos con `pending_setup`)

| Recorrido | Ruta | Quién | Primer paso | Listo cuando |
|---|---|---|---|---|
| Integraciones | `/admin/configuracion/integraciones` | Administración | Guardar la credencial | Comprobación correcta posterior al último cambio. Redsys y Turnstile no se comprueban contra el proveedor; Fourvenues y Weezevent no tienen conector |
| Cobros con Stripe | `/admin/configuracion/cobros` | Administración | Conectar la cuenta | Cuenta verificada |
| Correo propio (Postmark) | `/admin/configuracion/postmark` | Administración | Token y remitente | Verificación y dominio propio correctos |
| Buzones comerciales | `/admin/configuracion/email` | Personal (incluye comercial) | Datos IMAP y SMTP | Pruebas IMAP/SMTP |
| Bandeja WhatsApp GHL | `/admin/atencion-comercial/whatsapp` | Personal (incluye comercial) | Token y ubicación | Sin comprobación al guardar |
| Dominios | `/admin/configuracion/dominios` | Administración | Añadir o comprar | DNS comprobado |
| Finance Sync | `/admin/contabilidad/finance-sync` | Administración | Buzón bancario | No verificado en el código |
| Primeros pasos | `/admin/primeros-pasos` | Permiso de ajustes | Datos de la empresa | Asistente propio |
| Canales de hotel | `/admin/hotel/canales` | Permiso de ajustes | Enlace iCal | Sincronización del canal |
| Venta multicanal | `/admin/multicanal` | Administración | Crear canal | Sin conexión externa |
| Ajustes internos | Gestoría, Personal, Contabilidad, Marca, Sedes, plantillas, newsletter, TPV | Según permiso | Formularios | No conectan cuentas externas |

Los paquetes no tienen pantalla propia. Los Connect de contratación directa (People, Tax, Partners, Deals, Finance Sync, GEO) no pasan por `pending_setup`.
