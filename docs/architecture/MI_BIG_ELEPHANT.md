# Mi Big Elephant — empresa corporativa interna

Una empresa propietaria de la plataforma puede usar Elephant Source como un cliente más, desde el administrador central, sin ser un cliente comercial.

## Decisiones
1. **Un solo administrador, una sola identidad.** No hay segundo CRM ni segundo inicio de sesión. La sección «Mi Big Elephant» vive en el administrador central y opera sobre una plataforma (tenant) técnica con aislamiento de base de datos, igual que cualquier otra.
2. **Clase de licencia, no excepción de código.** El registro (0021) guarda `tenant_license_class` (`corporate_internal`). Se fija solo desde el plano de control: `PUT/DELETE /cp/v1/internal-tenants/:tenantId`, únicamente un superadministrador con sesión, con motivo y auditoría. Ninguna empresa puede concedérsela. No hay nombres, identificadores, correos ni dominios fijos.
3. **Licencias existentes.** El acceso se concede con el mecanismo de cortesía (sin cuota, sin Stripe, sin pedido, factura ni suscripción). La clase interna añade la exclusión comercial y las salvaguardas (sin prueba, sin compra, sin ciclo de vida automático).
4. **Exclusión comercial.** Una empresa interna no entra en MRR, ARR, clientes de pago, altas, conversiones, churn, pruebas, renovaciones, impagos, pedidos ni previsiones. Sí aparece en consumos, infraestructura, costes, incidencias, rendimiento, auditoría y salud. Hecho: ingresos recurrentes (`/revenue/metrics`, ingreso por plataforma). Pendiente: ciclo de vida de la empresa en el CRM, embudo de pruebas y rutas de recursos.
5. **Sin catálogo paralelo.** Elephant Connect consume el catálogo existente. El alta en el catálogo nunca activa un módulo.

## Matriz de responsabilidad de datos
| Entidad | Fuente |
|---|---|
| Leads, contactos, empresas, pipeline, oportunidades, tareas | CRM central (`crm_*`) |
| Contratos, suscripciones, facturación SaaS | Sistema comercial actual |
| Usuarios corporativos | Identidad de operadores del plano de control |
| Contenido web | Elephant Studio |
| Licencias de módulos | Registro (entitlements, capacidades, cortesía) |
| Consumos | Resource Manager |
| Configuración de un módulo | El propio módulo |
| Credenciales | Bóveda del módulo |
Los módulos consumen estas entidades por referencia y API interna; no se copian ni se sincronizan en doble sentido.

## Contrato de integración de módulos (propuesto)
Metadatos que cada producto debe publicar en el catálogo para aparecer en Mi Big Elephant sin tocar el CRM: id de módulo, nombre, icono (clave del conjunto de iconos del administrador), categoría, ruta base de apertura, permiso mínimo, dependencias, versión compatible, estado de disponibilidad (desarrollo / interno / beta privada / beta pública / disponible), costes externos y asistente de configuración. Hoy faltan: ruta, icono vinculado, permiso mínimo, versión y la disponibilidad interna independiente de la comercial.

## Estado
Fase 1: clase de licencia, servicio, API y exclusión en ingresos (con pruebas). Migración 0021 sin aplicar en ningún entorno.
