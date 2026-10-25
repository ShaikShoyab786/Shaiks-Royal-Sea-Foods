import { useGetContent } from '@workspace/api-client-react';

export type SiteIdentity = {
  logoUrl: string;
  faviconUrl: string;
  logoSourceUrl?: string;
  faviconSourceUrl?: string;
};

export type FooterBackgroundSettings = {
  backgroundImage: string;
};

export const DEFAULT_FOOTER_BACKGROUND_SETTINGS: FooterBackgroundSettings = {
  backgroundImage: '',
};

export const DEFAULT_SITE_IDENTITY: SiteIdentity = {
  logoUrl: '/brand-logo-circle.png',
  faviconUrl: '/brand-favicon-circle.png?v=1',
};

function resolveAssetUrl(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const candidate = value.trim();
  if (!candidate || candidate.startsWith('//')) return fallback;
  if (candidate.startsWith('/')) return candidate;
  if (candidate.startsWith('https://')) return candidate;
  return fallback;
}

export function resolveSiteIdentity(value: unknown): SiteIdentity {
  if (typeof value !== 'object' || value === null) return DEFAULT_SITE_IDENTITY;
  const settings = value as Partial<Record<keyof SiteIdentity, unknown>>;
  const logoSourceUrl = resolveAssetUrl(settings.logoSourceUrl, '');
  const faviconSourceUrl = resolveAssetUrl(settings.faviconSourceUrl, '');
  return {
    logoUrl: resolveAssetUrl(settings.logoUrl, DEFAULT_SITE_IDENTITY.logoUrl),
    faviconUrl: resolveAssetUrl(settings.faviconUrl, DEFAULT_SITE_IDENTITY.faviconUrl),
    ...(logoSourceUrl ? { logoSourceUrl } : {}),
    ...(faviconSourceUrl ? { faviconSourceUrl } : {}),
  };
}

export function useSiteIdentity(): SiteIdentity {
  const { data } = useGetContent<unknown>('site_identity', {
    staleTime: 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  return resolveSiteIdentity(data);
}
