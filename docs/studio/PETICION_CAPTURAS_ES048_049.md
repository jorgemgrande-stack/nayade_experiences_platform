# Capturas y comparación visual para agentes de IA (ES-048 / ES-049)

## Qué hay ya (sin infraestructura nueva)

El producto ya incluye un Chromium en su contenedor (`Dockerfile`, instalado para los PDF) y `puppeteer-core` (`server/pdfGenerator.ts`, `server/cookieAudit/runner.ts`). Las herramientas `capturar_pagina` y `comparar_con_referencia` (`server/studioAgentCapture.ts`) usan ese Chromium con la salida de red controlada (`server/guardedBrowser.ts`: proxy propio, entorno limpio y perfil desechable; sin sandbox obligatorio), el objetivo verificado de la empresa (`auditTarget`) y la comprobación de direcciones públicas (`resolvePublicTarget`). No se pide servicio, contenedor ni dependencia nueva (`sharp` ya es dependencia del proyecto).

Alcance: solo la página PUBLICADA de la propia web (el borrador se ve con `previsualizar`), en escritorio 1440 px, tableta 768 px y móvil 390 px, hasta 4000 px de alto, JPEG de hasta 250 KB. La comparación decodifica la imagen de referencia (PNG, JPEG o WebP, ~200 KB) y usa el comparador de ES-048 (`shared/studio/refCompare.ts`); no devuelve imágenes, solo porcentaje y regiones.

## Riesgo SSRF y mitigaciones aplicadas

- Solo se navega al origen de la empresa en curso (dominio público verificado); una redirección fuera de sus dominios se corta.
- Se comprueba que el dominio resuelve a direcciones públicas (lista de bloqueo de rangos privados/reservados, la de `hotelIcalFetch`); cada subrecurso exige https, GET y host público.
- Contexto de navegador limpio: sin cookies, sin sesión ni credenciales; sin service workers; se destruye al terminar.
- Tiempo máximo (25 s de navegación, 60 s en total), alto máximo, peso máximo; una captura a la vez por proceso y pausa de 5 s por empresa; límite de frecuencia de las herramientas (lectura) y auditoría de cada llamada.

## Qué NO está resuelto (hechos)

- **DNS fijado**: Chromium hace su propia resolución; no se puede fijar la IP validada (como sí hace la descarga iCal). Un DNS que cambie entre la comprobación y la conexión (rebinding) no queda cerrado del todo. Mitigación parcial: la navegación solo va a dominios verificados de la empresa y los subrecursos se comprueban en cada petición. Cierre completo: lanzar Chromium con `--host-resolver-rules` por captura o con un proxy de salida que fije destino; requiere decisión de infraestructura.
- **Coste**: un Chromium por captura (unos 150-300 MB de RAM y varios segundos de CPU); por eso hay una sola a la vez. Si Dirección quiere capturas concurrentes o masivas, haría falta un servicio aparte (contenedor con Chromium, cola y tope de coste) y no se ha dimensionado.
- **No verificado**: la captura real no se ha ejecutado en este entorno (sin Chromium local ni `sharp` instalado); las pruebas usan un navegador simulado y las que dependen de `sharp` corren en CI.

## Alternativa sin Chromium en servidor

El diseñador, desde Studio, usa la comparación local de ES-048 fase 1 (imagen aportada frente a la vista del editor, en su navegador) y pasa al agente el resultado, o el agente aporta su captura como referencia a `comparar_con_referencia`.
