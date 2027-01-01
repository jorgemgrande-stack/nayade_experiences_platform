/**
 * Enlace de la web pública que sabe dónde está: en la vista previa del panel no navega; los externos abren pestaña
 * nueva; las anclas de la misma página desplazan hasta la sección (y rellenan los formularios con «#id?clave=valor»);
 * el resto va por el enrutador. Lo usan los bloques de Elephant Studio y las tarjetas de la agenda.
 */
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Link } from "wouter";
import { scrollToHash } from "@/lib/scrollToHash";
import { hashQuery } from "@shared/studio/formPrefill";
import { keepsCampaign, resolveCampaignHref } from "@shared/studio/campaignLink";
import { campaignSearch } from "@/lib/campaign";

const isExternal = (u: string) => /^(https?:|mailto:|tel:)/i.test(u);

// `rest`: atributos que añade quien envuelve el enlace (p. ej. el botón marca `data-slot`, que usan los efectos)
/** `openIn` (BE-14, enlace de componente): "new" = pestaña nueva con noopener noreferrer; "same" = la misma pestaña aunque sea externo. Ausente = el comportamiento de siempre. */
export function SmartLink({ href: rawHref, preview, className, children, openIn, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "children"> & { href: string; preview?: boolean; className?: string; children: ReactNode; openIn?: "same" | "new" }) {
  // CAP-24: con «conservar la campaña», el destino recibe los utm_* de la visita (la marca nunca llega a verse)
  const href = keepsCampaign(rawHref) ? resolveCampaignHref(rawHref, campaignSearch()) : rawHref;
  if (preview) {
    return (
      <a
        {...rest}
        href={href}
        className={className}
        onClick={(e) => {
          e.preventDefault();
          // En la Vista previa se puede probar el salto dentro de la página (en el lienzo, el clic sigue siendo editar).
          // Ventanas emergentes, envíos y enlaces hacia fuera siguen bloqueados.
          if (href.startsWith("#") && !href.startsWith("#modal-") && !e.currentTarget.closest("[data-studio-block]")) {
            const q = hashQuery(href);
            if (q) window.dispatchEvent(new CustomEvent("studio:prefill", { detail: q }));
            scrollToHash(href);
          }
        }}
      >
        {children}
      </a>
    );
  }
  if (openIn && !href.startsWith("#") && (openIn === "new" || isExternal(href))) {
    // Pestaña nueva (o externo en la misma): enlace normal del navegador; el correo y el teléfono no abren pestaña
    const blank = openIn === "new" && !/^(mailto|tel):/i.test(href);
    return (
      <a {...rest} href={href} className={className} target={blank ? "_blank" : undefined} rel={blank ? "noopener noreferrer" : undefined}>
        {children}
      </a>
    );
  }
  if (isExternal(href)) {
    const web = /^https?:/i.test(href);
    return (
      <a {...rest} href={href} className={className} target={web ? "_blank" : undefined} rel={web ? "noopener noreferrer" : undefined}>
        {children}
      </a>
    );
  }
  // Ancla de la misma página (#contacto): enlace normal que desplaza hasta la sección (el enrutador no lo haría)
  if (href.startsWith("#")) {
    return (
      <a
        {...rest}
        href={href}
        className={className}
        onClick={(e) => {
          e.preventDefault();
          if (window.location.hash !== href) {
            history.pushState(null, "", href);
            // pushState no dispara «hashchange»: se emite para que pestañas, acordeones y modales sigan la URL sin recargar
            window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: "", newURL: window.location.href }));
          }
          // «#solicitud?experiencia=X»: los formularios de la página reciben la elección antes de llegar a ellos
          const q = hashQuery(href);
          if (q) window.dispatchEvent(new CustomEvent("studio:prefill", { detail: q }));
          scrollToHash(href);
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <Link {...(rest as object)} href={href} className={className}>
      {children}
    </Link>
  );
}
