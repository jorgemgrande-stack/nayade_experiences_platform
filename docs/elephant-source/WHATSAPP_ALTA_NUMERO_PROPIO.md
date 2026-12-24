# Alta de un número propio en Elephant Connect (WhatsApp Business) con un fijo de Zadarma

Referencia para futuras implantaciones en clientes. Procedimiento seguido el 24-25/12/2026 con Big Elephant
(IRON ELEPHANT CONSULTING SL, tenant `big-elephant`) y el fijo +34 919 930 267. No contiene credenciales.

## Quién hace cada cosa

| Paso | Lo hace | Se puede automatizar |
|---|---|---|
| Contratar el número en Zadarma (a nombre de la empresa) | Titular | No: la numeración española solo la contrata la empresa |
| Enrutar el número a una extensión sin IVR, locución, grabación ni desvíos | Elephant Phone | Sí (ya lo hace el asistente de telefonía) |
| Tener un teléfono (softphone/app) registrado y con audio | Titular | No |
| Portfolio de negocio de Meta verificado y app de Meta (proveedor de tecnología) | Titular y Elephant | Parcial |
| Crear la cuenta de WhatsApp Business (WABA) y registrar el número | Titular, con la llamada de voz | No: exige recibir el código |
| Método de pago y condiciones de Meta | Titular | No: lo exige Meta |
| Generar la clave permanente del usuario del sistema | Titular | No: se muestra una sola vez |
| Pegar la clave y los dos identificadores en el panel | Titular | No (la clave es secreta); los identificadores sí |
| Suscribir la app a la cuenta, comprobar conexión, webhook y estados | Elephant | Sí (botones «Probar conexión» y «Suscribir la app») |
| Modo de IA, conocimiento, perfil de empresa | Elephant con el titular | Sí |

## Procedimiento

1. **Número.** En Zadarma, números virtuales → España → fijo de la provincia elegida, a nombre de la empresa.
   Un fijo no recibe SMS: la verificación de Meta se hace por **llamada de voz**.
2. **Telefonía.** Entrante a una sola extensión (la del titular), sin IVR, locución, grabación, Elea ni desvíos.
   Comprobar audio real en ambos sentidos antes de pedir el código. Si hay timbrado simultáneo o Elea, apagarlos
   durante la verificación y restaurarlos después.
3. **Meta (Business Suite y developers).** Con el portfolio ya verificado: en la app → caso de uso «Conectar en
   WhatsApp» → Paso 2 «Agregar número de teléfono». El asistente pide número y método (llamada), verifica el
   código y crea la cuenta con nombre comercial, categoría, país, web y zona horaria. Una cuenta de pruebas de Meta
   no admite más números: la de producción es una WABA nueva dentro del mismo portfolio.
4. **Nombre visible.** Meta lo revisa (en revisión no se modifica). Mientras tanto la cuenta funciona con límites.
5. **Facturación.** En «Cuentas de mensajes → Editar»: divisa (EUR, no se cambia después de los primeros cobros),
   método de pago y aceptación de condiciones, por el titular.
6. **Credenciales permanentes.** En el usuario del sistema del portfolio: dar acceso total a la cuenta nueva y
   «Generar token» para la app, caducidad «Nunca», permisos `business_management`, `whatsapp_business_management`
   y `whatsapp_business_messaging`. La copia el titular.
7. **Elephant.** En el panel de la empresa (Configuración › Integraciones › WhatsApp Business, o la dirección
   `/admin/configuracion/integraciones?servicio=whatsapp_cloud`): sustituir el identificador del número y el de la
   cuenta, y pegar la clave de acceso. Los demás campos (clave secreta de la app, clave de verificación) no cambian
   si es la misma app; en blanco = se conservan. Guardar y pulsar «Probar conexión».
8. **Webhook.** En «Conexión con Meta» pulsar «Suscribir la app»: Elephant suscribe la app a la cuenta con la
   dirección de la empresa. No activar «Suscribir webhooks» en el asistente de Meta (es de ámbito de app).
9. **WhatsApp IA.** Modo «Sugerencias — el equipo revisa y envía», respuesta automática apagada, conocimiento
   cargado en la pestaña Conocimiento. No usar documentos privados de prueba como conocimiento.
10. **Perfil comercial.** Descripción, web, categoría y logotipo oficiales (solo datos verificados).
11. **Prueba real.** Escribir desde un móvil al número oficial: debe llegar a la Bandeja con el contacto vinculado
    al CRM sin duplicados; generar una sugerencia; responder a mano y ver «Entregado»/«Leído»; enviar foto, PDF,
    vídeo y nota de voz y comprobar apertura y descarga.

## Comportamiento esperado al cambiar de número

- Los mensajes nuevos entran por el número definitivo; las conversaciones antiguas conservan su canal de origen.
  Aparece una conversación nueva para el mismo contacto, que queda vinculado al mismo contacto del CRM.
- Se conservan historial, archivos, conocimiento, ajustes de IA, créditos y licencias: solo cambian dos identificadores y la clave.

## Costes y limitaciones

- Zadarma: alta del fijo 0 €, cuota mensual del número (3,40 €/mes en el caso de Big Elephant) y consumo de llamadas.
- Meta: conversaciones de WhatsApp facturadas por Meta a la empresa según tarifa; la tarjeta es del titular.
- Alta sin límite de mensajes hasta aprobar el nombre visible. Llamadas de WhatsApp (SIP) no activadas: no es necesario.
- Un fijo puede no recibir la llamada de verificación de Meta; en Big Elephant funcionó. No hay garantía de Zadarma.
- El número no puede estar a la vez registrado en la app de WhatsApp de un móvil.

## Reversión

1. En Configuración › Integraciones › WhatsApp Business, restaurar el identificador del número y el de la cuenta de
   la cuenta anterior (ya guardados fuera del sistema por quien hace el cambio). La misma clave permanente sirve si el
   usuario del sistema conserva acceso a ambas cuentas.
2. Pulsar «Probar conexión» y «Suscribir la app» de nuevo.
3. No hace falta borrar nada en Meta: la cuenta nueva y su número se conservan.

Registro del caso de Big Elephant (identificadores no secretos): cuenta de pruebas WABA 2532899477197058, número
1595009697024529; cuenta definitiva WABA 1170652655677713, número 1487130167822399.

## Limitaciones encontradas en la implantación real (25/12/2026)

- El asistente de Meta para crear la cuenta de WhatsApp Business solo aparece dentro del flujo de la app (Paso 2 › Agregar
  número de teléfono). El diálogo «Cuentas de mensajes › Agregar» y «Conectar cuenta de WhatsApp» no la crean.
- La zona horaria de la cuenta de mensajes puede quedar en la de otro país (aquí Europe/Vienna); cambiarla exige aceptar
  condiciones de Meta y la hace la persona titular.
- El nombre visible queda «en revisión» y limita el volumen hasta su aprobación; no se modifica mientras se revisa.
- Meta avisa de la configuración SIP de las llamadas de WhatsApp: no se activa ni se toca.
- La verificación por llamada la completa la persona titular delante del teléfono; el fijo debe sonar solo en un
  teléfono accesible (en Zadarma, temporalmente a una sola extensión) y recuperar después su ruta normal.
- Meta no permite añadir más números a la cuenta de pruebas de Meta; cada número definitivo va en una cuenta nueva.
- Los identificadores y la clave se teclean en Configuración › Integraciones; la clave permanente la genera la persona
  titular en el usuario del sistema y no se muestra ni se copia en informes.
- La foto del perfil de Meta no se puede subir de forma automática (el selector de archivos es nativo): la sube la
  persona titular. El símbolo preparado está en `docs/elephant-source/assets/whatsapp-perfil/`.

## Validación en producción (Big Elephant, 25/12/2026)

Se probaron con tráfico real, desde el móvil de la Dirección, las tres modalidades de atención:

1. **Atención manual:** respuesta del equipo desde la Bandeja (Entregado › Leído).
2. **Sugerencias con revisión humana:** la IA propone y una persona decide; nada se envía sin acción humana.
3. **Respuesta automática:** probada por la Dirección, que la activó personalmente; la IA respondió sola y el mensaje
   se entregó y se leyó.

Configuración permanente tras las pruebas: modo **Sugerencias**, respuesta automática desactivada hasta nueva decisión de la
Dirección.

## Contrato de funcionamiento de WhatsApp IA

- **Modalidades** (selector «IA en WhatsApp» en la pestaña Configuración de la IA): *Apagada*; *Sugerencias* (la IA propone
  y una persona revisa, edita y envía; nunca sale nada sin acción humana); *Sugerencias y respuesta automática en su
  horario* (la IA contesta sola dentro del horario y con un límite de respuestas por conversación). Se recomienda
  arrancar siempre en Sugerencias y activar la automática solo por decisión expresa del titular.
- **Conocimiento:** pestaña Conocimiento, compartida con la Recepcionista IA, más el catálogo publicado. Solo contenido
  autorizado por la empresa; los documentos privados recibidos de clientes no son conocimiento. Los precios que la IA da
  salen de ahí: si hay cifras discrepantes entre fichas, corregir el conocimiento antes de activar la IA.
- **Indicaciones para la IA** (hasta 1500 caracteres): tono, preguntas por turno, qué no prometer. No sustituyen al catálogo.
- **Traspaso a una persona:** palabras clave y reglas en «Ajustes avanzados»; al alcanzar el límite por conversación la
  conversación pasa a una persona.
- **Créditos:** Elephant IA descuenta créditos por cada sugerencia o respuesta según su longitud y la información que
  maneja; el cupo del plan se reinicia el día 1 de cada mes. El Registro de la IA lista cada sugerencia y respuesta con
  su resultado. Cada «Sugerir respuesta con IA» consume créditos aunque no se envíe.
- **CRM:** el contacto se vincula por número internacional con el contacto existente (sin duplicar) y cada conversación
  conserva su canal de origen.
- **Acceso:** Mi espacio › módulo WhatsApp AI › «Abrir WhatsApp AI» abre la Bandeja de la empresa.

## Qué se ha comprobado y qué no (Big Elephant, producción)

| Elemento | Estado |
|---|---|
| Conexión, credenciales, suscripción de la app, «Probar conexión» | Verificado en producción |
| Recepción de texto real, Bandeja, contacto vinculado al CRM, historial anterior conservado | Verificado en producción |
| Envío manual con «Entregado» y «Leído» | Verificado en producción |
| Sugerencias de IA con revisión humana | Verificado en producción |
| Respuesta automática | Verificada en producción (prueba intencionada de la Dirección, 25/12 0:35); después desactivada |
| Contabilización de créditos | Observada en el panel (20 de 500 al cierre) |
| Foto, PDF, vídeo, nota de voz entrantes: descarga, almacenamiento, antivirus, enlaces firmados, aislamiento entre empresas | Solo pruebas automáticas (`server/whatsappMedia.test.ts`); **sin prueba real pendiente de ejecutar con el número definitivo** |
| Vídeo entrante de hasta 64 MB y análisis con ClamAV en producción | Desplegado y configurado; un vídeo real de 24/12 fue rechazado por el límite anterior; **sin reenvío real tras el despliegue** |
| Envío de adjuntos por el equipo | Solo pruebas automáticas; no probado en producción con este número |
| Llamadas de WhatsApp, plantillas, campañas | No implantado |

Los adjuntos se comprobarán durante el uso ordinario; cualquier fallo se trata como mantenimiento correctivo.

## Qué depende de Meta o de cada cliente (no lo garantizamos nosotros)

- Aprobación del nombre visible y, hasta entonces, límites de volumen.
- Que el fijo reciba la llamada de verificación (Zadarma no lo garantiza); que la cuenta no quede restringida.
- Aceptación de condiciones, divisa, zona horaria y método de pago: titular de la cuenta.
- Verificación del portfolio de negocio, validez de la clave permanente y revisión de la app.
- Tarifa de conversaciones de Meta (se factura al titular) y consumo de créditos de IA, que varía con el uso.
- La calidad de las respuestas depende del conocimiento que cargue cada empresa.

## Mantenimiento ordinario

- Estado: pestaña «Conexión con Meta» del panel (debe mostrar «Completa»); si falla, «Probar conexión» y «Suscribir la app».
- Si la clave caduca o se revoca: generar otra en el usuario del sistema y pegarla en Integraciones.
- Revisar créditos en la pestaña Configuración de la IA y el Registro de la IA ante cualquier respuesta dudosa.
- Mantener el modo Sugerencias salvo decisión expresa del titular; la respuesta automática no debe quedar activada sin acuerdo.
- Reversión: sección anterior.
