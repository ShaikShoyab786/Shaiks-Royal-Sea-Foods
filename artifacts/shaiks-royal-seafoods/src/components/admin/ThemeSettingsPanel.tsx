import { useEffect, useMemo, useState } from 'react';
import { useGetContent, useUpdateContent } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, Eye, Loader2, Palette, Plus, RotateCcw, Save } from 'lucide-react';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/useAuthStore';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DEFAULT_THEME_SETTINGS, applyTheme, resolveThemeSettings, type SiteTheme, type ThemeColors, type ThemeSettings } from '@/lib/theme-config';

const colorLabels: Array<{ key: keyof ThemeColors; label: string }> = [
  { key: 'primary', label: 'Deep ocean' },
  { key: 'secondary', label: 'Fresh aqua' },
  { key: 'accent', label: 'Royal gold' },
  { key: 'background', label: 'Page background' },
  { key: 'surface', label: 'Surface' },
  { key: 'text', label: 'Body text' },
  { key: 'border', label: 'Border' },
  { key: 'muted', label: 'Muted text' },
  { key: 'success', label: 'Success' },
  { key: 'warning', label: 'Warning' },
  { key: 'danger', label: 'Danger' },
];

const copySettings = (settings: ThemeSettings): ThemeSettings => ({
  ...settings,
  themes: settings.themes.map(theme => ({ ...theme, colors: { ...theme.colors } })),
});

const isValidSettings = (settings: ThemeSettings) => {
  if (
    settings.version !== 1 ||
    settings.themes.length < 1 ||
    settings.themes.length > 24 ||
    !settings.themes.some(theme => theme.id === settings.activeThemeId)
  ) return false;
  const ids = new Set<string>();
  return settings.themes.every(theme => {
    if (
      !/^[a-z0-9][a-z0-9-]{0,79}$/.test(theme.id) ||
      ids.has(theme.id) ||
      !theme.name.trim() ||
      theme.name.length > 60 ||
      theme.description.length > 180
    ) return false;
    ids.add(theme.id);
    return colorLabels.every(({ key }) => /^#[0-9a-fA-F]{6}$/.test(theme.colors[key]));
  });
};

export function ThemeSettingsPanel() {
  const { token } = useAuthStore();
  const queryClient = useQueryClient();
  const { data: rawData, isLoading, isError, refetch } = useGetContent<unknown>('theme_settings');
  const updateTheme = useUpdateContent<ThemeSettings>('theme_settings');
  const [settings, setSettings] = useState<ThemeSettings>(DEFAULT_THEME_SETTINGS);
  const [selectedId, setSelectedId] = useState(DEFAULT_THEME_SETTINGS.activeThemeId);
  const [previewing, setPreviewing] = useState(false);
  const data = rawData === undefined ? undefined : resolveThemeSettings(rawData);
  const activeTheme = useMemo(
    () => settings.themes.find(theme => theme.id === settings.activeThemeId) ?? settings.themes[0],
    [settings],
  );
  const selectedTheme = settings.themes.find(theme => theme.id === selectedId) ?? settings.themes[0];

  useEffect(() => {
    if (data) {
      const next = copySettings(data);
      setSettings(next);
      setSelectedId(current => next.themes.some(theme => theme.id === current) ? current : next.activeThemeId);
      delete document.documentElement.dataset.themePreview;
      setPreviewing(false);
    }
  }, [data]);

  useEffect(() => () => {
    delete document.documentElement.dataset.themePreview;
    const latest = data ?? DEFAULT_THEME_SETTINGS;
    const savedTheme = latest.themes.find(theme => theme.id === latest.activeThemeId);
    if (savedTheme) applyTheme(savedTheme);
  }, [data]);

  useEffect(() => {
    if (!previewing && activeTheme) applyTheme(activeTheme);
  }, [activeTheme, previewing]);

  const revertPreview = () => {
    delete document.documentElement.dataset.themePreview;
    setPreviewing(false);
    if (activeTheme) applyTheme(activeTheme);
  };

  const save = async (next: ThemeSettings, message: string) => {
    if (!isValidSettings(next)) {
      toast.error('Check theme names and enter valid 6-digit hex colors before saving.');
      return;
    }
    try {
      await updateTheme.mutateAsync({ value: next, token: token || '' });
      await queryClient.invalidateQueries({ queryKey: ['/api/content/theme_settings'] });
      setSettings(next);
      if (next.activeThemeId !== settings.activeThemeId) {
        delete document.documentElement.dataset.themePreview;
        setPreviewing(false);
        const nextActiveTheme = next.themes.find(theme => theme.id === next.activeThemeId);
        if (nextActiveTheme) applyTheme(nextActiveTheme);
      }
      toast.success(message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save theme settings');
    }
  };

  const preview = () => {
    if (!selectedTheme) return;
    applyTheme(selectedTheme);
    document.documentElement.dataset.themePreview = 'true';
    setPreviewing(true);
  };

  const addTheme = () => {
    if (settings.themes.length >= 24) {
      toast.error('You can configure up to 24 themes.');
      return;
    }
    revertPreview();
    const custom: SiteTheme = {
      id: `custom-${Date.now()}`,
      name: 'New custom theme',
      description: 'A custom palette for your store.',
      colors: { ...activeTheme.colors },
    };
    setSettings(current => ({ ...current, themes: [...current.themes, custom] }));
    setSelectedId(custom.id);
    setPreviewing(false);
  };

  const editTheme = (patch: Partial<Pick<SiteTheme, 'name' | 'description'>> & { colors?: Partial<ThemeColors> }) => {
    revertPreview();
    setSettings(current => ({
      ...current,
      themes: current.themes.map(theme => theme.id === selectedId
        ? { ...theme, ...patch, colors: patch.colors ? { ...theme.colors, ...patch.colors } : theme.colors }
        : theme),
    }));
    setPreviewing(false);
  };

  const setActive = () => {
    if (!selectedTheme) return;
    const next = { ...settings, activeThemeId: selectedId };
    void save(next, 'Active theme updated across all portals');
  };

  const saveDraft = () => {
    if (!selectedTheme?.name.trim()) {
      toast.error('Enter a name for this theme');
      return;
    }
    void save(settings, 'Theme configuration saved');
  };

  const discardPreview = () => {
    revertPreview();
  };

  if (isLoading) return <Card className="border-border/70"><CardContent className="space-y-4 p-6"><div className="h-5 w-44 animate-pulse rounded bg-muted" /><div className="h-24 animate-pulse rounded-xl bg-muted" /><div className="h-10 animate-pulse rounded bg-muted" /></CardContent></Card>;
  if (isError && !data) return <Card><CardContent className="flex flex-col items-start gap-3 p-6"><p className="font-medium">Theme settings could not be loaded.</p><Button variant="outline" onClick={() => void refetch()} data-testid="button-theme-retry">Try again</Button></CardContent></Card>;
  if (!selectedTheme) return <Card><CardContent className="p-6">No theme configurations are available yet.</CardContent></Card>;

  return (
    <div className="space-y-5" data-testid="panel-theme-settings">
      <Card className="overflow-hidden border-border/70">
        <CardHeader className="border-b border-border/60 bg-card sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Palette className="h-5 w-5" /></span>
            <div><CardTitle className="text-xl">Theme settings</CardTitle><CardDescription className="mt-1">One consistent visual system for customers, administrators, and delivery.</CardDescription></div>
          </div>
              <Button type="button" variant="outline" onClick={addTheme} disabled={settings.themes.length >= 24} className="mt-4 gap-2 sm:mt-0" data-testid="button-theme-add"><Plus className="h-4 w-4" /> Create custom theme</Button>
        </CardHeader>
        <CardContent className="grid gap-6 p-4 sm:p-6 lg:grid-cols-[minmax(220px,.85fr)_minmax(0,1.4fr)]">
          <section aria-label="Available themes" className="space-y-3">
            <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Available themes</h3><span className="text-xs text-muted-foreground">{settings.themes.length} configured</span></div>
            {settings.themes.map(theme => {
              const isActive = theme.id === settings.activeThemeId;
              const isSelected = theme.id === selectedId;
              return <button key={theme.id} type="button" onClick={() => { revertPreview(); setSelectedId(theme.id); }} data-testid={`button-theme-select-${theme.id}`} className={`w-full rounded-xl border p-3 text-left transition-colors ${isSelected ? 'border-secondary bg-secondary/5' : 'border-border/70 hover:border-secondary/50'}`}>
                <span className="flex items-start justify-between gap-3"><span className="min-w-0"><span className="block truncate text-sm font-semibold text-foreground">{theme.name}</span><span className="mt-1 block text-xs text-muted-foreground">{theme.description || 'Custom palette'}</span></span>{isActive && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-secondary/10 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-secondary"><Check className="h-3 w-3" /> Active</span>}</span>
                <span className="mt-3 flex gap-1.5">{(['primary', 'secondary', 'accent', 'background', 'surface'] as const).map(key => <span key={key} aria-label={`${key}: ${theme.colors[key]}`} className="h-5 flex-1 rounded-md border border-black/10" style={{ backgroundColor: theme.colors[key] }} />)}</span>
              </button>;
            })}
          </section>
          <section className="min-w-0 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 pb-4">
              <div><p className="text-xs font-semibold uppercase tracking-[.16em] text-secondary">Theme preview</p><h3 className="mt-1 font-serif text-2xl">{selectedTheme.name}</h3><p className="mt-1 text-sm text-muted-foreground">{selectedTheme.description}</p></div>
              <div className="flex flex-wrap gap-2">
                {previewing && <Button type="button" variant="outline" size="sm" onClick={discardPreview} className="gap-2"><RotateCcw className="h-4 w-4" /> Revert preview</Button>}
                <Button type="button" variant="outline" size="sm" onClick={preview} className="gap-2" data-testid="button-theme-preview"><Eye className="h-4 w-4" /> Preview</Button>
                <Button type="button" size="sm" onClick={setActive} disabled={updateTheme.isPending || selectedId === settings.activeThemeId} className="gap-2" data-testid="button-theme-activate">{updateTheme.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Activate</Button>
              </div>
            </div>
            <div className="rounded-xl border border-border/70 bg-background p-4">
              <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Portal preview</p><p className="mt-1 font-serif text-lg">Fresh from the coast</p></div><button type="button" className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground">View seafood</button></div>
              <div className="mt-4 grid grid-cols-3 gap-2">{['Market selection', 'Carefully packed', 'At your door'].map(label => <div key={label} className="rounded-lg border border-border/70 bg-card p-3"><span className="mb-2 block h-1.5 w-8 rounded-full bg-accent" /><span className="text-[11px] font-medium">{label}</span></div>)}</div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="theme-name">Theme name</Label><Input id="theme-name" value={selectedTheme.name} onChange={event => editTheme({ name: event.target.value })} data-testid="input-theme-name" /></div>
              <div className="space-y-1.5"><Label htmlFor="theme-description">Description</Label><Input id="theme-description" value={selectedTheme.description} onChange={event => editTheme({ description: event.target.value })} data-testid="input-theme-description" /></div>
            </div>
            <div>
              <div className="mb-3 flex items-end justify-between gap-2"><div><h4 className="text-sm font-semibold">Color palette</h4><p className="mt-1 text-xs text-muted-foreground">Use the swatch picker or enter a hex value.</p></div><span className="text-xs text-muted-foreground">11 semantic colors</span></div>
              <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                {colorLabels.map(({ key, label }) => <div key={key} className="flex min-w-0 items-center gap-3 rounded-lg border border-border/60 p-2.5">
                  <input aria-label={`${label} color picker`} type="color" value={selectedTheme.colors[key]} onChange={event => editTheme({ colors: { [key]: event.target.value.toUpperCase() } })} className="h-9 w-10 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" data-testid={`input-theme-color-${key}`} />
                  <div className="min-w-0 flex-1"><Label htmlFor={`theme-color-${key}`} className="text-xs">{label}</Label><Input id={`theme-color-${key}`} value={selectedTheme.colors[key]} onChange={event => editTheme({ colors: { [key]: event.target.value } })} onBlur={event => { if (/^#[0-9a-fA-F]{6}$/.test(event.target.value)) editTheme({ colors: { [key]: event.target.value.toUpperCase() } }); }} className="mt-1 h-8 font-mono text-xs uppercase" data-testid={`input-theme-hex-${key}`} /></div>
                </div>)}
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-border/60 pt-4">
              <Button type="button" variant="outline" onClick={() => { const saved = data ? copySettings(data) : copySettings(DEFAULT_THEME_SETTINGS); setSettings(saved); setSelectedId(saved.activeThemeId); setPreviewing(false); }} disabled={updateTheme.isPending} data-testid="button-theme-discard">Discard edits</Button>
              <Button type="button" onClick={saveDraft} disabled={updateTheme.isPending} className="gap-2" data-testid="button-theme-save">{updateTheme.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save configuration</Button>
            </div>
          </section>
        </CardContent>
      </Card>
      <p className="px-1 text-xs leading-relaxed text-muted-foreground">A preview changes only this browser session. Activate a saved theme to publish it across the customer, admin, and delivery portals.</p>
    </div>
  );
}
