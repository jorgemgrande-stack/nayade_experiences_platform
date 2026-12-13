# Configuración de módulos: patrón e inventario (13/12/2026)

## Patrón

- `shared/connectModuleState.ts`: fases (`setup`, `awaiting_activation`, `operational`, `read_only`), pasos, y vuelta desde Integraciones al mismo paso (lista cerrada).
- `ModuleSetupHeader.tsx`: miga, icono y color del módulo, título de acción, estado (icono y texto; «Requiere una acción» si un paso ha fallado) y progreso.
- `ModuleSetupFlow.tsx`: un paso cada vez (lista a la izquierda; en móvil, plegada), datos con «¿Dónde lo encuentro?», cómo se verifica, una acción principal, «Pedir ayuda», avisos y errores en su sitio. Con un solo paso, una sola tarjeta.
- `useModuleLicence.ts`: hasta saber la licencia no se consulta nada.

Para adoptarlo: (1) icono y color en `IDENTITY` y token `--module-*`; (2) con `pending_setup`, llamar solo a `SETUP_QUERIES`;
(3) definir los pasos a partir de comprobaciones reales del servidor; (4) añadir la ruta a `MODULE_HEADER_ROUTES` y, si usa
Integraciones, a `INTEGRATION_RETURNS`. Las consultas cuyo error define un paso se llaman una sola vez por página.

## Pendiente conocido

- `POST /api/vapi/webhook` no comprueba la licencia: una llamada se registraría con el módulo pendiente. Es anterior a este cambio y afecta también a la instalación histórica; no se ha tocado.

## Inventario de configuración del cliente

Sale de leer el código; las pantallas no adoptadas no se han abierto una a una. «Administración» = `adminProcedure`.

### Con el diseño común

| Módulo | Ruta | Quién configura | Primer paso | Listo cuando |
|---|---|---|---|---|
| WhatsApp IA | `/admin/atencion-comercial/whatsapp-business` | Administración | Datos de la cuenta (Integraciones) | Pendiente: cuenta, claves, número y suscripción verificados en Meta. Activo: número conectado |
| Campañas (Brevo) | `/admin/marketing/campanas`, `/brevo` | Administración | Clave API (Integraciones) | Brevo responde con sus listas y hay una elegida |
| Recepción IA | `/admin/atencion-comercial/recepcionista` | Administración | El asistente (nombre y negocio) | Asistente activado y un canal (chat, o voz sincronizada). Pendiente se completa todo; chat, llamadas, prueba de IA y conversaciones siguen cerrados |
| Voice | `/admin/atencion-comercial/agente-ia/puesta-en-marcha` | Administración | Clave privada de Vapi | Clave aceptada, asistente, número y avisos configurados. La llamada de prueba es con el módulo activo |
| Ads | `/admin/marketing/ads` | Administración | Meta o Google Ads (Integraciones) o solo CSV | «Credenciales guardadas» y «Conexión verificada» van aparte; verificada solo si el proveedor respondió |
| SEO | `/admin/marketing/seo` | Administración | Fuentes opcionales (Integraciones) | Se puede activar sin conectar; cada fuente enseña si está guardada y verificada |

Sin comprobación del proveedor se muestra «Sin verificar». La activación la hace Elephant, no el cliente.

### Sin tarea de configuración: no se aplica el diseño

| Módulo | Qué configuración existe | Por qué no |
|---|---|---|
| Copilot (`/admin/copilot`) | Ninguna del cliente; el proveedor de IA lo pone la plataforma | No hay nada que completar |
| Automatizaciones (`/admin/automatizaciones`) | Reglas creadas desde plantillas, que se activan o pausan | Es trabajo diario, sin conexión ni puesta en marcha |
| TPV avanzado (`/admin/tpv/avanzado`) | Ajustes de caja; el datáfono integrado aún no está disponible | No hay conexión que verificar. Cuando exista el datáfono, será un recorrido de un paso |

### Otros accesos con pasos del cliente: cómo llevarlos al mismo patrón

No usan `pending_setup`: entran por su propio permiso o plan. El patrón se aplica igual con `ModuleSetupHeader` y
`ModuleSetupFlow`, sustituyendo la fase de licencia por el estado real del recorrido. Falta añadir sus identidades
a la cabecera. No están hechos.

| Recorrido | Ruta y acceso | Pasos propuestos | Listo cuando |
|---|---|---|---|
| Cobros | `/admin/configuracion/cobros`, administración | Conectar la cuenta de Stripe → datos pendientes en Stripe → verificación | Stripe confirma que la cuenta puede cobrar. El alta se hace en Stripe; el panel solo enseña su estado |
| Correo de la empresa (Postmark) | `/admin/configuracion/postmark`, administración | Token → remitente → dominio (DNS) → correo de prueba | Verificación y dominio propio correctos |
| Buzones | `/admin/configuracion/email`, personal (incluye comercial) | Datos IMAP → datos SMTP → probar | Pruebas IMAP y SMTP correctas, una tarjeta por buzón |
| Dominios | `/admin/configuracion/dominios`, administración | Añadir o comprar → registros DNS → comprobación | DNS comprobado; mientras propaga, «Sin verificar» |

### Otros recorridos de configuración (no son módulos con `pending_setup`)

| Recorrido | Ruta | Quién | Primer paso | Listo cuando |
|---|---|---|---|---|
| Integraciones | `/admin/configuracion/integraciones` | Administración | Guardar la credencial | Comprobación correcta posterior al último cambio. Redsys y Turnstile no se comprueban contra el proveedor; Fourvenues y Weezevent no tienen conector |
| Bandeja WhatsApp GHL | `/admin/atencion-comercial/whatsapp` | Personal (incluye comercial) | Token y ubicación | Sin comprobación al guardar |
| Finance Sync | `/admin/contabilidad/finance-sync` | Administración | Buzón bancario | No verificado en el código |
| Primeros pasos | `/admin/primeros-pasos` | Permiso de ajustes | Datos de la empresa | Asistente propio |
| Canales de hotel | `/admin/hotel/canales` | Permiso de ajustes | Enlace iCal | Sincronización del canal |
| Venta multicanal | `/admin/multicanal` | Administración | Crear canal | Sin conexión externa |
| Ajustes internos | Gestoría, Personal, Contabilidad, Marca, Sedes, plantillas, newsletter, TPV | Según permiso | Formularios | No conectan cuentas externas |

Los paquetes no tienen pantalla propia. Los Connect de contratación directa (People, Tax, Partners, Deals, Finance Sync, GEO) no pasan por `pending_setup`.
