# Principio de equivalencia entre el usuario humano y la IA (P0)

**Norma permanente de desarrollo de Elephant Source, con prioridad P0. Se aplica a todo el producto y de forma especial a Elephant Studio.**

> Todo lo que una inteligencia artificial pueda hacer con nuestra plataforma debe poder hacerlo también un usuario humano desde la interfaz de la aplicación, con los mismos permisos.

La IA puede acelerar el trabajo, automatizar tareas y facilitar la creación de contenidos. No debe disponer de capacidades funcionales exclusivas que nuestros usuarios no tengan.

## Reglas

- Si una funcionalidad necesaria no existe en la interfaz, se implementa.
- Si un componente no ofrece opciones de configuración suficientes, se amplía su inspector.
- Si una operación exige tocar la base de datos, se crea el mecanismo de gestión correspondiente en la aplicación.
- Si para conseguir un resultado hay que editar a mano el JSON de una página, se incorporan los controles necesarios al editor visual.
- No se usan APIs privadas, scripts, inyecciones de código ni soluciones particulares para suplir carencias funcionales de la plataforma.
- No se crean excepciones para la web de ningún cliente concreto, tampoco para la de Big Elephant.
- Las mejoras son genéricas, reutilizables y accesibles a los clientes cuyos planes y permisos las habiliten.

Esta norma **no** impide usar código, scripts o acceso técnico para desarrollar, probar y mantener el software. Impide usarlos como sustituto de una funcionalidad que debería estar disponible para el usuario final.

## Criterio obligatorio de aceptación

Antes de dar por terminada cualquier funcionalidad se comprueba:

1. ¿Puede un usuario humano hacer esta misma operación desde la interfaz?
2. ¿Puede modificar después el resultado sin ayuda de un desarrollador?
3. ¿Puede repetir la operación en otra página o proyecto?
4. ¿Está disponible para otros clientes con los permisos correspondientes?
5. ¿Puede hacerlo sin acceder al código fuente ni a la base de datos?

Si alguna respuesta es negativa, existe una carencia funcional y se resuelve antes de dar el trabajo por terminado.

## Cómo se aplica en el día a día

- **Pruebas:** un cambio de Studio se valida repitiendo la operación con el inspector, no solo con una llamada a la API.
- **Migraciones de contenido:** el contenido se monta con las herramientas que tiene el usuario (inspector, importador de HTML, plantillas). Si hace falta una capacidad que no existe, se construye primero.
- **Registro de carencias:** lo que el editor no permite se anota como carencia y se implementa; no se rodea.
