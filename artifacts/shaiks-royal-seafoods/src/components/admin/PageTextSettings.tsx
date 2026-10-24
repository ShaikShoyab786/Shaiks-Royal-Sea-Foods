import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, CheckCircle, Upload } from 'lucide-react';
import { useGetContent, useUpdateContent, uploadContentImage } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthStore } from '@/store/useAuthStore';
import { PAGE_FIELDS, PAGE_KEYS, DEFAULT_PAGE_CONTENT, mergePageContent, type PageContent, type PageKey } from '@/lib/pageContent';

const GROUPS = Array.from(new Set(PAGE_KEYS.map(k => PAGE_FIELDS[k].group)));

export function PageTextSettings({ groups, excludeKeys = [], hideGroupTitles = false }: { groups?: string[]; excludeKeys?: PageKey[]; hideGroupTitles?: boolean }) {
  const { token } = useAuthStore();
  const { data, isLoading, isError, refetch } = useGetContent<Record<string, unknown>>('page_content');
  const update = useUpdateContent<PageContent>('page_content');
  const [f, setF] = useState<PageContent>(DEFAULT_PAGE_CONTENT);
  const [busy, setBusy] = useState<PageKey | null>(null);
  const files = useRef<Partial<Record<PageKey, HTMLInputElement | null>>>({});
  useEffect(() => { if (data) setF(mergePageContent(data)); }, [data]);

  const save = async (next = f): Promise<boolean> => {
    try {
      await update.mutateAsync({ value: next, token: token || '' });
      toast.success('Page content saved');
      return true;
    } catch (e: any) {
      toast.error(e.message || 'Save failed');
      return false;
    }
  };
  const upload = async (key: PageKey, file: File) => {
    setBusy(key);
    try {
      const url = await uploadContentImage('page_content', PAGE_KEYS.indexOf(key), file, token || '');
      const next = { ...f, [key]: url };
      if (await save(next)) setF(next);
    } catch (e: any) { toast.error(e.message || 'Image upload failed'); } finally { setBusy(null); }
  };
  const field = 'bg-background/50 border-primary/20 focus:border-primary/50';
  const shown = GROUPS.filter(g => !groups || groups.includes(g)).filter(g =>
    PAGE_KEYS.some(k => PAGE_FIELDS[k].group === g && !excludeKeys.includes(k)),
  );

  if (isLoading) return <div className="space-y-3 pt-2" aria-label="Loading page content settings">
    <Skeleton className="h-24 w-full rounded-xl" />
    <Skeleton className="h-24 w-full rounded-xl" />
  </div>;
  if (isError) return <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
    <span>Page content could not be loaded. Your saved copy has not been changed.</span>
    <Button type="button" variant="outline" data-testid="button-retry-page-content" onClick={() => void refetch()}>Try again</Button>
  </div>;

  return (
    <div className="space-y-5 pt-2">
      {shown.map(g => (
        <div key={g} className="space-y-3 p-4 rounded-xl border border-border/40 bg-background/50">
          {!hideGroupTitles && <p className="text-xs font-bold uppercase tracking-widest text-primary">{g}</p>}
          {PAGE_KEYS.filter(k => PAGE_FIELDS[k].group === g && !excludeKeys.includes(k)).map(k => {
            const def = PAGE_FIELDS[k];
            const kind = def.kind ?? 'text';
            return (
              <div key={k} className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">{def.label}</Label>
                {kind === 'text' && <Input className={field} value={f[k]} data-testid={`input-content-${k}`} onChange={e => setF({ ...f, [k]: e.target.value })} />}
                {kind === 'area' && <Textarea className={`${field} resize-none`} rows={2} value={f[k]} data-testid={`input-content-${k}`} onChange={e => setF({ ...f, [k]: e.target.value })} />}
                {kind === 'image' && (
                  <div className="flex items-center gap-3">
                    {f[k] ? <img src={f[k]} alt={def.label} data-testid={`preview-content-${k}`} className="h-14 w-24 rounded-md object-cover border border-border/50" /> : <span className="text-xs text-muted-foreground">Using built-in image</span>}
                    <Button type="button" size="sm" variant="outline" className="gap-1.5 border-primary/30 text-primary" disabled={busy === k} onClick={() => files.current[k]?.click()} data-testid={`button-upload-${k}`}>
                      {busy === k ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} Upload
                    </Button>
                    {f[k] && <Button type="button" size="sm" variant="ghost" data-testid={`button-reset-${k}`} onClick={() => { const next = { ...f, [k]: '' }; setF(next); void save(next); }}>Reset</Button>}
                    <input ref={el => { files.current[k] = el; }} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                      onChange={e => { const x = e.target.files?.[0]; if (x) void upload(k, x); e.target.value = ''; }} />
                  </div>
                )}
                {def.default && kind !== 'image' && f[k] !== def.default && (
                  <button type="button" data-testid={`button-restore-${k}`} className="text-[11px] text-primary/70 hover:text-primary" onClick={() => setF({ ...f, [k]: def.default })}>Restore default</button>
                )}
              </div>
            );
          })}
        </div>
      ))}
      <Button onClick={() => save()} disabled={update.isPending} className="gap-2 rounded-full" data-testid="button-save-page-text">
        {update.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
        Save page content
      </Button>
    </div>
  );
}
