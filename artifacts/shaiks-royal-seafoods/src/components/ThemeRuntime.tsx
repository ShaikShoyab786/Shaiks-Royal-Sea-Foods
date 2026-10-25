import { useEffect } from 'react';
import { useGetContent } from '@workspace/api-client-react';
import { applyTheme, resolveThemeSettings } from '@/lib/theme-config';

export function ThemeRuntime() {
  const { data } = useGetContent<unknown>('theme_settings', {
    staleTime: 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  useEffect(() => {
    if (document.documentElement.dataset.themePreview === 'true') return;
    const settings = resolveThemeSettings(data);
    const theme = settings.themes.find(item => item.id === settings.activeThemeId);
    applyTheme(theme ?? settings.themes[0]);
  }, [data]);
  return null;
}
