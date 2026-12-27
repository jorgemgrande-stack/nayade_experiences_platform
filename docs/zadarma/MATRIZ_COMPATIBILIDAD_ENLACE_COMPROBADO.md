# Matriz de compatibilidad del enlace de socio comprobado (G7) — CRM #301 × Core #1430

Todo en simulación: Core con Zadarma simulado, MySQL local aislado, operadores y enlaces ficticios del arnés de pruebas, navegador (Playwright) con el CRM compilado. Sin credenciales, enlaces ni proveedores reales.

SHA probados: Core #1430 `1246ed41`; CRM #301 `c8c8110f`; «Core anterior» = integración `5c9dfb16`; script de QA #1443.

| CRM | Core | Resultado | Evidencia |
|---|---|---|---|
| #301 (`c8c8110f`) | #1430 (`1246ed41`) | **Correcto**: sin verificar → aviso y no entregable; verificado → entregable; sustituir enlace borra la comprobación; vaciar la fecha la revoca; quitar el enlace la borra; guardar otra cosa no la pisa | QA 1440, 768 y 390 px: sin problemas; sin desbordes; sin excepciones |
| Anterior (emulado: se elimina `referralVerifiedOn` de cada PUT) | #1430 | **Seguro**: el enlace guardado queda sin comprobar y **no se entrega** (comportamiento buscado); no hay error | QA con `OLD_CRM=1`; el Core responde `referral_verified` pendiente y `linkIssuable=false` |
| #301 (`c8c8110f`) | Anterior (`5c9dfb16`) | **Correcto tras corregirlo**: el primer intento (`effbb545`) enviaba el campo y el Core anterior respondía **400** (cuerpo estricto). Ahora el CRM solo envía el campo y muestra control/aviso si la lectura lo trae | Navegador: guardado 200, el PUT no lleva el campo, sin control ni aviso; prueba unitaria `knowsReferralVerification` |
| **Anterior REAL** (`3b70b289`, compilado) | #1430 | **Seguro**: guarda (200), no envía ni muestra el campo; la «Preparación» del Core ya indica «Enlace comprobado: Pendiente» y «Enlace entregable: no» | `qa-crm-anterior-real.mjs` |
| Anterior real | Anterior | Sin cambios respecto a hoy (no se ha repetido) | — |
| Cualquiera | #1430 con documento guardado antes del campo | Se lee como «sin comprobar» (`null`): el enlace queda cerrado hasta anotar la fecha | Pruebas `partnerProgram.test.ts` y `telephonyPartnerVerified.test.ts` |

## Permisos y aislamiento

| Caso | Resultado |
|---|---|
| Operador de administración | Ve y edita el programa de socios |
| Operador de ventas | No ve ni edita el programa y no recibe sus datos |
| Sin sesión de operador | **HTTP 401** explícito en `GET`/`PUT` del programa y `GET` de empresas, sin datos en el cuerpo |
| Enlace completo | Ninguna respuesta del plano de control lo contiene (solo la versión enmascarada) |

## Límites

- No se ha probado la entrega real del enlace a una empresa por el canal firmado del Core (requiere la modalidad abierta y un enlace real comprobado por Dirección).
- La entrega por el canal firmado se probó a nivel de API del plano de control (caducidad, reutilización, aislamiento, comprobación), no desde el flujo de alta de una empresa en el navegador.
- Antes de entregar ningún enlace de referencia: publicar #1430 y CRM #301 y anotar la comprobación en el CRM.
