# Recorrido único de aceptación real · Elephant Voice (28/12)

Se ejecuta SOLO con Jorge presente, en big-elephant, en este orden. Ningún punto se da por aceptado hasta que Jorge lo confirme. Antes de empezar: ninguna otra persona con la extensión 100 abierta; cerrar pestañas de prueba; no tocar escenario 11 ni la 103 hasta el bloque 9.

**Acceso habitual:** Menú → Elephant Voice → **Centralita** (`/admin/atencion-comercial/centralita`). La configuración (Mis números, Configurar, Consumo) queda en segundo plano y no se usa en el recorrido salvo para mirar el consumo al final. No hay otra interfaz telefónica paralela.

| # | Bloque | Acción | Esperado |
|---|--------|--------|----------|
| 1 | Preparación | Abrir Centralita en el ordenador; chip «Teléfono cargado» | Una sola extensión 100 registrada; sin avisos de licencia |
| 2 | Interna | 101 (iPhone) llama a 100 y se descuelga en el ordenador | Audio en ambos sentidos; historial: **interna**, origen 101, destino 100, **sin consumo externo** |
| 3 | Interna cancelada | 101→100 y colgar antes de contestar | Interna cancelada; **sin pendiente** |
| 4 | Entrante, contesta el ordenador | Llamar al +34 919 930 267 desde un móvil; contestar en el ordenador | Suenan 100 y 101; al contestar deja de sonar la otra; audio bidireccional; **una** llamada de empresa, atendida, **un** consumo |
| 5 | Entrante, contesta el iPhone | Igual; contestar en el iPhone | El ordenador deja de sonar; historial: contestada por 101; sin pérdida ni pendiente |
| 6 | Varias pestañas | Dos pestañas de Centralita (visible/oculta) y llamada entrante | Suena **una sola vez**; se descuelga desde la visible; sin registros duplicados |
| 7 | Perdida | Entrante que nadie contesta | **Una** llamada perdida y **un** pendiente (no uno por extensión); «cancelada» no figura como perdida |
| 8 | Devolver | Desde Pendientes: llamar al número y anotar el intento | Saliente WebRTC desde 100: una llamada saliente; el pendiente conserva intento y no se cierra solo; nota guardada |
| 8b | Saliente al móvil | Desde Centralita llamar a un móvil | Audio bidireccional; una saliente consumida; sin pendiente |
| 8c | Aviso corporativo | Con una entrante sonando | Cuadro con contacto, número, línea, timbrado y enlace CRM; botones solo si actúan de verdad; Rechazar llega al otro extremo y consta rechazada |
| 8d | Navegación y micrófono | Cambiar de pantalla con la llamada en curso; primera llamada tras limpiar permisos | Dock/widget siguen operativos; se solicita micrófono y hay mensaje claro si se deniega |
| 9 | Reception AI (al final y con Dirección) | Sólo tras 1–8 y con orden expresa: preparar 103 y desvío SIP (`+NÚMERO@sip.vapi.ai`) | Ver `docs/reception-ai/ZADARMA-VAPI-DESTINO-SIP.md`. **Primera comprobación:** UNA llamada de prueba a la 103 y mirar el resultado en Vapi. Si se rechaza (401/«número no encontrado»), aplicar la variante B `NÚMERO@{credencial}.sip.vapi.ai` (ver `docs/zadarma/VAPI-CHECKLIST-INVESTIGACION-28-12.md`, puntos 2–4). **Sin ruta alternativa** si el destino falla: la llamada no se atiende y el panel lo dice. `pbx_call_id` no llega a Vapi: la correlación es por evidencia, nunca por coincidencia horaria |
| 10 | Cierre | Revisar Consumo | Una llamada = un consumo; internas sin consumo externo |

Qué hace el sistema ya probado de forma automática (sintético): un NOTIFY_END por extensión con `pbx_call_id` común; `answered` prevalece sobre `cancel` en cualquier orden y con duplicados; una única llamada empresarial y una única perdida; fallo técnico ≠ perdida; seguimientos manuales no se cierran solos; salientes WebRTC; internas sin consumo; aislamiento entre empresas; licencias por producto.

Lo que NO se prueba aquí: llamadas reales automáticas, cambios en Zadarma, escenario 11, Elea.
