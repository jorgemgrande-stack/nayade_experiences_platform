# Consentimiento de cookies en las webs públicas

## Qué obedece cada categoría

| Categoría | Qué controla |
|---|---|
| Analíticas | Google Analytics 4 (`analytics_storage`) |
| Marketing | Píxel de Meta, API de conversiones de Meta, permisos publicitarios de Google (`ad_storage`, `ad_user_data`, `ad_personalization`), mapas y vídeos incrustados |
| Necesarias | Sesión, carrito y seguridad. No se pueden desactivar |

Los mapas y vídeos incrustados también se cargan al pulsar en cada uno, sin conceder la categoría.

## Google Consent Mode

Se usa el modo **básico**: `gtag.js` no se descarga hasta que hay permiso de analítica. Antes de elegir, o si se rechaza, no sale ninguna petición a Google (tampoco los avisos sin cookies del modo avanzado).

- Valores por defecto: los cuatro permisos en `denied`.
- Al permitir analítica: `consent update` con `analytics_storage: granted`; los `ad_*` siguen a Marketing.
- Con solo Marketing: GA4 no se carga.
- Al retirar analítica: `consent update` a `denied`, `ga-disable-<id>`, no se envían más eventos y se borran `_ga*`, `_gid` y `_gat*`.

Consecuencia: quien no acepte analítica no aparece en GA4, ni de forma agregada o modelada.

## Meta

- Sin permiso de Marketing no se carga `fbevents.js` ni se envía nada a `/api/meta-capi`.
- Al retirarlo: `fbq('consent','revoke')` y se borran `_fbp`, `_fbc` y `_gcl_*`.
- La compra confirmada por la pasarela solo se envía si al reservar había `fbp` o `fbc`, que únicamente se guardan con permiso. Si el permiso se retira después de reservar, esa compra ya lleva la identificación guardada.

## Cambiar la elección

«Configurar cookies» está en el pie y en la política de cookies. En textos del CMS, un enlace a `#configurar-cookies` abre el mismo panel. El cambio se aplica sin recargar.

## Límites

- Las cookies que un proveedor guarda en su propio dominio (p. ej. `__cf_bm` de Vimeo) no puede borrarlas la web; al retirar el permiso se descarga el contenido incrustado.
- El código de un proveedor ya cargado sigue en la página hasta que se recarga; queda frenado por su propio mecanismo de consentimiento.
- La verificación anti-robots (Turnstile) de un formulario, si la empresa la activa, se considera de seguridad.
