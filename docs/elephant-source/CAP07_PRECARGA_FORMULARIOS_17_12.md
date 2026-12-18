# CAP-07 — Precarga de formularios por parámetro de URL (17/12)

Lectura pasiva (solo GET) de las 60 páginas de la web actual y de su script público de formulario. No se ha enviado ni rellenado ningún formulario. El listado completo, enlace a enlace, está fuera de git en `entrega_fidelidad/migracion-web-corporativa/ENLACES-PRECARGA-FORMULARIOS.csv`.

## 1. Mapa de enlaces: parámetro, destino y página

184 enlaces desde 41 páginas hacia 4 formularios (el inventario del 16/12 contaba 74 + 58 + 22 + 11 + 7 + 4 + 4 + 3 + 1; coincide).

| Destino | Parámetros | Enlaces | Páginas origen | Ejemplo | Qué hace el formulario con ellos |
|---|---|---|---|---|---|
| `/contacto` | `tipo=extension`, `ext`, `motivo` | 74 | 25 (sobre todo `/elephant-connect` ×21, `/paquetes`, las fichas Connect) | `?tipo=extension&ext=connect-ai&motivo=proposal` | Contexto «extensión» validado contra el catálogo; el mensaje arranca con el texto del motivo y el nombre del producto |
| `/contacto` | `tipo=modulo`, `modulo`, `motivo` | 22 | 6 (fichas Net) | `?tipo=modulo&modulo=hotel-net-complete&motivo=assisted_contract` | Igual con «módulo»; si el módulo es de plan personal se oculta «empresa» y deja de ser obligatoria |
| `/contacto` | `tipo=modulo`, `modulo`, `aviso=1` | 4 | 2 (`/precios`, `/elephant-net/life`) | `?tipo=modulo&modulo=life-net&aviso=1` | Mensaje «Quiero que me aviséis cuando esté disponible: …» |
| `/contacto` | `asunto` | 4 | 4 | `?asunto=Entorno dedicado` | Mensaje «Me interesa: …» (texto libre) |
| `/configurador` | `plan`, `items` | 58 | 30 | `?plan=essential&items=connect-pack-communications` | Selecciona plan y suplementos (28 claves distintas) |
| `/configurador` | `plan` | 3 | 3 (fichas de plan Core) | `?plan=essential` | Selecciona plan |
| `/prueba-gratuita` | `plan` | 11 | 5 | `?plan=essential` | Plan de la prueba |
| `/contratacion` | `plan`, `motivo` | 7 | 5 | `?plan=enterprise&motivo=proposal` | Plan fijado (campo oculto) y mensaje del motivo |
| `/contratacion` | `solicitud=presupuesto` | 1 | 1 (`/configurador`) | `?solicitud=presupuesto` | Mensaje de solicitud de presupuesto |

Valores cerrados observados: `motivo` = `proposal`, `assisted_contract` en los enlaces; el script admite 7 (`proposal`, `specialist`, `configure`, `implementation`, `advised`, `checkout`, `assisted_contract`). `plan` = `essential`, `business`, `enterprise`. `ext` (24 claves) y `modulo` (7) salen del catálogo. El script también lee `sector` (coincidencia por prefijo sin tildes), `periodo`, `usuarios`, `sedes` y `almacenamiento` aunque ningún enlace del sitio los use hoy.

## 2. Lista de campos permitidos (diseño)

Implementada como lectura pura en `shared/formPrefill.ts`; no envía nada, no toca componentes de Studio ni de otro tenant.

| Parámetro | Se acepta si | Efecto |
|---|---|---|
| `sector`, `plan`, `periodo` | el formulario tiene ese campo de selección y el valor coincide con una opción (sin mayúsculas ni tildes; `sector` también por prefijo) | rellena la selección |
| `tipo` | `extension`, `modulo` o `configuracion` | contexto del enlace |
| `ext`, `modulo` | la clave existe en el catálogo que aporta el formulario | contexto y nombre en el mensaje |
| `items` | claves del catálogo separadas por comas, sin duplicados, máximo 20 | suplementos del contexto |
| `usuarios`, `sedes`, `almacenamiento` | entero entre 1 y 10.000 / 500 / 100.000 | contexto |
| `motivo` | está en la lista cerrada del formulario (propiedad propia, no heredada) | abre el mensaje |
| `asunto` | texto, sin etiquetas ni saltos, 120 caracteres como máximo | mensaje «Me interesa: …» |
| `aviso`, `solicitud` | `1` / `presupuesto` | frases fijas |

**Nunca se precarga:** nombre, correo, teléfono, empresa, casillas de consentimiento, el campo trampa ni nada desconocido; se descartan y se devuelven en `ignored` para poder auditarlo. Los `utm_*` no son precarga (los recoge la atribución, con consentimiento). El mensaje solo se compone si está vacío, y todo se pinta como texto.

## 3. Pruebas (datos ficticios, sin formularios)

`server/formPrefill.test.ts`, 15 pruebas, todas verdes: los 6 patrones reales de enlace; descarte de datos personales, consentimientos, trampa y claves desconocidas; valores fuera de lista; `motivo` heredado del prototipo; `asunto` con etiquetas, saltos y texto largo; sector sin tildes y por prefijo; cantidades negativas, decimales y en notación científica; tope y duplicados de `items`; mensaje ya escrito; sin parámetros. Comprobación de tipos del módulo y de los de precios sin errores.

## 4. Lo que falta para cerrar CAP-07

- El bloque de formulario de Studio no lee la URL: hace falta el ajuste en el bloque (de Studio) que llame a esta lectura con las opciones reales del formulario y el catálogo.
- El catálogo de claves (`ext`, `modulo`, `items`) debe venir de la fuente de catálogo (D2), no de una lista copiada.
- Cada formulario debe declarar sus motivos y qué campo es el mensaje.
- Decisión de producto: `asunto` es texto libre que cualquiera puede componer en un enlace externo; esta lectura lo limita a 120 caracteres de texto plano y no se envía sin que la persona lo vea y pulse enviar.
- Destino del envío y verificación de alta (CAP-08): sin cambios, siguen pendientes.

## 5. Cómo consumirlo desde Studio (bloque de formulario)

`shared/formPrefill.ts` es una función pura sin dependencias del servidor: se puede llamar desde el cliente del bloque.

```ts
import { readPrefill } from "@shared/formPrefill";

const prefill = readPrefill(window.location.search, {
  selects: { sector: sectorOptions, plan: planOptions, periodo: ["month", "year"] }, // las opciones reales de ESTE formulario
  catalog: catalogKeys,           // Set con las claves válidas de ext / modulo / items (de la fuente de catálogo, no copiadas)
  names: catalogNames,            // clave → nombre visible, para el mensaje
  reasons: formReasons,           // motivo → texto, declarado por el propio formulario
  messageEmpty: message.trim() === "",
});
```

1. **Cuándo llamarla:** una vez, al montar el bloque (no en cada render), con `location.search`. En la página servida por el servidor no hace falta: es solo del navegador.
2. **Qué hacer con el resultado:**
   - `values.sector`, `values.plan`, `values.periodo`: ponerlos como valor inicial de esos campos de selección si existen. Nunca en un campo de texto.
   - `message`: ponerlo como valor inicial del campo de mensaje solo si está vacío (`messageEmpty` ya lo comprueba). Se pinta como texto, nunca como HTML.
   - `context`: guardarlo con el envío como referencia de origen (`tipo`, `ext`, `modulo`, `items`, `users`, `sites`, `storageGb`, `quote`) para que ventas sepa de qué enlace viene.
   - `ignored`: no se muestra a la persona; sirve para registrar o probar qué se descartó.
3. **Qué no debe hacer el bloque:** rellenar nombre, correo, teléfono, empresa ni marcar casillas con nada de la URL; enviar el formulario por sí solo; guardar los valores precargados como si los hubiera escrito la persona.
4. **Quién aporta las listas:** cada formulario declara sus opciones, sus motivos y cuál es su campo de mensaje en el inspector; el catálogo de claves vendrá de la fuente de catálogo cuando exista. Sin lista, el parámetro se ignora (cierre por defecto).
5. **Pruebas que debe pasar el bloque** (datos ficticios, sin enviar): reproducir los seis enlaces de la sección 1 y comprobar que los campos de datos personales quedan vacíos, que los valores fuera de lista se ignoran y que un mensaje ya escrito no se pisa. `server/formPrefill.test.ts` es la referencia.
