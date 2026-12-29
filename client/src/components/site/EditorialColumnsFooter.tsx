/**
 * Pie editorial en cuatro columnas: marca y tres columnas del menú «pie» (Studio › Cabecera y pie). La del medio va
 * destacada y la última suma el correo, WhatsApp y las redes. Franja inferior: legales, copyright y crédito.
 * Solo se usa con acabado «Editorial», pie oscuro y exactamente tres columnas en el menú (TenantTheme.tsx).
 */
import type { ReactNode } from "react";
import { Link } from "wouter";
import { Mail, MessageCircle } from "lucide-react";
import { SOCIAL_LABELS, type FooterColumn, type SocialLink } from "@shared/footer";
import { SocialIcon } from "@/components/site/SocialIcon";

const FALLBACK_ACCENT = "#c9a461";
const RING = "rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

export interface EditorialColumnsFooterProps {
  brandName: string;
  logoSrc: string | null;
  homeHref: string;
  tagline: string | null;
  accentColor: string | null | undefined;
  /** Tres columnas del menú de pie */
  columns: FooterColumn[];
  email: string | null;
  whatsappUrl: string | null;
  social: SocialLink[];
  /** Métodos de pago ya pintados */
  payments?: ReactNode;
  text: { whatsapp: string; newTab: string; socialLabel: string; legalLabel: string };
  renderLink: (link: FooterColumn["links"][number], className: string) => ReactNode;
  /** Enlaces legales ya pintados */
  legal: ReactNode;
  poweredBy: ReactNode;
}

export function EditorialColumnsFooter(p: EditorialColumnsFooterProps) {
  const accent = p.accentColor && /^#[0-9a-fA-F]{6}$/.test(p.accentColor) ? p.accentColor : FALLBACK_ACCENT;
  const link = `flex min-h-11 w-full items-center gap-2.5 text-[15px] text-white/80 transition-colors hover:text-white ${RING}`;
  const heading = "mb-3 font-heading text-xs font-semibold uppercase tracking-[0.18em]";

  return (
    // En el móvil el botón flotante de WhatsApp se aparta mientras pisa el pie (que ya lleva su propio enlace)
    <footer className="bg-gradient-to-b from-[#1a2e48] via-[#132235] to-[#0c1726] text-white" data-footer="editorial" data-hf="footer" data-whatsapp-avoid="">
      <div aria-hidden="true" className="h-px" style={{ background: `linear-gradient(90deg, transparent, ${accent}, transparent)` }} />
      <div data-hf="cols" className="container grid gap-10 py-12 md:grid-cols-2 md:py-16 lg:grid-cols-[1.45fr_1fr_1.1fr_1.15fr] lg:gap-8">
        <div>
          <Link href={p.homeHref} aria-label={p.brandName} className={`inline-block ${RING}`}>
            {p.logoSrc ? <img src={p.logoSrc} alt={p.brandName} className="h-20 w-auto object-contain lg:h-24" /> : <span className="font-heading text-2xl font-bold">{p.brandName}</span>}
          </Link>
          {p.tagline && <p className="mt-5 max-w-[17rem] font-heading text-xl leading-snug text-white/90">{p.tagline}</p>}
        </div>
        {p.columns.map((col, i) => {
          const highlighted = i === 1;
          const last = i === p.columns.length - 1;
          return (
            <div
              key={col.id}
              data-columna={highlighted ? "destacada" : undefined}
              className={highlighted ? "self-start rounded-2xl border px-4 py-5 md:-mx-4 lg:-mt-5" : undefined}
              style={highlighted ? { borderColor: `${accent}8c`, background: `linear-gradient(180deg, ${accent}33, ${accent}0f)` } : undefined}
            >
              <nav aria-labelledby={`footer-col-${col.id}`}>
                <h2 id={`footer-col-${col.id}`} className={heading} style={{ color: accent }}>{col.title}</h2>
                <ul>
                  {col.links.map((l) => <li key={l.id}>{p.renderLink(l, link)}</li>)}
                  {last && p.email && (
                    <li>
                      <a href={`mailto:${p.email}`} className={`${link} break-all`}>
                        <Mail aria-hidden="true" className="h-4 w-4 shrink-0" style={{ color: accent }} />
                        {p.email}
                      </a>
                    </li>
                  )}
                  {last && p.whatsappUrl && (
                    <li>
                      <a href={p.whatsappUrl} target="_blank" rel="noopener noreferrer" className={link}>
                        <MessageCircle aria-hidden="true" className="h-4 w-4 shrink-0" style={{ color: accent }} />
                        {p.text.whatsapp}<span className="sr-only"> ({p.text.newTab})</span>
                      </a>
                    </li>
                  )}
                </ul>
              </nav>
              {last && p.payments}
              {last && p.social.length > 0 && (
                <ul aria-label={p.text.socialLabel} className="mt-4 flex flex-wrap gap-3" data-testid="pie-redes">
                  {p.social.map((s) => (
                    <li key={s.network}>
                      <a
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`${SOCIAL_LABELS[s.network]} (${p.text.newTab})`}
                        title={SOCIAL_LABELS[s.network]}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/30 bg-white/5 text-white transition-colors hover:bg-white hover:text-[#132235] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      >
                        <SocialIcon network={s.network} />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      <div className="border-t border-white/10">
        <div className="container flex flex-col gap-2 py-4 md:flex-row md:flex-wrap md:items-center md:justify-between md:pr-24">
          <nav aria-label={p.text.legalLabel} className="flex flex-wrap items-center gap-x-6">{p.legal}</nav>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-white/55">
            <span>© {new Date().getFullYear()} {p.brandName}</span>
            {p.poweredBy}
          </div>
        </div>
      </div>
    </footer>
  );
}
