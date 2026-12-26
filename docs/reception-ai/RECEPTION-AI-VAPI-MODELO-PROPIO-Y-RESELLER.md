# Elephant Reception AI — modelo de cuenta propia (customer_owned) y preparación para reseller

Estado: 26/12/2026. Documento técnico para Dirección. No contiene secretos, URI SIP ni datos de clientes.
Nada de lo descrito como «preparado» está activo para clientes; la modalidad managed está **desactivada** en código
(`MANAGED_PROVISIONING_ENABLED = false` en `shared/voiceProvider.ts`).

## 1. Qué se vende y qué no

| Concepto | Valor |
|---|---|
| Producto | Elephant Reception AI (capacidad `reception-ai`), producto independiente |
| Proveedor tecnológico actual | Vapi (no es el producto que comercializamos) |
| Modalidad operativa | `customer_owned`: el cliente contrata y es titular de su cuenta del proveedor |
| Lo que cobra Big Elephant | La licencia del producto + ayuda de configuración |
| Lo que factura el proveedor | Los consumos de voz, directamente al cliente (independientes de la licencia) |
| Minutos incluidos | **Ninguno** (no se anuncian sin confirmación) |
| Elephant Voice (centralita) | Complemento opcional; no es requisito |
| Elephant Knowledge | Base de conocimiento de la empresa; sin licencia propia |
| Elea | Recepcionista de Big Elephant (tenant `big-elephant`); no es el nombre del producto ni la de ningún otro tenant |
| Modalidad managed / reseller | Pendiente de respuesta del proveedor; preparada como concepto, sin exposición comercial |

Los precios nunca se duplican en componentes: salen de la fuente oficial del catálogo.

## 2. Separación de conceptos (adaptada al repositorio)

| Concepto | Dónde vive hoy | Notas |
|---|---|---|
| Producto comercial / capacidad / estado contractual | Catálogo y licencias (`reception-ai`, `voice-ai` como alternativa) | Sin cambios |
| Proveedor y modalidad (VoiceProvider, VoiceProvisioningMode) | `shared/voiceProvider.ts` | Un solo proveedor (`vapi`); modalidades `customer_owned` (activa) y `managed` (apagada) |
| Cuenta del proveedor (VoiceAccount) y credenciales | Bóveda de credenciales por empresa (`vapi`) | Independiente del perfil; custodia sin cambios |
| Asistente externo | `setupAssistantId` (bóveda) / `vapiAssistantId` (Reception) | Identificador del proveedor: se recrea al cambiar de cuenta |
| Perfil de la recepcionista (ReceptionProfile) | `reception_settings` + `reception_profile` (migración 0114) | Identidad, personalidad, voz, mensajes, reglas. Propiedad de Elephant |
| Conocimiento (ReceptionKnowledge) | Elephant Knowledge (`reception_knowledge` como primera fuente) | Propiedad de Elephant; la integración está tras banderas por empresa |
| Conexión telefónica (ReceptionConnection) | Destino SIP del proveedor + centralita (Phone) | Opcional y verificada con infraestructura real |
| Consumo (ReceptionUsage) | `vapi_calls` (coste, duración, origen) | Se conservan unidades, divisa y origen |
| Estado operativo | `voiceReceptionStates.ts` (12 estados con evidencia) | `connection` informa proveedor, modalidad y titularidad |

Regla de aislamiento (P1): la identidad de la empresa sale del contexto autenticado. Solo `big-elephant` usa a Elea; el resto
usa su propio perfil o queda «pendiente de puesta en marcha». No existe cuenta global como fallback.

## 3. Evidencias: qué está confirmado y qué no

Etiquetas: **DOCS** = documentación pública oficial (leída el 26/12/2026) · **CÓDIGO** = implementado y revisado ·
**PRUEBAS** = verificado en pruebas · **PENDIENTE** = depende de respuesta comercial · **HIPÓTESIS** = diseño propio.

| Tema | Hecho | Etiqueta |
|---|---|---|
| Claves | Cada clave API pertenece a una organización; las privadas acceden a todo lo de la organización; las públicas admiten restricción por orígenes y asistentes (no bloquean `assistantOverrides`) | DOCS (docs.vapi.ai/security-and-privacy/api-keys) |
| Organizaciones | Una suscripción cubre una o varias organizaciones; nº según plan (Usage 2, Core 5, Pro 10, Premier a medida); extra de pago por organización | DOCS (docs.vapi.ai/billing/pricing-and-success-packages, vapi.ai/pricing) |
| API de multiempresa / subcuentas / alta de organizaciones por API | No localizada en las páginas leídas | PENDIENTE |
| Programa reseller / marca blanca / partner | No localizado en documentación pública; Premier es «venta directa» | PENDIENTE |
| Webhook de fin de llamada | Incluye coste total y por componente, resumen/análisis si se configura, cliente, teléfono; un solo destino (asistente → número → organización); reintentos desactivados por defecto; puede llegar duplicado (deduplicar por id de llamada) | DOCS (docs.vapi.ai/server-url/end-of-call-report) y CÓDIGO |
| Firma del webhook | La documentación describe firma HMAC por credencial; Reception usa un secreto compartido propio por empresa | DOCS / CÓDIGO (revisar al migrar) |
| Número gratuito del proveedor | Solo entrada, uno por cuenta, no portable; el destino SIP propio (`sipUri`) lo usa Reception AI | DOCS (free-telephony) + CÓDIGO/PRUEBAS (24–25/12). `sipUri` no localizado en las páginas leídas |
| SIP / centralita externa | El proveedor admite troncales SIP propios y varios operadores | DOCS (índice de documentación) |
| Precios | Cuota de plataforma por minuto + costes de modelo, voz, transcripción y telefonía; paquetes Core/Pro/Premier; crédito inicial | DOCS (vapi.ai/pricing). Coste medido en pruebas propias: registrado por llamada | 
| Límites | Concurrencia por plan (Usage 4, Core 10, Pro 30); teléfonos por plan | DOCS |
| Retención y cumplimiento | Retención de datos y ZDR según plan; HIPAA y región UE en planes concretos; los registros de webhook no están disponibles con ZDR | DOCS |
| Grabaciones | `recordingEnabled=false` en los asistentes de la plataforma | CÓDIGO/PRUEBAS |
| Herramientas durante la llamada | Payload y límites de tiempo de herramientas no verificados en las páginas leídas | PENDIENTE de verificar |
| Facturación centralizada, descuentos, márgenes, límites de consumo, transferencia de asistentes, titularidad de activos, datos de consumo delegados | Sin información confirmada | PENDIENTE (respuesta reseller) |

Limitación honesta: no se leyó toda la documentación; «no localizado» significa que no consta en las páginas consultadas.

## 4. Qué se conserva y qué se recrea al pasar de customer_owned a managed

| Se conserva (lo controla Elephant) | Se recrea / revalida / sustituye (depende del proveedor) |
|---|---|
| Identidad de la recepcionista, nombre, personalidad, idiomas | Identificadores de asistentes en el proveedor |
| Instrucciones y configuración comercial (`reception_settings`, `reception_profile`) | Voces contratadas y su disponibilidad |
| Elephant Knowledge | Números y destinos SIP |
| Historial de conversaciones, resultados y vínculos con el CRM | Credenciales y claves de verificación del webhook |
| Estadísticas históricas (con la trazabilidad del proveedor de origen) | Configuración externa, límites y tarifas |
| | Facturación y consumo del proveedor |

No se presupone que los activos externos sean transferibles entre cuentas. No se ejecuta ninguna migración real entre cuentas.
Para el histórico se conserva, por llamada, el proveedor y el origen de los datos.

Procedimiento previsto (a validar con la respuesta del proveedor): 1) crear la cuenta/organización gestionada; 2) recrear el asistente
desde el perfil y el conocimiento (determinista: mismo perfil → mismo asistente); 3) revalidar webhook y prueba en navegador;
4) trasladar o recrear el destino SIP y la conexión con la centralita con el responsable de telefonía; 5) conmutar con aprobación
expresa; 6) mantener la cuenta anterior hasta confirmar. Reversión: volver a `customer_owned` con la cuenta previa.

## 5. Matriz de decisiones pendientes de la respuesta del proveedor

| # | Pregunta | Efecto en el producto | Qué habría que implementar |
|---|---|---|---|
| 1 | ¿Subcuentas/organizaciones por API para plataformas? | Aprovisionamiento automático | Adaptador `managed` del proveedor (alta de organización, claves acotadas) y fin del paso «crea tu cuenta» |
| 2 | ¿Permisos delegados y claves acotadas por cliente? | Separación y seguridad | Bóveda con claves de Big Elephant por empresa; revisar el alcance de las claves privadas |
| 3 | ¿Facturación centralizada y descuentos? | Modelo de precio | Decisión comercial; catálogo, Stripe y avisos de coste (hoy prohibido tocarlos) |
| 4 | ¿Límites de consumo / topes por cliente? | Protección del cliente y de Big Elephant | Controles de presupuesto y avisos; estado «límite alcanzado» |
| 5 | ¿Marca blanca? | Experiencia y obligaciones de identificación del proveedor | Textos y pantallas; mantener atribuciones exigidas |
| 6 | ¿Transferencia de asistentes entre cuentas? | Migración customer_owned → managed | Si no: recreación determinista (apartado 4) |
| 7 | ¿Titularidad de números y destinos SIP? | Continuidad telefónica | Plan de portabilidad/recreación con Phone |
| 8 | ¿Acceso a datos de consumo por cliente? | Panel de consumos y facturación | `ReceptionUsage` con origen managed; conciliación |
| 9 | ¿Márgenes y sobrecostes? | Rentabilidad | Reglas de precio; no implementadas |
| 10 | ¿Retención, región y cumplimiento (UE, ZDR)? | RGPD y contratos | Selección de región y ajustes por plan |
| 11 | ¿Límites de concurrencia y de peticiones? | Escalabilidad | Cuotas por empresa y colas |
| 12 | ¿Condiciones de uso de la marca y obligaciones de identificación? | Cumplimiento | Textos legales y pantallas |

## 6. Experiencia del cliente en customer_owned (recorrido)

1. **Conecta tu servicio de voz.** Ya tengo cuenta · Crear mi cuenta · Necesito ayuda. Se explica quién contrata, quién paga y qué no incluye la licencia. Las credenciales **nunca** se piden por correo ni chat: solo por el mecanismo seguro de la plataforma.
2. **Personaliza tu recepcionista.** Nombre, voz (catálogo real), personalidad, trato, saludo, instrucciones (`profileGet/profileSave`).
3. **Enséñale cómo funciona tu negocio.** Elephant Knowledge (acceso contextual, sin reintroducir datos).
4. **Pruébala.** Conversación en el navegador (puede generar consumo en la cuenta del cliente) y simulación de conocimiento sin consumo.
5. **Conecta tu telefonía.** Elephant Voice, centralita externa compatible, otra conexión verificada o más adelante.
6. **Empieza a atender.** Resumen con estados separados: configuración terminada · asistente probado · telefonía conectada · atención automática habilitada · llamada real comprobada. La atención pública requiere decisión expresa.

## 7. Limitaciones verificadas hoy

- Sin llamada real de aceptación (pendiente con Jorge y Phone).
- Knowledge y su integración con Reception/Elea: tras banderas, apagadas por defecto.
- Migración 0114 (perfil): no aplicada en ningún entorno; 0109 (llamadas) solo en big-elephant.
- El proveedor puede cambiar condiciones y precios; no se asumen.
