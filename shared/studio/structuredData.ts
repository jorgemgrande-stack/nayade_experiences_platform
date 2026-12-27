/**
 * Datos estructurados (JSON-LD, schema.org) de una página pública, según SU contenido real (lógica pura).
 *
 *  - Inicio: Organization + WebSite.
 *  - Toda página: WebPage (con su imagen y su idioma).
 *  - Migas: BreadcrumbList (los mismos nombres y enlaces que ve la persona).
 *  - FAQPage: solo con un bloque de preguntas frecuentes (o un acordeón cuyos títulos son todos preguntas).
 *  - Product + Offer: solo en la ficha de un producto de precio fijo, con el precio de la ficha (nunca escrito a mano aquí).
 *
 * Nada se inventa: lo que no hay no se emite. Los textos salen ya sin HTML y recortados.
 */
import type { PageBlock } from "../pageBlocks";
import { jsonLdEnabled, type Crumb, type PageSeoEntry } from "./pageSeo";

type Json = Record<string, unknown>;

const FAQ_LIMITS = { questions: 30, question: 300, answer: 1500 } as const;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Texto plano de un fragmento HTML (etiquetas fuera, entidades básicas, espacios normales). */
export function plainText(html: unknown): string {
  if (typeof html !== "string") return "";
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export interface FaqPair {
  question: string;
  answer: string;
}

/** Recorre los bloques (también los de dentro de secciones) y reúne las preguntas con respuesta. */
export function collectFaqPairs(blocks: readonly PageBlock[] | null | undefined): FaqPair[] {
  const pairs: FaqPair[] = [];
  const visit = (list: readonly unknown[]) => {
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const b = raw as { type?: string; data?: Record<string, unknown> };
      const d = b.data ?? {};
      if (b.type === "faq" && Array.isArray(d.items)) {
        for (const it of d.items as Array<Record<string, unknown>>) {
          const question = clip(plainText(it?.question), FAQ_LIMITS.question);
          const answer = clip(plainText(it?.answer), FAQ_LIMITS.answer);
          if (question && answer) pairs.push({ question, answer });
        }
      } else if (b.type === "accordion" && Array.isArray(d.items)) {
        // Un acordeón cualquiera (apartados, no preguntas) NO es FAQPage: solo si todos sus títulos son preguntas
        const items = (d.items as Array<Record<string, unknown>>).map((it) => ({ q: plainText(it?.title), a: plainText(it?.text) }));
        if (items.length && items.every((i) => i.q && i.a && /[?？]\s*$/.test(i.q))) {
          for (const i of items) pairs.push({ question: clip(i.q, FAQ_LIMITS.question), answer: clip(i.a, FAQ_LIMITS.answer) });
        }
      }
      if (b.type === "section" && Array.isArray(d.columns)) {
        for (const col of d.columns as Array<{ blocks?: unknown[] }>) if (Array.isArray(col?.blocks)) visit(col.blocks);
      }
    }
  };
  visit(blocks ?? []);
  return pairs.slice(0, FAQ_LIMITS.questions);
}

export interface ProductLd {
  name: string;
  description?: string;
  image?: string;
  /** Precio ya resuelto por el servidor desde la ficha (número con punto decimal) y su moneda ISO. */
  price: number;
  currency: string;
  url: string;
  available?: boolean;
}

export interface StructuredDataInput {
  /** `https://host` sin barra final */
  origin: string;
  url: string;
  locale?: string | null;
  isHome: boolean;
  siteName: string;
  logoUrl?: string;
  /** Redes sociales de la empresa (https), si las hay */
  sameAs?: string[];
  pageTitle: string;
  description?: string;
  /** Imagen principal de la página (la misma que og:image) */
  imageUrl?: string;
  crumbs?: Crumb[] | null;
  blocks?: readonly PageBlock[] | null;
  product?: ProductLd | null;
  seo?: PageSeoEntry;
}

const abs = (origin: string, u: string | undefined): string | undefined => {
  if (!u) return undefined;
  if (/^https?:\/\//i.test(u)) return u;
  return u.startsWith("/") ? `${origin}${u}` : undefined;
};

const langOf = (locale: string | null | undefined) => (locale ?? "").toLowerCase().split("-")[0] || undefined;

/** Los objetos JSON-LD de la página, en el orden en que se emiten (vacío = nada que emitir). */
export function buildStructuredData(i: StructuredDataInput): Json[] {
  const out: Json[] = [];
  const seo = i.seo;
  const siteId = `${i.origin}/#website`;
  const orgId = `${i.origin}/#organization`;
  const pageId = `${i.url}#webpage`;
  const inLanguage = langOf(i.locale);
  const image = abs(i.origin, i.imageUrl);

  if (i.isHome && i.siteName.trim()) {
    const logo = abs(i.origin, i.logoUrl);
    out.push({
      "@type": "Organization",
      "@id": orgId,
      name: i.siteName,
      url: i.origin,
      ...(logo ? { logo } : {}),
      ...(i.sameAs?.length ? { sameAs: i.sameAs.filter((s) => /^https:\/\//i.test(s)) } : {}),
    });
    out.push({ "@type": "WebSite", "@id": siteId, name: i.siteName, url: i.origin, ...(inLanguage ? { inLanguage } : {}), publisher: { "@id": orgId } });
  }

  const crumbs = i.crumbs && i.crumbs.length >= 2 ? i.crumbs : null;
  if (jsonLdEnabled(seo, "webPage")) {
    out.push({
      "@type": "WebPage",
      "@id": pageId,
      url: i.url,
      name: i.pageTitle,
      ...(i.description ? { description: i.description } : {}),
      ...(inLanguage ? { inLanguage } : {}),
      isPartOf: { "@id": siteId },
      ...(image ? { primaryImageOfPage: { "@type": "ImageObject", url: image } } : {}),
      ...(crumbs ? { breadcrumb: { "@id": `${i.url}#breadcrumb` } } : {}),
    });
  }

  if (crumbs) {
    out.push({
      "@type": "BreadcrumbList",
      "@id": `${i.url}#breadcrumb`,
      itemListElement: crumbs.map((c, n) => ({ "@type": "ListItem", position: n + 1, name: c.name, item: `${i.origin}${c.path === "/" ? "" : c.path}` || i.origin })),
    });
  }

  if (jsonLdEnabled(seo, "faq")) {
    const pairs = collectFaqPairs(i.blocks);
    if (pairs.length) {
      out.push({
        "@type": "FAQPage",
        "@id": `${i.url}#faq`,
        mainEntity: pairs.map((p) => ({ "@type": "Question", name: p.question, acceptedAnswer: { "@type": "Answer", text: p.answer } })),
      });
    }
  }

  if (i.product && jsonLdEnabled(seo, "product") && i.product.price > 0 && /^[A-Z]{3}$/.test(i.product.currency)) {
    const p = i.product;
    const pImage = abs(i.origin, p.image);
    out.push({
      "@type": "Product",
      "@id": `${p.url}#product`,
      name: p.name,
      ...(p.description ? { description: clip(p.description, 500) } : {}),
      ...(pImage ? { image: pImage } : {}),
      url: p.url,
      offers: {
        "@type": "Offer",
        url: p.url,
        price: p.price.toFixed(2),
        priceCurrency: p.currency,
        availability: p.available === false ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
      },
    });
  }
  return out;
}

/** Un único bloque `<script type="application/ld+json">` con todo en `@graph`, o null si no hay nada. */
export function structuredDataScript(items: Json[]): string | null {
  if (!items.length) return null;
  const json = JSON.stringify({ "@context": "https://schema.org", "@graph": items })
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `<script type="application/ld+json">${json}</script>`;
}
