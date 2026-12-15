# Efectos e interacciones de Elephant Studio

Disponible para todas las empresas. Se configura en **Studio › seleccionar un bloque › Comportamiento › Efectos e interacciones**. La animación de siempre («Ninguna», «Fundido», «Subir», «Acercar») no cambia.

## Catálogo

| Lo pone en marcha | Efectos |
|---|---|
| Al abrir la página · al entrar en pantalla · al salir | Fundido, Deslizar (4 lados), Fundido con desplazamiento, Zoom, Giro suave, Revelado por recorte (4 direcciones) |
| Al pasar el ratón · al recibir el foco | Elevación, Escala, Inclinación, Cambio de color, Sombra, Subrayado, Zoom de la imagen, Capa de texto que sube, Girar la tarjeta |
| Mientras se desplaza la página | Paralaje, Movimiento horizontal y vertical, Giro, Escala, Fundido, Revelado (con tramo de inicio y fin) |
| Al mover el puntero | Seguir el puntero, Seguir en sentido contrario, Inclinación 3D |
| Al pulsar o hacer clic | Respuesta al pulsar, Mostrar u ocultar un panel, Destello, Girar la tarjeta, cualquiera de las entradas |
| En bucle | Flotación, Pulso, Giro continuo, Oscilación, Desfile continuo de logotipos |

## Cómo se usan

- **Objetivo:** el bloque entero, una parte (título, texto, imagen, botón, cada elemento, icono, capa de texto, columna, foto de fondo), otro bloque de la página o un conjunto entero. Si ese bloque se elimina, el editor lo avisa y la web ignora el efecto.
- **Secuencia:** los efectos de un bloque con el mismo disparador se ordenan con las flechas; cada uno va «a la vez que el anterior» o «cuando termine». El escalonado reparte listas y rejillas.
- **Dispositivos:** «Todos», «Tableta» y «Móvil», con herencia y opción de desactivar.
- **Prueba:** «Reproducir efecto», «Reproducir desde el inicio», «Siguiente paso» y «Probar los efectos en el lienzo».
- **Copias:** al duplicar una página, un conjunto o un diseño guardado, los efectos entre los bloques copiados apuntan a las copias.

## Accesibilidad y rendimiento

- Con «reducir movimiento» la página queda quieta y completa; mostrar paneles y girar tarjetas sigue funcionando.
- Lo que aparece con el ratón aparece también con el teclado y al tocar.
- Los bucles de más de cinco segundos tienen botón de pausa.
- Los efectos de puntero solo actúan con ratón o trackpad.
- Si el motor no llega a cargarse, el contenido y los botones quedan visibles.
- Las páginas sin efectos no lo descargan.

## Límites

- «Girar la tarjeta» necesita un bloque de tarjetas con diseño «Anverso y reverso».
- «Capa de texto que sube» está pensada para bloques de tarjetas.
- El desfile necesita una lista de elementos en fila (logotipos).
- El puntero de quien visita nunca se mueve: solo se mueven elementos de la página.

Código: `shared/studio/effects.ts` (esquema), `client/src/lib/effects/` (ejecución), `client/src/components/admin/studio/EffectsPanel.tsx` (editor).
