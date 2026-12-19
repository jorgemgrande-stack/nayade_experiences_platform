# Delimitación del alcance: Náyade Experiences queda fuera

Decisión de Dirección (16/12/2026). Náyade Experiences no forma parte actualmente del proyecto Big Elephant.

## Qué queda excluido

En todas las actuaciones de desarrollo, pruebas y publicación de Elephant Source:

- No se realizan comprobaciones sobre su dominio.
- No se usa como entorno de pruebas.
- No se modifica su configuración, sus datos ni sus funcionalidades.
- No se ejecutan migraciones ni despliegues sobre su infraestructura.
- No se usa como referencia para validaciones funcionales.

## Cómo se mantiene la compatibilidad del código compartido

- Con pruebas automatizadas y entornos aislados (bases de datos de prueba, contenedores propios, entornos de CI).
- Las verificaciones funcionales de Big Elephant se hacen solo en sus propios entornos y en empresas de prueba autorizadas.

## Consecuencias prácticas

- Una falta de respuesta de sus dominios no se investiga ni se trata como incidencia.
- Las referencias históricas a Náyade en el código (marca y dominio por defecto, instalación `TENANT_MODE=single`) se conservan solo por compatibilidad técnica; no autorizan ninguna actuación sobre esa empresa.
- Si una tarea parece requerir tocar Náyade, se detiene y se consulta a Dirección.
