# Acceso corporativo (Mi Big Elephant): secreto `CORPORATE_ACCESS_SECRET`

El acceso diario de los empleados a la empresa interna usa pases firmados de 60 s y un solo uso (`/_corp/enter`).
Se firman y verifican con una variable **propia**, independiente de `SUPPORT_JWT_SECRET` (soporte delegado).

## Comportamiento
- Sin `CORPORATE_ACCESS_SECRET` (o con menos de 32 caracteres) el acceso corporativo queda **cerrado**: el plano de control responde que no está configurado y el Core no monta el canje. No hay reutilización del secreto de soporte.
- El soporte delegado no se ve afectado: usa solo `SUPPORT_JWT_SECRET`.
- Los pases caducan a los 60 s y no se pueden usar dos veces; un pase de soporte no vale aquí ni al revés (tipo y audiencia distintos).

## Dónde configurarla (mismo valor en los dos servicios de cada entorno)
| Entorno Railway | Servicio | Variable |
|---|---|---|
| production | Plano de control (`/cp/v1`) | `CORPORATE_ACCESS_SECRET` |
| production | Core (la aplicación que sirve los paneles de las empresas, incluida la interna) | `CORPORATE_ACCESS_SECRET` |
| live (pruebas) | Plano de control y Core de live | un valor **distinto** al de production |
Nada más: ni el CRM (front) ni la web necesitan la variable. Cada entorno tiene su propio valor.

## Generación (sin dejarla en historial ni en chats)
Genere 48 bytes aleatorios en su máquina y péguelos directamente en el panel de variables de Railway:
`node -e "process.stdout.write(require('crypto').randomBytes(48).toString('base64url'))"`
No la guarde en repositorios, documentos, tickets ni conversaciones.

## Rotación
1. Genere un valor nuevo.
2. Cámbielo en el plano de control y en el Core del mismo entorno (el orden da igual; entre ambos cambios los pases emitidos fallan y basta con pulsar de nuevo «Abrir»). Los pases viven 60 s: no hay nada que revocar.
3. Compruebe entrando desde Mi Big Elephant → Elephant Studio.
4. Rote cada 12 meses y siempre que salga de la empresa una persona con acceso a las variables de Railway.
