# ES-048 · captura de URL de referencia y análisis (implementado)

Sustituye al diseño previo (solo papel). No se necesita renderizador nuevo: usa el Chromium del sistema y la validación de direcciones públicas de `server/hotelIcalFetch.ts`. Por eso NO hay petición de infraestructura.


> **La captura está APAGADA a nivel de servidor y sigue así hasta autorización expresa de Dirección.** Interruptor `STUDIO_REF_CAPTURE_SERVER_ENABLED` (solo `1` o `true` la enciende; sin definir = apagada). Apagada, `captureReferenceUrl` no abre el navegador (error `disabled_by_server`), `setRefCaptureHosts` rechaza guardar una lista no vacía (vaciarla sí se permite) y `getRefCaptureHosts` devuelve `serverEnabled: false` para que la interfaz muestre «Captura desactivada por el servidor».

## Captura (`server/studioRefCapture.ts`, procedimiento `cms.captureReferenceUrl`)
- Apagada por defecto: solo captura hosts de `system_settings.studio_ref_capture_hosts` (administración; vacío = apagada). Acepta el host y sus subdominios.
- Solo `https` puerto 443, sin usuario ni contraseña, sin nombres internos (`localhost`, `.local`, IP privadas en cualquier notación).
- Todo el tráfico del navegador pasa por un proxy local propio de cada captura (`server/studioRefProxy.ts`): solo túneles al puerto 443 hacia nombres públicos, resolución validada y conexión a la dirección validada, con límites de túneles, nombres y bytes (30 MB).
- Redirecciones: máximo 3 y solo al mismo host. Cada petición de la página: https:443, GET, host público; 300 como mucho.
- Navegador aislado (`launchIsolatedBrowser`): con sandbox de Chromium (si no puede usarlo, la captura falla), entorno sin variables de la aplicación, perfil desechable, sin cookies, sesión ni descargas. Una sola ventana; en los documentos de la página se anulan workers, registro de service workers, conexiones persistentes y reglas de especulación escritas en el documento (la barrera de red es el proxy). La medición se hace aislada de los guiones de la página. Animaciones y transiciones se congelan antes de medir.
- Una captura a la vez en el proceso; 20 intentos al día por empresa; 25 s en total; 12 000 px de alto; 8 MB. La imagen no se guarda. Se registra empresa, host (sin ruta), resultado, duración y contadores.
- Devuelve además hasta 600 elementos con caja y propiedades calculadas de una lista cerrada (color, fondo, tipografía, márgenes…; sin textos del sitio): alimenta el inspector de referencia.

## Límites que se declaran
- El navegador aislado exige un servidor que permita el sandbox de Chromium (usuario sin privilegios y soporte del núcleo). La cuota y el turno viven en la memoria del proceso.
- Las capturas de la web propia (agentes de IA) y «Comprobar cookies» no usan este camino ni dependen del interruptor.
- Sin un Chromium instalado en el servidor la captura falla con un mensaje genérico (los PDF y las cookies tienen el mismo requisito).
- El inspector solo existe para capturas hechas por el servidor; una imagen suelta no lleva propiedades. Se pueden trasladar colores, anchura/altura (`box`), rellenos y márgenes (`space`), radio y sombra (`look`) y tamaño, grosor, interlineado y espaciado de letras (`typo`), siempre con una lista «ahora → nuevo» que el diseñador marca y aplica (Ctrl+Z lo deshace), al dispositivo de la pestaña. Familia tipográfica, bordes y filtros no tienen equivalente exacto y no se trasladan.

## Análisis (heurísticas sobre píxeles, `shared/studio/refAnalysis.ts`, umbrales en `TH`)
Color (diferencia ≥ 6 %), alineación (≥ 4 px), tamaño (≥ 8 %), tipografía (altura de línea o paso ≥ 15 %, nº de líneas), imágenes ausentes (zonas de textura densa por celdas de 16 px, ≥ 6 celdas), secciones (cambio de color de fondo mantenido ≥ 48 filas; si no, bandas de ~800 px). No identifican familias tipográficas ni certifican: orientan la revisión.

## Registro histórico
Solo cifras (sin imágenes ni nombres de archivo), en `localStorage` de este navegador, 30 entradas. No hay almacenamiento compartido (haría falta una migración).
