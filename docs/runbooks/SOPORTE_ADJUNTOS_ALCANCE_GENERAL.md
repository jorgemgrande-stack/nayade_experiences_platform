# Adjuntos de soporte: alcance «General con revisión»

Decisión de Dirección (20/12/2026). Sustituye la renovación manual cada 30 días del alcance «todas las empresas».

## Qué es
- Alcance `standing` del ajuste `support.attachments.scope` (CRM > Tickets > «Adjuntos por empresa»). Todas las empresas pueden usar adjuntos, **sin caducidad que corte el servicio**.
- Solo lo cambia un superadmin (`tickets:restricted`), con motivo (≥10 caracteres) y confirmación. Queda en el historial versionado del CRM y en el registro operativo (`attachment_scope_enable_standing`, `attachment_scope_confirm_review`, `attachment_scope_disable_all`).

## Garantías
1. **ClamAV obligatorio.** Solo aplica con el análisis antivirus ACTIVADO (comprobado en cada petición). Para establecerlo hace falta además que clamd responda y las firmas tengan menos de 48 h. Con el antivirus desactivado el alcance deja de aplicarse (el ajuste se conserva); nunca convive con el modo temporal «sin analizar».
2. **Nada sin analizar ni bloqueado se entrega.** Un archivo nuevo nace pendiente (cuarentena) y solo se descarga cuando sale `clean`. Con ClamAV caído el worker NO marca el archivo como fallido: sigue pendiente y se reintenta cada 5 minutos hasta que el servicio vuelva.
3. **Se mantienen** las exclusiones por empresa (mandan siempre), los permisos, el aislamiento entre empresas (404 uniforme), la retirada y la revocación inmediata («Cerrar todas las empresas»).
4. **Revisión cada 90 días.** `reviewDueAt` = 90 días desde la última confirmación. Vencida: aviso en el CRM y alerta interna `admin.attachments_scope_review` (recordatorio semanal); el servicio NO se corta ni se degrada. Confirmar la revisión en el CRM reinicia los 90 días.
5. **Alerta ante indisponibilidad del antivirus:** `admin.antivirus_down` (5 minutos sin respuesta, crítica), además de firmas obsoletas, cola acumulada, errores reiterados y saturación.

## Operación
- Activar: CRM > Tickets > Adjuntos por empresa > «Habilitar todas las empresas — General con revisión».
- Revisar (cada 90 días o al recibir el aviso): comprobar ClamAV sano, exclusiones y hallazgos bloqueados; «Confirmar revisión (90 días)».
- Cerrar al instante: «Cerrar todas las empresas» (quedan solo las dadas de alta una a una).
- El alcance temporal de 30 días sigue existiendo para uso extraordinario.
