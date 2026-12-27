# Elephant Reception AI — guía de aceptación conjunta (28/12)

Para Jorge. Dos partes: **A) navegador** (sin coste ni llamadas) y **B) integración real con Phone** (requiere tu presencia y tus decisiones). Nada de esto se ha ejecutado con servicios reales: lo desarrollado está probado con pruebas automáticas y en el laboratorio con datos simulados.

## A. Navegador (empresa de prueba, sin telefonía)
1. **Configuración → Voice IA** (`/admin/commercial/voice-setup`, en alemán: cambia el idioma del panel). Debe verse el recorrido de 6 pasos, la lista «faltan pasos», los 4–5 pasos con título, descripción y detalle **en tu idioma** (antes la lista y los detalles salían en español).
2. **Telefonía opcional.** Sin telefonía conectada debe aparecer un aviso **informativo gris** («aún no has conectado la telefonía, es opcional»), no un aviso de incidencia. Solo con las llamadas ya desviadas al asistente y sin destino vinculado sale la **incidencia en rojo**.
3. **Mi recepcionista.** «Personaliza tu recepcionista»: nombre, voz, saludo, reglas. Guardar no cambia el proveedor. Cada empresa tiene su propia identidad, instrucciones y conocimiento.
4. **Prueba de navegador** (`Probar desde el navegador`): consume minutos de **tu** cuenta de Vapi (coste de proveedor). Solo con tu presencia.
5. «Crear mi recepcionista» / «Actualizar instrucciones» **en una empresa que no sea Big Elephant**: nunca aparece el perfil de Elea (guarda `eleaApply`; probado).

## B. Integración real con Phone (solo Jorge)
1. Elegir el número virtual propio de Zadarma (la titularidad se comprueba con Phone; si no coincide, falla cerrado: no se planifica nada).
2. Pantalla de plan de desvío (solo lectura, `voiceSetup.zadarmaRoutePlan`): muestra el destino previsto; **no aplica nada**.
3. En Vapi: crear la troncal `byo-sip-trunk` y el `byo-phone-number`, asignar el asistente. Si Vapi exige `{número}@{credencial}.sip.vapi.ai` en vez de `+NÚMERO@sip.vapi.ai`, se cierra con la primera llamada real.
4. Desvío de la extensión 103 / escenario 11 de Zadarma, activación pública de Elea y «marcar configuración completada»: **decisión tuya**.
5. Llamada de aceptación real (consumo): comprobar que aparece en historial con resumen y coste, y la correlación con `pbx_call_id` solo si hay evidencia.

## Criterios (respuestas oficiales de Zadarma)
Número virtual propio como único destino SIP · sin parámetros personalizados · sin ruta alternativa (si el asistente no atiende, la llamada desviada no se atiende) · un NOTIFY_END por extensión con el mismo `pbx_call_id`. Detalle en `ZADARMA-VAPI-DESTINO-SIP.md` §7.

## Estado (qué es qué)
| Parte | Estado |
|---|---|
| Recorrido, perfil por empresa, aislamiento, guarda Elea, equivalencia del prompt (hashes golden) | Desarrollado, integrado, probado con pruebas automáticas |
| Textos alemanes de estado y aviso opcional de telefonía | Desarrollado (PR en borrador); pendiente de publicar |
| Titularidad de números y plan de desvío | Publicado (solo lectura) |
| Modelo reseller / managed | Preparado y **apagado**; no se anuncia mientras Vapi no lo confirme |
| Llamada real, desvío 103, Elea pública | Pendiente de Jorge |
