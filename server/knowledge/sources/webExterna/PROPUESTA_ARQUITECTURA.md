# Web externa: lo que queda fuera de la primera versión (propuesta delimitada)

Estado: la fuente `web_externa` V1 funciona de forma síncrona, bajo petición del administrador, sin migración nueva y con la
bandera `ES_KNOWLEDGE_WEB_IMPORT` apagada por defecto. Esto NO está implementado y no se simula en la interfaz.

## 1. Tabla propia de configuración y estado (migración 0114, pendiente de número)

V1 guarda la configuración (dominio, subdominios, límites, quién autorizó y cuándo), las 24 h de ejecuciones y la traza por
URL (`hash`, `fetchedAt`) como JSON en `knowledge_sources.last_summary` (fila `web_externa`, migración 0111). Es suficiente para
50 páginas, pero:

- es lectura-modificación-escritura de un único JSON (la última escritura gana si dos administradores actúan a la vez);
- la traza por URL no es consultable por SQL ni ordenable.

Propuesta aditiva: `knowledge_web_pages (source_ref VARCHAR(255) PK, entry_id, content_hash, fetched_at, last_status,
http_status, etag, last_modified)` y `knowledge_web_runs (id, started_at, finished_at, mode, requested_by, stopped_by,
counts JSON)`. Aporta `ETag`/`If-Modified-Since` (menos tráfico), historial de ejecuciones y auditoría. Con `.down.sql`
(`DROP TABLE`). No aplicar hasta que Dirección libere el número de migración.

## 2. Cola de rastreo y ejecución programada

V1 lee como máximo 50 páginas y 120 peticiones por ejecución dentro de la propia petición tRPC, con una pausa de 300 ms entre
peticiones (hasta ~40 s). Para webs mayores o relectura periódica automática haría falta un trabajador en segundo plano:

- tabla de trabajos con reanudación, reintentos con espera creciente y cancelación;
- límite de concurrencia por empresa y global; programación (p. ej. semanal) SIEMPRE opt-in y visible en la interfaz;
- misma regla: lo que cambie queda pendiente de revisión; un fallo de lectura nunca retira contenido.

## 3. Páginas que necesitan JavaScript

V1 solo lee HTML servido tal cual. Las webs que pintan el contenido en el navegador (SPA) devolverán poco texto y se excluirán
como «muy poco texto». Renderizar exige un navegador sin cabeza aislado (sin acceso a la red interna, con la misma guarda
SSRF a nivel de red/proxy de salida, no solo en código) y tiene coste de infraestructura: no se propone hasta decidirlo.

## 4. Salida de red endurecida

La guarda SSRF actúa en la aplicación (validación de URL, DNS público, conexión fijada a la IP validada, redirecciones
manuales). Defensa en profundidad recomendada para producción: un proxy de salida o regla de firewall del contenedor que
bloquee 10/8, 172.16/12, 192.168/16, 169.254/16 y loopback para este proceso, de modo que un fallo de código no abra la red
interna.

## 5. Otros huecos conocidos

- Solo `text/html`; no se leen PDF ni sitemaps comprimidos (`.gz`). Los PDF de una web pueden subirse como documentos.
- Un sitemap-índice se sigue solo a un nivel (máximo 3 ficheros).
- No hay detección de idioma más allá del atributo `lang` de la página; no se enlazan traducciones entre sí.
- Los datos personales se minimizan con el redactor de Learning (correos, teléfonos, IBAN, direcciones, nombres con pista);
  un nombre sin pista previa puede pasar: por eso todo queda pendiente de revisión humana.
- Si el titular cambia de dominio, las entradas del dominio anterior no se retiran solas: se retiran con «Retirar» o releyendo.
