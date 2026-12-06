# Gestión del correo profesional (Configuración › Dominio propio)

Estado: **desarrollado y probado con respuestas simuladas; no verificado con un servicio real de Dinahosting.**

## Qué se verificó con el proveedor (06/12/2026, solo lectura)
- La cuenta tiene **0 alojamientos** (`Services_GetHostings`): no hay ningún correo contratado sobre el que operar.
- `System_ListMethods`: la API expone 485 comandos; figuran todos los de las tablas de abajo.
- Parámetros: «DH Api Documentation» (31/08/2026). Datos de conexión (IMAP 993, SMTP 465, usuario = dirección, webmail): ayuda pública de Dinahosting; POP3 no está documentado y no se muestra.
- **No se ha enviado ninguna orden de correo a Dinahosting.** «Existe en la API» no significa que el plan «Hosting Correo» lo admita: si lo rechaza, el panel lo dice y no muestra controles.

## Sin confirmar hasta el primer servicio real
- Codificación de listas (`destination[0]`), forma de las respuestas (se leen con tolerancia; lo no reconocido es «no se sabe»), formato del espacio usado y de las copias, códigos de «función no incluida».
- Si activar DKIM publica el registro DNS por sí mismo.
- La restauración se describe como recuperar el buzón del día elegido; el alcance exacto no está documentado.

## No ofrecido (no existe comando)
Renombrar un buzón y cambiar su cuota individual. El panel explica cómo cambiar de dirección.

## Operaciones
| Acción | Comando | Alcance | Existe en la API | En nuestro plan | Prueba |
|---|---|---|---|---|---|
| Crear buzón | `Hosting_Email_Account_Create` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Restablecer contraseña | `Hosting_Email_Account_SetPassword` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Activar | `Hosting_Email_Account_Activate` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Desactivar | `Hosting_Email_Account_Deactivate` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Vaciar mensajes | `Hosting_Email_Account_Empty` | Buzón · pide confirmación | Sí | Sin verificar | Simulada: correcta |
| Eliminar buzón | `Hosting_Email_Account_Delete` | Buzón · pide confirmación | Sí | Sin verificar | Simulada: correcta |
| Copias a otras direcciones | `Hosting_Email_Account_SetCopyTo` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Quitar copias | `Hosting_Email_Account_RemoveCopyTo` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Crear redirección | `Hosting_Email_Redirection_Create` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Editar redirección | `Hosting_Email_Redirection_Update` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Eliminar redirección | `Hosting_Email_Redirection_Delete` | Buzón · pide confirmación | Sí | Sin verificar | Simulada: correcta |
| Activar comodín | `Hosting_Email_Redirection_ActivateCatchAll` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Desactivar comodín | `Hosting_Email_Redirection_DeactivateCatchAll` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Configurar respuesta automática | `Hosting_Email_Autoresponse_Create` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Activar respuesta | `Hosting_Email_Autoresponse_Activate` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Desactivar respuesta | `Hosting_Email_Autoresponse_Deactivate` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Eliminar respuesta | `Hosting_Email_Autoresponse_Delete` | Buzón · pide confirmación | Sí | Sin verificar | Simulada: correcta |
| Borrado automático | `Hosting_Email_AutomaticDeletion_CreateRule` | Buzón · pide confirmación | Sí | Sin verificar | Simulada: correcta |
| Retirar borrado automático | `Hosting_Email_AutomaticDeletion_DeleteRule` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Crear filtro | `Hosting_Email_Filter_Create` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Regla de spam | `Hosting_Email_Filter_CreateForSpam` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Eliminar filtro | `Hosting_Email_Filter_Delete` | Dominio · pide confirmación | Sí | Sin verificar | Simulada: correcta |
| Filtro por país | `Hosting_Email_Filter_SetGeolocalization` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Activar antispam | `Hosting_Email_Antispam_Activate` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Desactivar antispam | `Hosting_Email_Antispam_Deactivate` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Acción antispam | `Hosting_Email_Antispam_SetConfig` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Exigencia antispam | `Hosting_Email_Antispam_SetScore` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Permitir remitente | `Hosting_Email_Antispam_AddDomainToWhitelist` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Quitar permitido | `Hosting_Email_Antispam_RemoveDomainFromWhitelist` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Bloquear remitente | `Hosting_Email_Antispam_AddDomainToBlacklist` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Quitar bloqueado | `Hosting_Email_Antispam_RemoveDomainFromBlacklist` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Acción antivirus | `Hosting_Email_Antivirus_SetConfig` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Filtro de adjuntos | `Hosting_Email_Antivirus_UpdateAttachedFileFilter` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Activar DKIM | `Hosting_Email_Dkim_Activate` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Desactivar DKIM | `Hosting_Email_Dkim_Deactivate` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Activar TLS | `Hosting_TlsMail_Activate` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Desactivar TLS | `Hosting_TlsMail_Deactivate` | Dominio | Sí | Sin verificar | Simulada: correcta |
| Importar por IMAP | `Hosting_Import_ApplyForEmailAccountImap` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Importar por POP | `Hosting_Import_ApplyForEmailAccountPop` | Buzón | Sí | Sin verificar | Simulada: correcta |
| Restaurar buzón desde copia | `Hosting_Backup_Restore_EmailAccounts` | Buzón · pide confirmación | Sí | Sin verificar | Simulada: correcta |

## Lecturas
- `Hosting_Email_Account_GetAll`
- `Hosting_Email_Account_Get`
- `Hosting_Email_Account_GetCopyTo`
- `Hosting_Email_UsedSpace_Get`
- `Hosting_Email_Redirection_GetAll`
- `Hosting_Email_Autoresponse_Get`
- `Hosting_Email_Filter_GetAll`
- `Hosting_Email_Filter_GetGeolocalization`
- `Hosting_Email_Antispam_GetConfig`
- `Hosting_Email_Antispam_GetScore`
- `Hosting_Email_Antispam_GetWhitelist`
- `Hosting_Email_Antispam_GetBlacklist`
- `Hosting_Email_Antivirus_GetConfig`
- `Hosting_Email_Dkim_IsActive`
- `Hosting_Email_Dkim_Get`
- `Hosting_TlsMail_Get`
- `Hosting_GetMailInfo`
- `Hosting_Import_ListAll`
- `Hosting_GetDaysWithBackups`
- `Hosting_Backup_GetEmailAccounts`
- `Hosting_Backup_GetStatus`

## Seguridad
- El hosting sale del servicio activo de la empresa; el navegador no nombra comandos ni hostings. Solo rol de administración; el soporte no puede ejecutar cambios (`domains.mailAction` vetado).
- Contraseñas: se envían al proveedor y se descartan; no están en historial, registros ni respuestas.
- Sin respuesta del proveedor no se repite: se comprueba leyendo; si no, «requiere revisión».
- Historial en `domain_mail_events` (CRM 0059). Sin esa tabla se puede consultar pero no cambiar.

## Para activarlo en production
1. Aplicar la migración CRM 0059 (aditiva) con la vía protegida.
2. Publicar plano de control y Core.
3. No se exige una compra de prueba previa (decisión de Dirección, 06/12/2026): se da por válido con las pruebas actuales (servidor simulado).
4. Con el primer pedido real de correo: comprobar el alta y el estado del servicio.
5. Las acciones de buzón (alta, cambio de contraseña, borrado…) se validan solo cuando el cliente las use o con su permiso, empezando por las lecturas.

## Pruebas y capturas
`server/mailAdmin.test.ts`, `server/domainServices.test.ts`. Capturas (pantalla real, servidor simulado): `docs/elephant-source/capturas/correo-buzones/`.
