# Revisión del enlace de socio comprobado (G7): evidencia, orden Core → CRM y reversión

Para cuando Soporte libere la ventana. Nada de esto se ha fusionado ni publicado. Todo en simulación (sin credenciales, enlaces ni proveedores reales).

## SHA y estado
| PR | Repo | SHA | CI |
|---|---|---|---|
| #1430 asistente por referencia | Core | `1246ed41` | Validación previa verde |
| CRM #301 enlace comprobado | CRM | `c8c8110f` | build verde |
| #1443 QA de G7 (esta PR, borrador) | Core, base #1430 | ver la PR | en curso al redactar |

## Evidencia
- **Interfaz, CRM #301 × Core #1430:** 1440, 768 y 390 px sin problemas (`scripts/mibe/qa-crm-enlace-comprobado.mjs`).
- **Sin sesión, con respuesta HTTP explícita:** `GET` y `PUT` del programa de socios y `GET` de empresas devuelven **HTTP 401** `{"error":"unauthorized"}`, sin enlace ni campos del programa en el cuerpo (`qa-crm-anterior-real.mjs`).
- **Build REAL anterior del CRM (3b70b289) × Core nuevo:** guarda (200), no envía el campo, no muestra control de comprobación y la «Preparación» (que genera el Core) ya muestra «Enlace comprobado en el panel del proveedor: Pendiente» y «Enlace entregable a empresas: no». Seguro, sin error.
- **CRM #301 × Core anterior (`5c9dfb16`):** guarda 200, sin control ni aviso (tras corregir el 400 del primer intento).
- **Canal firmado (Core → plano de control), pruebas nuevas en `server/controlPlane/telephonyApi.test.ts` (21 pasan):** token caducado → 401; token con la empresa cambiada sin volver a firmar → 401; cada token se usa una vez (el segundo, 409); la entrega queda en la traza de la empresa que la pidió, no de otra, sin el enlace en la traza; sin comprobación en el panel del proveedor el canal no entrega (409) y con ella sí. Las pruebas previas ya cubrían firma inválida, otro secreto, otro tipo de token, empresa inexistente, modalidad cerrada y que la entrega no cambia la atribución.
- **No probado:** entrega con un enlace real comprobado por Dirección; compra, pilotos, contactos.

## Orden de publicación
1. **Core #1430** (con #1443 opcional, solo QA). Verificar CI del SHA exacto y, si cambia la integración, la suite completa.
2. **CRM #301.** Puede ir antes o después de #1430 (compatible en ambos sentidos, ver la matriz), pero lo razonable es Core primero para que el CRM vea el campo desde el principio.
3. Anotar en el CRM la comprobación del enlace propio en el panel de Zadarma **solo cuando Dirección lo haga**. Hasta entonces el enlace no se entrega a ninguna empresa.
Las cadenas de permisos (#1415→#1417→#1420) y de consumo (#1383→#1394→#1395) siguen su orden propio; #1430 no depende de ellas.

## Reversión
- **CRM #301:** revertir el commit de fusión; el CRM vuelve a no enviar ni mostrar el campo. El Core sigue cerrando el enlace sin comprobación.
- **#1430:** revertir el commit de fusión. Sin migraciones ni variables. El campo `referralVerifiedOn` cifrado queda en el documento y el código anterior lo ignora; los secretos SIP se borran con `clearSipCredentials` o al desconectar la cuenta; el registro de autorización del titular vive dentro de `zadarma_pbx_config` y el código anterior lo ignora.
- **#1443:** solo pruebas y scripts; revertir sin efecto en producción.
