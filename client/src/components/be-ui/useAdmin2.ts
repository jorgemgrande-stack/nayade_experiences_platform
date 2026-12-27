import { useEffect, useMemo, useState } from "react";
import { ADMIN2_ATTRIBUTE, ADMIN2_LOCAL_KEY, ADMIN2_QUERY_PARAM, ADMIN2_SETTING_KEY, isAdmin2LabHost, resolveAdmin2, type Admin2Decision } from "@shared/admin2";
import "./be-admin.css";

/** Lee una preferencia del navegador sin romper si el almacenamiento no está disponible. */
function readLocal(): string | null {
  try {
    return window.localStorage.getItem(ADMIN2_LOCAL_KEY);
  } catch {
    return null;
  }
}

/** `?be=1|0` de la dirección: se recuerda en el navegador para que valga también al cambiar de pantalla. */
function consumeQueryOverride(): string | null {
  try {
    const q = new URLSearchParams(window.location.search).get(ADMIN2_QUERY_PARAM);
    if (q === "1" || q === "0") {
      window.localStorage.setItem(ADMIN2_LOCAL_KEY, q);
      return q;
    }
  } catch {
    /* sin almacenamiento o sin dirección: se ignora */
  }
  return null;
}

/** Cambia la preferencia de esta persona en este navegador (1 = nueva interfaz, 0 = la anterior, null = la de la empresa). */
export function setAdmin2Preference(value: "1" | "0" | null) {
  try {
    if (value === null) window.localStorage.removeItem(ADMIN2_LOCAL_KEY);
    else window.localStorage.setItem(ADMIN2_LOCAL_KEY, value);
    window.dispatchEvent(new Event("be-admin2-change"));
  } catch {
    /* sin almacenamiento: no se puede recordar */
  }
}

/**
 * ¿Está activa la interfaz Admin 2.0? `publicSettings` es el resultado de `config.getPublicSettings` (el panel ya lo consulta).
 * Mientras esté activa pone `data-be-admin` en <html>; al desmontar el administrador lo quita, de modo que las webs públicas
 * nunca lo llevan (shared/admin2.ts, be-admin.css).
 */
export function useAdmin2(publicSettings: Record<string, string> | undefined): Admin2Decision {
  const [query] = useState(consumeQueryOverride);
  const [local, setLocal] = useState(readLocal);
  useEffect(() => {
    const sync = () => setLocal(readLocal());
    window.addEventListener("be-admin2-change", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("be-admin2-change", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const company = publicSettings?.[ADMIN2_SETTING_KEY] ?? null;
  // La dirección solo manda mientras no haya una preferencia posterior guardada (la consumida ya está en `local`).
  const decision = useMemo(() => resolveAdmin2({ query: query !== null && query === local ? query : null, local, company, allowForceOn: isAdmin2LabHost(window.location.hostname) }), [query, local, company]);
  useEffect(() => {
    if (!decision.active) return;
    const root = document.documentElement;
    root.setAttribute(ADMIN2_ATTRIBUTE, "1");
    return () => root.removeAttribute(ADMIN2_ATTRIBUTE);
  }, [decision.active]);
  return decision;
}
