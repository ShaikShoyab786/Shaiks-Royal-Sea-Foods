import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Upload, Play, Loader2, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useAuthStore } from '@/store/useAuthStore';
import { resetSoundCache } from '@/lib/sounds';
import { uploadAppAudio } from '@workspace/api-client-react';

const ROLES: { role: string; label: string; events: { event: string; label: string }[] }[] = [
  { role: 'admin', label: 'Admin', events: [{ event: 'new_order', label: 'New order received' }] },
  { role: 'executive', label: 'Executive', events: [{ event: 'assignment_offer', label: 'Assignment offer' }] },
  { role: 'customer', label: 'Customer', events: [
    { event: 'order_update', label: 'Order update' },
    { event: 'cart_added', label: 'Item added to cart' },
    { event: 'order_placed', label: 'Order placed' },
  ] },
];

function urlOf(v: any): string | null {
  if (!v) return null;
  if (typeof v === 'string') return v;
  return v.audioUrl || v.url || v.soundUrl || null;
}
function settingOf(data: any, role: string, event: string): any {
  if (!data) return null;
  if (Array.isArray(data)) return data.find((r: any) => r.role === role && r.event === event) ?? null;
  const src = data.sounds ?? data;
  if (Array.isArray(src)) return settingOf(src, role, event);
  return src?.[role]?.[event] ?? src?.[`${role}.${event}`] ?? src?.[`${role}:${event}`] ?? null;
}

export function SoundSettings() {
  const { token } = useAuthStore();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const headers = { Authorization: `Bearer ${token}` };

  const load = () =>
    fetch('/api/notification-sounds', { headers })
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then((result) => { setData(result); setLoadError(false); })
      .catch(() => { setLoadError(true); toast.error('Could not load notification sounds'); })
      .finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, []);

  const upload = async (role: string, event: string, file: File) => {
    const k = `${role}.${event}`;
    const currentSetting = settingOf(data, role, event);
    setBusy(k);
    try {
      const audioUrl = await uploadAppAudio(file, token || '');
      const r = await fetch(`/api/notification-sounds/${role}/${event}`, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioUrl, enabled: currentSetting?.enabled ?? true }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not save this sound setting');
      if (!j.audioUrl) throw new Error('Upload completed without a sound URL');
      resetSoundCache();
      await load();
      toast.success('Sound updated');
    } catch (e: any) {
      toast.error(e.message || 'Upload failed');
    } finally { setBusy(null); }
  };

  const toggle = async (role: string, event: string, enabled: boolean) => {
    const k = `${role}.${event}`;
    setBusy(k);
    try {
      const r = await fetch(`/api/notification-sounds/${role}/${event}`, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not update this sound setting');
      resetSoundCache();
      await load();
      toast.success(enabled ? 'Sound enabled' : 'Sound turned off');
    } catch (e: any) {
      toast.error(e.message || 'Could not update this sound setting');
    } finally { setBusy(null); }
  };

  const preview = (url: string) => { new Audio(url).play().catch(() => toast.error('Cannot play this file')); };

  return (
    <div className="space-y-6 pt-2">
      {loadError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <span>Notification sounds could not be loaded.</span>
          <Button type="button" variant="outline" data-testid="button-retry-sounds" onClick={() => { setLoading(true); void load(); }}>Try again</Button>
        </div>
      )}
      {ROLES.map(g => (
        <div key={g.role}>
          <p className="text-xs font-bold uppercase tracking-widest text-primary mb-2">{g.label}</p>
          <div className="divide-y divide-border/40 rounded-xl border border-border/40 bg-background/50">
            {g.events.map(ev => {
              const k = `${g.role}.${ev.event}`;
              const setting = settingOf(data, g.role, ev.event);
              const url = urlOf(setting);
              const enabled = setting?.enabled !== false;
              return (
                <div key={k} className="flex flex-wrap items-center gap-3 p-3" data-testid={`row-sound-${k}`}>
                  <Volume2 className="h-4 w-4 text-primary shrink-0" />
                  <div className="flex-1 min-w-[160px]">
                    <p className="text-sm font-medium">{ev.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {loading ? 'Loading...' : `${enabled ? '' : 'Sound off · '}${url ? 'Custom sound set' : 'Default tone'}`}
                    </p>
                  </div>
                  {url && (
                    <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => preview(url)} data-testid={`button-play-${k}`}>
                      <Play className="h-3.5 w-3.5" /> Play
                    </Button>
                  )}
                  <Button size="sm" variant="outline" className="gap-1.5 border-primary/30 text-primary hover:bg-primary/10"
                    disabled={busy === k} onClick={() => inputs.current[k]?.click()} data-testid={`button-upload-${k}`}>
                    {busy === k ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                    {url ? 'Replace' : 'Upload'}
                  </Button>
                  <Switch
                    checked={enabled}
                    disabled={loading || busy === k}
                    onCheckedChange={value => void toggle(g.role, ev.event, value)}
                    aria-label={`${enabled ? 'Turn off' : 'Turn on'} ${ev.label} sound for ${g.label}`}
                    data-testid={`switch-sound-${k}`}
                  />
                  <input ref={el => { inputs.current[k] = el; }} type="file" accept="audio/mpeg,audio/ogg,audio/wav,audio/x-wav" className="hidden"
                    onChange={e => { const f = e.target.files?.[0]; if (f) void upload(g.role, ev.event, f); e.target.value = ''; }} />
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
