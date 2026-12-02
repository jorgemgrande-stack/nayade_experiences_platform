/**
 * Mes FICTICIO de costes compartidos (noviembre de 2026) para las pruebas: proveedores y referencias inventadas;
 * ningún dato real de facturas. Solo lo usan las pruebas.
 */
export const MES_FICTICIO = [
  "proveedor,concepto,importe_sin_iva,iva,periodo,moneda,evidencia,categoria",
  "Railway,Plan Pro y uso de servicios,184.30,38.70,2026-11,EUR,RW-2026-11-0001,hosting",
  "Railway,Base de datos MySQL (volumen),41.00,8.61,2026-11,EUR,RW-2026-11-0001,hosting",
  "Proveedor S3 ficticio,Almacenamiento y transferencia,23.75,4.99,2026-11,EUR,S3-F-2026-11,almacenamiento",
  "Registrador ficticio,Dominios y DNS (prorrateo anual),9.90,2.08,2026-11,EUR,DNS-F-2026-11,dominios",
  "Correo transaccional ficticio,Plan mensual,13.80,2.90,2026-11,EUR,MAIL-F-2026-11,correo",
  "SaaS ficticio,Herramienta compartida,12.00,2.52,2026-11,EUR,SAAS-F-2026-11,saas",
].join("\n");
/** 184,30 + 41,00 + 23,75 + 9,90 + 13,80 + 12,00 = 284,75 € sin IVA. */
export const TOTAL_FICTICIO_CENTS = 18430 + 4100 + 2375 + 990 + 1380 + 1200;
