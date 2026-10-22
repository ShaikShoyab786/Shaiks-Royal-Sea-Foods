export type SoundMap = Record<string, string>;
let cache: { token: string; at: number; p: Promise<SoundMap> } | null = null;

function normalize(d: any): SoundMap {
  const out: SoundMap = {};
  if (!d) return out;
  if (Array.isArray(d)) {
    for (const r of d) if (r?.event && (r.audioUrl || r.url || r.soundUrl)) out[r.event] = r.audioUrl || r.url || r.soundUrl;
    return out;
  }
  const src = d.sounds ?? d;
  if (Array.isArray(src)) return normalize(src);
  for (const [k, v] of Object.entries(src)) {
    if (typeof v === 'string') out[k] = v;
    else if (v && typeof v === 'object' && ((v as any).audioUrl || (v as any).url || (v as any).soundUrl)) out[k] = (v as any).audioUrl || (v as any).url || (v as any).soundUrl;
  }
  return out;
}

export function getMySounds(token: string | null, force = false): Promise<SoundMap> {
  if (!token) return Promise.resolve({});
  if (!force && cache && cache.token === token && Date.now() - cache.at < 60_000) return cache.p;
  const p = fetch('/api/notification-sounds/me', { headers: { Authorization: `Bearer ${token}` } })
    .then((r) => (r.ok ? r.json() : null))
    .then(normalize)
    .catch(() => ({}));
  cache = { token, at: Date.now(), p };
  return p;
}
export const resetSoundCache = () => { cache = null; };

/** Plays the configured sound for an event. Returns true when a custom sound was started. */
export async function playConfiguredSound(event: string, token: string | null): Promise<boolean> {
  const map = await getMySounds(token);
  const url = map[event];
  if (!url) return false;
  try { const a = new Audio(url); a.volume = 0.9; await a.play(); return true; } catch { return false; }
}

export function soundEnabledFromStorage(): boolean {
  try { return JSON.parse(localStorage.getItem('sound_enabled') ?? 'true') !== false; } catch { return true; }
}
export function setSoundEnabledStorage(v: boolean) { localStorage.setItem('sound_enabled', JSON.stringify(v)); }
