# WhatsApp IA: origen central de «Conectar con Meta» (connect.bigelephant.es)

Estado: preparado en este PR (borrador). Nada de lo que describe el apartado 4 está hecho: DNS, Railway, variables y Meta
siguen sin cambios.

## 1. Qué resuelve

La ventana de «Conectar con Meta» ejecuta el SDK de Meta en un origen que debe figurar en los dominios permitidos de la
app. Sin origen central ese origen es el dominio de cada empresa (variable, y no sirve `app.bigelephant.es`: su pasarela
solo reenvía `/api/central/*` al Core). Con `ES_WA_SIGNUP_ORIGIN=https://connect.bigelephant.es` hay **un solo origen**,
independiente de cualquier empresa, y cada empresa recibe el resultado en su propio panel.

## 2. Qué cambia en el Core (este PR)

- `signupCentralHost()` (`server/whatsappCloud/metaSignup.ts`): host normalizado de `ES_WA_SIGNUP_ORIGIN`. Solo `https://host`
  sin ruta; sin la app de Meta configurada (`ES_WA_APP_ID`, `ES_WA_APP_SECRET`, `ES_WA_SIGNUP_CONFIG_ID`) no hay origen central.
- `createMetaSignupCentralRouter()` / `metaSignupCentralFromEnv()` (`server/whatsappCloud/metaSignupPage.ts`): sirve
  **solo** `GET /api/whatsapp/conectar` y **solo** si el `Host` es el del origen central. En cualquier otro host o ruta no
  responde y la petición sigue su curso normal. Límite de 120 peticiones por minuto e IP.
- `installTenantResolution()` (`server/_core/tenantRegistry/install.ts`): lo monta justo después del acceso centralizado y
  **antes** de resolver la empresa por el host, igual que `/api/central/*` en `app.bigelephant.es`. Solo en modo multiempresa.
- No cambia el cliente: el panel ya abre `url = {origen central}/api/whatsapp/conectar?state=…` y solo acepta el mensaje de la
  ventana que abrió, del origen exacto de esa URL. No hay migraciones.
- Las rutas por empresa (`/api/whatsapp/conectar` en el dominio de cada empresa) siguen funcionando: sin
  `ES_WA_SIGNUP_ORIGIN` el comportamiento es el de hoy.

## 3. Controles de seguridad

| Control | Cómo |
|---|---|
| Origen | Solo el host de `ES_WA_SIGNUP_ORIGIN`; comparación sobre host normalizado (minúsculas, sin puerto). Un host parecido (`connect.bigelephant.es.evil.test`) o `app.bigelephant.es` no lo sirve |
| `state` | HMAC-SHA256 con `ES_WA_APP_SECRET`; lleva empresa, usuario y origen de retorno; caduca a los 30 minutos; falso, manipulado, de otra app, caducado o ausente → 400 y no carga el SDK |
| `postMessage` (ventana) | Se envía solo a `returnOrigin` del `state` (nunca `*`); solo escucha mensajes de `*.facebook.com` |
| `postMessage` (panel) | Solo acepta el mensaje de la ventana que abrió, del origen exacto de la URL y del tipo `META_SIGNUP_MESSAGE` |
| Aislamiento | La ventana no lee ni escribe datos de ninguna empresa; solo lleva app, configuración, versión y destino. El canje del código lo hace después el panel, con su sesión y su empresa |
| Navegador | `Cache-Control: no-store`, CSP `default-src 'none'`, `frame-ancestors 'none'`, `Referrer-Policy` estricta |

Pruebas: `server/whatsappMetaSignupCentral.test.ts` (7), junto con `server/whatsappMetaSignup.test.ts` (17).

## 4. Requisitos externos (sin ejecutar; cada paso exige confirmación de Dirección)

1. **DNS (Dinahosting, `bigelephant.es`):** un CNAME `connect` hacia el destino que Railway indique para el dominio
   personalizado de `core-gateway`, más el TXT de verificación que pida. Hoy el nombre no existe.
2. **TLS:** lo emite Railway al verificar el dominio. La pasarela mantiene `auto_https off`.
3. **Railway (`core-gateway`):** dominio personalizado `connect.bigelephant.es`; añadir el host a `PUBLIC_HOSTS` (la ventana la
   abre cualquier persona desde su panel, sin la contraseña básica de la pasarela) y una variable nueva para el host del
   bloque del Caddyfile; `core`: `ES_WA_SIGNUP_ORIGIN=https://connect.bigelephant.es` junto con las `ES_WA_*` de la app.
4. **Pasarela (Caddyfile) — PR aparte y revisión obligatoria del propietario.** Los cambios en `deploy/railway/gateway/` tocan
   la barrera de acceso: no se incluyen aquí. Propuesta, solo como referencia:

   ```caddy
   @connect_entry host {$CONNECT_ENTRY_HOST:connect-entry.invalid}
   handle @connect_entry {
   	header {
   		Strict-Transport-Security "max-age=31536000"
   		X-Content-Type-Options "nosniff"
   		Referrer-Policy "strict-origin-when-cross-origin"
   	}
   	@ventana {
   		method GET
   		path /api/whatsapp/conectar
   	}
   	handle @ventana {
   		header Cache-Control "no-store"
   		reverse_proxy {$UPSTREAM} {
   			header_up -Authorization
   			header_up -Cookie
   			header_up X-Forwarded-For {client_ip}
   		}
   	}
   	respond "Not found" 404
   }
   ```

   Con el valor por defecto `.invalid` el bloque no responde a ningún host real hasta definir la variable (mismo patrón que
   `APP_ENTRY_HOST`). Debe añadirse también al `Dockerfile` de la pasarela, como `APP_ENTRY_HOST`.
5. **Meta (app Big Elephant):** añadir `https://connect.bigelephant.es` a los dominios permitidos del SDK de JavaScript y retirar
   el de pruebas (`be-wa-alta.up.railway.app`) cuando ya no se use. Después, publicar la app.

## 5. Coste

Sin coste de licencia nuevo previsto: DNS dentro del dominio existente, TLS automático de Railway y un dominio personalizado
más en un servicio que ya existe. **No verificado:** el límite de dominios personalizados por servicio y su posible cargo en
el plan de Railway; comprobarlo en el panel antes de añadirlo.

## 6. Orden y dependencias

1. Este PR (Core, sin efecto mientras no exista `ES_WA_SIGNUP_ORIGIN`).
2. PR de la pasarela (Caddyfile), con revisión del propietario. Sin él, el host nuevo no llega al Core.
3. DNS + dominio en Railway + `PUBLIC_HOSTS` + variable del bloque.
4. Variables `ES_WA_*` en `core` y dominio en Meta; publicación de la app.
5. Prueba interna con una empresa y un número de prueba autorizados (no incluida aquí).

## 7. Reversión

- Rápida (sin código): vaciar `ES_WA_SIGNUP_ORIGIN`. Desaparece el router central y el botón vuelve a abrir la ventana en el
  dominio de la empresa (o queda apagado si no hay `ES_WA_SIGNUP_TENANTS`).
- Retirada de la pasarela, **en este orden** (nunca dejar el host en `PUBLIC_HOSTS` sin la restricción de ruta):
  1. Quitar `connect.bigelephant.es` de `PUBLIC_HOSTS`.
  2. Comprobar que `GET https://connect.bigelephant.es/api/whatsapp/conectar` sin credenciales devuelve 401.
  3. Solo entonces vaciar `CONNECT_ENTRY_HOST` o revertir el PR de la pasarela.
  4. Después, quitar el dominio de Meta y, si se desea, borrar el dominio en Railway y el CNAME.
- Revertir este PR (y el de la pasarela). No hay migraciones ni datos que deshacer.

## 8. Comprobado y pendiente

| Comprobado (local, simulado) | Pendiente |
|---|---|
| Solo atiende en el host central, solo GET en la ruta exacta | Enrutado real a través de la pasarela y de Railway |
| `state` falso/caducado/manipulado/de otra app rechazado | TLS y DNS reales del dominio |
| Retorno solo al origen de cada `state`; dos empresas no se mezclan | Comportamiento con el SDK real de Meta y la app publicada |
| `app.bigelephant.es` no cambia | Cobertura del montaje en `installTenantResolution` con registro real |
