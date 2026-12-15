/**
 * Dominio con el que un empleado entra a su empresa interna.
 *
 * Debe ser un dominio REGISTRADO y VERIFICADO (estado activo) de la propia empresa y servible por la pasarela. Los dominios
 * generados por el proveedor de alojamiento (`*.railway.app`) no pasan por la pasarela (devuelven 401), así que nunca se usan
 * si la empresa tiene otro. Orden: el principal si es válido; después un dominio propio activo; después un subdominio de
 * plataforma activo. Sin ninguno válido, devuelve null (la entrada falla con un mensaje claro y no con una URL rota).
 */
export interface EntryDomainCandidate {
  domain: string;
  kind: string;
  status: string;
  isPrimary: boolean;
}

const HOSTING_DEFAULT = /(^|\.)railway\.app$/i;

export function isHostingDefaultDomain(domain: string): boolean {
  return HOSTING_DEFAULT.test(domain.trim());
}

export function pickEntryDomain(domains: readonly EntryDomainCandidate[]): string | null {
  const ok = domains.filter((d) => d.status === "active" && d.domain && !isHostingDefaultDomain(d.domain));
  const rank = (d: EntryDomainCandidate) => (d.isPrimary ? 0 : d.kind === "custom" ? 1 : 2);
  return [...ok].sort((a, b) => rank(a) - rank(b) || a.domain.localeCompare(b.domain))[0]?.domain ?? null;
}
