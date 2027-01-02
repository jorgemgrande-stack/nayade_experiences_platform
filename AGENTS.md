# AGENTS.md — instrucciones para agentes de programación

Lee primero [CLAUDE.md](CLAUDE.md): contiene las reglas operativas y el protocolo de despliegue de este repositorio.

## P0 · Equivalencia entre el usuario humano y la IA

Todo lo que una IA pueda hacer con la plataforma debe poder hacerlo también un usuario humano desde la interfaz, con los mismos permisos. Si falta una función, impleméntala; si un inspector se queda corto, amplíalo. No uses APIs privadas, scripts, inyecciones de código ni soluciones particulares para suplir carencias, y no crees excepciones para la web de un cliente concreto.

Criterio de aceptación y detalle: [docs/elephant-source/PRINCIPIO_EQUIVALENCIA_HUMANO_IA.md](docs/elephant-source/PRINCIPIO_EQUIVALENCIA_HUMANO_IA.md).

## Delimitación de alcance · Náyade Experiences queda fuera

Náyade Experiences no forma parte del proyecto Big Elephant. No compruebes su dominio, no la uses como entorno de pruebas ni como referencia funcional, y no modifiques su configuración, datos o infraestructura ni le apliques migraciones o despliegues. Mantén la compatibilidad del código compartido con pruebas automatizadas y entornos aislados, y verifica Big Elephant solo en sus propios entornos y empresas de prueba autorizadas. Detalle: [docs/elephant-source/DELIMITACION_ALCANCE_NAYADE.md](docs/elephant-source/DELIMITACION_ALCANCE_NAYADE.md).
