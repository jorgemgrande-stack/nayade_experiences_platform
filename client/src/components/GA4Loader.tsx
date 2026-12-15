import { useEffect, useRef } from 'react';
import { useLocation } from 'wouter';
import { useConsent } from '@/hooks/useMarketingConsent';
import { applyConsent, readGranted } from '@/lib/consent';
import { initGA4, trackPageView } from '@/lib/ga4/client';
import { useTenantTheme } from '@/components/TenantTheme';
import { isTenantSite } from '@/lib/tenantSite';

/**
 * Google Analytics solo con permiso de ANALÍTICA (Consent Mode v2 en modo «básico»): antes de elegir, o si se rechaza,
 * no se descarga gtag.js ni sale ninguna petición a Google. Los permisos publicitarios (ad_*) siguen a la categoría de
 * publicidad. Al retirar el permiso se actualiza Google, se frenan los eventos y se borran sus cookies.
 *
 * Montar UNA sola vez en el árbol React (App.tsx).
 */
export function GA4Loader() {
  const granted = useConsent();
  const hasConsent = granted.analytics;
  const [location] = useLocation();
  const lastTrackedUrl = useRef<string | null>(null);

  // Cambios de elección (también los hechos en otra pestaña)
  useEffect(() => {
    applyConsent(readGranted());
  }, [granted]);

  // Web de una empresa: solo con su propio identificador (si no lo tiene, GA4 no se carga)
  const { theme } = useTenantTheme();
  const tenantGa4 = theme?.analytics?.ga4Id ?? null;
  useEffect(() => {
    if (!hasConsent) return;
    if (isTenantSite()) {
      if (tenantGa4) initGA4(tenantGa4);
      return;
    }
    initGA4();
  }, [hasConsent, tenantGa4]);

  // ── Efecto 3: page_view en cada navegación (incluye carga inicial) ─────────
  useEffect(() => {
    if (!hasConsent) return;
    if (location.startsWith('/admin')) return;
    if (typeof window === 'undefined' || typeof window.gtag !== 'function') return;
    if (lastTrackedUrl.current === location) return;
    lastTrackedUrl.current = location;
    trackPageView(location, document.title);
  }, [hasConsent, location]);

  return null;
}
