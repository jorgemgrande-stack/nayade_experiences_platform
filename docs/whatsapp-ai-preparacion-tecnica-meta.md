# WhatsApp AI: dependencia externa de Meta y preparación técnica

Estado a 17/12/2026. Solo lectura del estado de PRs y documentación, más pruebas aisladas con Meta SIMULADA. No se ha contactado con Meta ni con clientes, no se ha activado venta ni cobro, no se han comprado números ni usado servicios reales. No duplica el trabajo de Web ni de Studio.

## 1. Dependencia externa registrada (Meta)

| Dato | Estado |
|---|---|
| Qué se está validando | La app «Big Elephant» (App Review) para `whatsapp_business_messaging` y `whatsapp_business_management`, como Tech Provider independiente |
| Verificación del negocio | Aprobada en Meta (11/12) |
| App Review | Enviada el 11/12/2026, «Revisión en curso»; la fecha de aprobación es una ESTIMACIÓN NO GARANTIZADA (el plazo habitual citado por Meta, hasta 20 días, apuntaría hacia el 31/12/2026, pero Meta puede tardar más, pedir cambios o rechazar). Nada de este plan depende de esa fecha |
| Acceso del revisor | Usuario «Revisor Meta» en el entorno de pruebas; la contraseña la fija una persona, no la plataforma |
| Efecto mientras no se apruebe | Solo conexión manual de la empresa con su propia app/número, o conexión con números de prueba. «Conectar con Meta» (Embedded Signup) no puede usarse con empresas externas |
| Qué NO depende de Meta | Toda la plataforma: licencia, bandeja, control humano, IA, aislamiento y despliegue (pruebas de este documento) |

Responsable de la gestión con Meta: Dirección y la ventana que lleva Meta y los permisos; esta preparación no interviene en ella.

## 2. Estado de PRs y documentación (solo lectura)

Todo el recorrido técnico está **fusionado** en `integration/elephant-source`: #743 (WhatsApp Cloud por empresa), #1283 (control humano y asistente de conexión), #1284 («Conectar con Meta», apagado por defecto), #1287/#1288/#1292 (autoservicio, ficha y venta directa 29 €/mes + IVA), #1294/#1295 (condiciones y aviso de Meta pendiente al contratar), #1339/#1342 (Elephant IA y créditos), #1343/#1345/#1346 (revisión de catálogo y ficha), #1351 (la derivación a persona la decide una salida estructurada y la ejecuta el servidor). No queda ninguna PR abierta de WhatsApp. Versión de la Graph API: `v27.0` (el aviso de caducidad de la v21 ya no aplica). Documentos: `docs/bloqueos-externos-voice-whatsapp.md` (anterior a la entrega y desactualizado respecto a lo fusionado) y los informes de la auditoría del 11/12.

## 3. Comprobación de preparación (pruebas aisladas, Meta simulada)

Ejecutadas sobre `integration/elephant-source` (+ PR de telefonía en borrador): 145 pruebas unitarias de WhatsApp (decisión de IA, nube, desconexión, alineación live, Embedded Signup, venta, autoservicio, asistente de conexión, revisión del catálogo) y 13 con MySQL real y dos empresas ficticias (licencia, webhook por dominio con firma, idempotencia, bandeja con ventana de 24 h, IA sin proveedor, aislamiento). Resultado: todas correctas. Ninguna llamada sale a la red.

| Área | Estado técnico | Evidencia | Pendiente |
|---|---|---|---|
| **Activación** | Capacidad `whatsapp-ai` por empresa; el módulo se abre con la licencia y se configura con el asistente guiado. «Conectar con Meta» está apagado salvo que el servidor tenga `ES_WA_APP_ID`, `ES_WA_APP_SECRET`, `ES_WA_SIGNUP_CONFIG_ID` y la empresa figure en `ES_WA_SIGNUP_TENANTS` (vacía = ninguna) | `whatsappMetaSignup.test.ts`, `whatsappSetup.test.ts` | Estado real de esas variables en production: no verificado (no se leen variables) |
| **Permisos** | Procedimientos de administración y de equipo con la licencia como puerta; las acciones sensibles de IA y derivación las decide el servidor (#1351). En la empresa interna **WhatsApp AI no tiene un permiso corporativo propio** (mismo hueco que tuvo la telefonía): lo rige el rol de panel | `whatsappAiDecision.test.ts`, `whatsappCloud.test.ts` | Decidir si WhatsApp AI necesita `whatsapp.manage` corporativo (replicar el patrón de `telephony.manage`, #1417) |
| **Aislamiento** | Credencial `whatsapp_cloud` en la bóveda de cada empresa; webhook por el dominio de cada empresa con firma propia; un número que ya envía a otra empresa no se conecta; la conexión manual no se sobrescribe | `whatsappCloud.mysql.test.ts` (dos empresas) | Prueba con tráfico real de dos empresas externas: tras la aprobación |
| **Contratación y bloqueos** | Venta directa 29 €/mes + IVA fusionada; aviso de Meta pendiente visible al contratar; condiciones y privacidad aceptadas antes de contratar; sin compra automática verificada con Stripe real; producto «Bajo solicitud» para externos hasta que una empresa externa conecte sola | `whatsappSale.test.ts`, `whatsappSelfService.test.ts`, `catalogReviewWhatsapp20261215.test.ts` | Estado comercial real del producto en production y primera compra real: no verificados aquí; **no se activa venta ni cobro** |
| **IA** | La IA responde con Elephant IA y créditos por empresa; sin proveedor no inventa respuestas y devuelve el cupo | `whatsappCloud.mysql.test.ts` | El servicio central de IA necesita `ES_AI_API_URL` y `ES_AI_API_KEY` en production (a 15/12 faltaban); las pone Dirección |

## 4. Recorrido pendiente tras la aprobación de Meta

Ninguno de estos pasos se ejecuta ahora; cada uno exige confirmación expresa de Dirección.

1. Meta aprueba y la app pasa a modo Live con el acceso necesario. Confirmar en Meta que el webhook y la URL de eliminación de datos siguen válidos.
2. Dirección carga en production las variables de «Conectar con Meta» (`ES_WA_APP_ID`, `ES_WA_APP_SECRET`, `ES_WA_SIGNUP_CONFIG_ID`) y la del servicio de IA; la plataforma no las escribe.
3. Activar `ES_WA_SIGNUP_TENANTS` primero para una sola empresa interna o piloto (nunca `*` de entrada) y probar alta, recepción, respuesta entregada y desconexión con número real **de prueba** autorizado.
4. Revisar el estado comercial del producto (hoy «Bajo solicitud» para externos), el Price enlazado y el primer cobro con una empresa piloto.
5. Ampliar a empresas externas de una en una; comprobar el aislamiento con tráfico real y el consumo de créditos de IA.
6. Aviso a clientes (sin enviar hoy) y retirada del aviso de «Meta pendiente» en la ficha.

## 5. Riesgos y decisiones

- Si Meta rechaza o pide cambios: se mantiene la conexión manual; no hay que tocar código, salvo textos o permisos que Meta exija.
- Permiso corporativo de administración de WhatsApp IA para la empresa interna: preparado en la PR #1420 (borrador, apilada sobre #1417 y #1415); sin fusionar.
- Qué falta para activar tras la aprobación (sin leer ni cambiar valores sensibles): comprobar con Dirección, en Railway y sin que la plataforma los lea ni escriba, que están definidas `ES_WA_APP_ID`, `ES_WA_APP_SECRET`, `ES_WA_SIGNUP_CONFIG_ID`, `ES_WA_SIGNUP_TENANTS` (empresa piloto) y las del servicio de IA (`ES_AI_*`). Su estado actual NO está verificado por esta sesión.
- Documento `bloqueos-externos-voice-whatsapp.md` desactualizado: conviene retirarlo o fecharlo al cerrar este recorrido (cambio documental aparte).
