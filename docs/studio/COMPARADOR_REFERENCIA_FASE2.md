# ES-048 · captura de URL de referencia y análisis (implementado)

Sustituye al diseño previo (solo papel). No se necesita renderizador nuevo: el repositorio ya trae Chromium desechable (`server/pdfGenerator.ts:launchDisposableBrowser`, el de «Comprobar cookies») y la defensa SSRF de `server/hotelIcalFetch.ts` (`resolvePublicTarget`, `isPublicAddress`). Por eso NO hay petición de infraestructura.


> **AVISO DE SEGURIDAD (hallazgo ALTO sin arreglar): la captura queda APAGADA a nivel de servidor y NO debe encenderse.** La validación solo cubre la navegación y las subpeticiones de la primera página. NO cubre popups ni pestañas nuevas (`window.open`, formularios con `target`), ni WebSocket ni SharedWorker, que pueden salir a cualquier esquema, puerto o IP interna; Chromium corre con `--no-sandbox` dentro del contenedor y los popups no tienen límite. Cualquier administrador que añada su dominio podría explotarlo. Por eso existe el interruptor de servidor `STUDIO_REF_CAPTURE_SERVER_ENABLED` (solo `1` o `true` lo enciende; sin definir = apagada): apagado, `captureReferenceUrl` no abre el navegador (error `disabled_by_server`), `setRefCaptureHosts` rechaza guardar una lista no vacía (vaciarla sí se permite) y `getRefCaptureHosts` devuelve `serverEnabled: false` para que la interfaz muestre «Captura desactivada por el servidor» y no ofrezca el botón. Mantenerla apagada es una decisión de seguridad. Arreglo real pendiente: proxy local que valide y fije la IP de TODO el tráfico + sandbox o servicio aislado.

## Captura (`server/studioRefCapture.ts`, procedimiento `cms.captureReferenceUrl`)
- Apagada por defecto: solo captura hosts de `system_settings.studio_ref_capture_hosts` (administración; vacío = apagada). Acepta el host y sus subdominios.
- Solo `https` puerto 443, sin usuario ni contraseña, sin nombres internos (`localhost`, `.local`, IP privadas en cualquier notación).
- DNS resuelto una vez; si alguna dirección no es pública se rechaza; la IP validada se FIJA en Chromium (`--host-resolver-rules=MAP host ip`).
- Redirecciones: máximo 3 y solo al mismo host (la IP fijada sigue valiendo). Cada subpetición: https:443, GET, host que resuelve a direcciones públicas.
- Contexto de navegador nuevo y desechable: sin cookies ni sesión. Animaciones y transiciones se congelan antes de medir.
- Una captura a la vez en el proceso; 20 al día por empresa; 25 s; 12 000 px de alto; 8 MB. La imagen no se guarda. Se registra empresa, host (sin ruta), resultado y duración.
- Devuelve además hasta 600 elementos con caja y propiedades calculadas de una lista cerrada (color, fondo, tipografía, márgenes…; sin textos del sitio): alimenta el inspector de referencia.

## Límites que se declaran
- Subpeticiones a OTROS hosts (CDN, fuentes) resuelven DNS por su cuenta en Chromium: queda una ventana de rebinding mínima para recursos (nunca para el documento). Segunda barrera recomendada: reglas de salida de red del contenedor.
- Sin un Chromium instalado en el servidor la captura falla con un mensaje genérico (los PDF y las cookies tienen el mismo requisito).
- El inspector solo existe para capturas hechas por el servidor; una imagen suelta no lleva propiedades. Se pueden trasladar colores, anchura/altura (`box`), rellenos y márgenes (`space`), radio y sombra (`look`) y tamaño, grosor, interlineado y espaciado de letras (`typo`), siempre con una lista «ahora → nuevo» que el diseñador marca y aplica (Ctrl+Z lo deshace), al dispositivo de la pestaña. Familia tipográfica, bordes y filtros no tienen equivalente exacto y no se trasladan.

## Análisis (heurísticas sobre píxeles, `shared/studio/refAnalysis.ts`, umbrales en `TH`)
Color (diferencia ≥ 6 %), alineación (≥ 4 px), tamaño (≥ 8 %), tipografía (altura de línea o paso ≥ 15 %, nº de líneas), imágenes ausentes (zonas de textura densa por celdas de 16 px, ≥ 6 celdas), secciones (cambio de color de fondo mantenido ≥ 48 filas; si no, bandas de ~800 px). No identifican familias tipográficas ni certifican: orientan la revisión.

## Registro histórico
Solo cifras (sin imágenes ni nombres de archivo), en `localStorage` de este navegador, 30 entradas. No hay almacenamiento compartido (haría falta una migración).
