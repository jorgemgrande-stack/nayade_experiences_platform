/**
 * Piezas de presentación del hilo de Soporte (cliente): enlaces seguros en los mensajes, tamaño de archivo,
 * agrupación por día y avatar por autor. Solo presentación: no toca permisos, análisis antivirus ni datos.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const URL_RE = /https?:\/\/[^\s<>"']+/gi;
const TRAILING = /[.,;:!?)\]}»”’]+$/;

/** Convierte las direcciones http(s) de un texto en enlaces que abren en pestaña nueva; el resto queda como texto. */
export function linkify(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of Array.from(text.matchAll(URL_RE))) {
    const start = m.index ?? 0;
    const raw = m[0];
    const url = raw.replace(TRAILING, "");
    if (start > last) out.push(text.slice(last, start));
    out.push(
      <a key={start} href={url} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline underline-offset-2 break-all hover:opacity-80">
        {url}
      </a>,
    );
    last = start + url.length;
    // La puntuación final que no forma parte de la dirección vuelve al texto
    if (url.length < raw.length) { out.push(raw.slice(url.length)); last = start + raw.length; }
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** 1536 → «1,5 KB». Sin traducción: las unidades son universales. */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Día local (año-mes-día) para agrupar los mensajes. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** Avatar discreto por autor: la inicial de la etiqueta («Tú» / «Soporte»), sin depender solo del color. */
export function AuthorAvatar({ author, label }: { author: "customer" | "support"; label: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
        author === "customer" ? "bg-primary/15 text-brand-strong" : "bg-info/15 text-info",
      )}
    >
      {label.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}
