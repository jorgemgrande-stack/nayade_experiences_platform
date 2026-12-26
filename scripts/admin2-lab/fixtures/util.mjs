/** Utilidades deterministas de los fixtures (fecha fija 26/12/2026, generador pseudoaleatorio con semilla). */
export const DAY = 86_400_000;
export const NOW = Date.parse("2026-12-26T10:30:00+01:00");
// Inicio del día 26/12/2026 en Madrid (UTC+1 en diciembre)
export const HOY_INICIO = Date.parse("2026-12-26T00:00:00+01:00");

export function rng(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
export const dia = (ms) => new Date(ms + 3600_000).toISOString().slice(0, 10);
export const ago = (ms) => NOW - ms;
