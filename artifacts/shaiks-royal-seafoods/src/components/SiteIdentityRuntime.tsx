import { useEffect } from 'react';
import { useSiteIdentity } from '@/lib/site-identity';

export function SiteIdentityRuntime() {
  const { faviconUrl } = useSiteIdentity();

  useEffect(() => {
    const rels = ['icon', 'apple-touch-icon'] as const;

    for (const rel of rels) {
      const selector = rel === 'icon' ? 'link[rel~="icon"]' : `link[rel="${rel}"]`;
      const link = document.head.querySelector<HTMLLinkElement>(selector)
        ?? document.head.appendChild(document.createElement('link'));
      link.rel = rel;
      link.href = faviconUrl;
      link.removeAttribute('type');
      link.removeAttribute('sizes');
    }
  }, [faviconUrl]);

  return null;
}
