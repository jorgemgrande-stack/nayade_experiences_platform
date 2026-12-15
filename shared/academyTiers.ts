/**
 * Cupos de alumnos de Elephant Academy (oferta de Dirección, 13/12/2026).
 *
 * Cada tramo es un producto propio del catálogo que concede, además de `learning`, una MARCA de cupo
 * (`learning-students-<n>`) con el mismo origen que la licencia. El Core aplica el límite leyendo esas marcas.
 * Una licencia de Academy sin marca (incluida en el plan, activada por el equipo, concedida sin cargo o
 * contratada antes de los tramos) NO tiene límite de alumnos: conserva sus condiciones.
 *
 * Cuenta como alumno: cada persona distinta con una matrícula activa que no ha vencido (también las programadas
 * o pendientes de activar), esté en los cursos que esté. No cuentan las demostraciones ni las matrículas
 * vencidas, suspendidas o revocadas.
 */
export const ACADEMY_PRODUCT_KEY = "connect-academy";

export const ACADEMY_TIERS = [
  { key: "connect-academy-50", name: "Academy Inicio", students: 50, monthlyCents: 2900 },
  { key: "connect-academy-150", name: "Academy Crecimiento", students: 150, monthlyCents: 5900 },
  { key: "connect-academy-500", name: "Academy Escala", students: 500, monthlyCents: 11900 },
] as const;

export type AcademyTier = (typeof ACADEMY_TIERS)[number];
export const academyTier = (key: string): AcademyTier | undefined => ACADEMY_TIERS.find((t) => t.key === key);
export const isAcademyTierKey = (key: string) => !!academyTier(key);
/**
 * Lo que un tramo sustituye al ampliar (`catalog.bundleOf`): Academy y los tramos inferiores. El tramo más bajo no
 * sustituye nada (un paquete necesita al menos dos componentes).
 */
export const tierReplaces = (key: string): string[] => {
  const t = academyTier(key);
  const lower = t ? ACADEMY_TIERS.filter((x) => x.students < t.students).map((x) => x.key) : [];
  return lower.length ? [ACADEMY_PRODUCT_KEY, ...lower] : [];
};
/** Para autorizaciones y ofertas: un tramo se rige por el producto Academy. */
export const offerKeyOf = (key: string) => (isAcademyTierKey(key) ? ACADEMY_PRODUCT_KEY : key);

export const STUDENT_MARK_PREFIX = "learning-students-";
export const studentMark = (students: number) => `${STUDENT_MARK_PREFIX}${students}`;

type Grant = { capabilityId: string; status: string; validUntil: number | null; source: string };
const live = (g: Grant, now: number) => g.status !== "cancelled" && g.status !== "contracted" && (g.validUntil === null || g.validUntil > now);

/** Alumnos admitidos con las licencias de la empresa; null = sin límite. */
export function studentLimit(grants: readonly Grant[], now: number): number | null {
  const marks = grants.filter((g) => g.capabilityId.startsWith(STUDENT_MARK_PREFIX) && live(g, now));
  if (!marks.length) return null;
  // La licencia `learning` de OTRO origen (equipo, cortesía, plan) no trae límite: no se le recorta a quien ya lo tenía
  const sources = new Set(marks.map((g) => g.source));
  if (grants.some((g) => g.capabilityId === "learning" && live(g, now) && !sources.has(g.source))) return null;
  const limits = marks.map((g) => Number(g.capabilityId.slice(STUDENT_MARK_PREFIX.length))).filter((n) => Number.isInteger(n) && n > 0);
  return limits.length ? Math.max(...limits) : null;
}
