export type SoundMap = Record<string, string>;
let cache: { token: string; role: string; at: number; p: Promise<SoundMap> } | null = null;

function normalize(d: any, role: string): SoundMap {
  const out: SoundMap = {};
  if (!d) return out;
  if (Array.isArray(d)) {
    for (const r of d) {
      if (r?.role !== role || r.enabled === false || !r.event) continue;
      const url = r.audioUrl || r.url || r.soundUrl;
      if (typeof url === 'string' && url) out[r.event] = url;
    }
    return out;
  }
  const src = d.sounds ?? d;
  if (Array.isArray(src)) return normalize(src, role);
  const roleSounds = src?.[role];
  if (!roleSounds || typeof roleSounds !== 'object') return out;
  for (const [k, v] of Object.entries(roleSounds)) {
    if (typeof v === 'string') out[k] = v;
    else if (v && typeof v === 'object' && (v as any).enabled !== false) {
      const url = (v as any).audioUrl || (v as any).url || (v as any).soundUrl;
      if (typeof url === 'string' && url) out[k] = url;
    }
  }
  return out;
}

export function getMySounds(token: string | null, role: string | null, force = false): Promise<SoundMap> {
  if (!token || !role) return Promise.resolve({});
  if (!force && cache && cache.token === token && cache.role === role && Date.now() - cache.at < 60_000) return cache.p;
  const p = fetch('/api/notification-sounds/me', { headers: { Authorization: `Bearer ${token}` } })
    .then((r) => (r.ok ? r.json() : null))
    .then((settings) => normalize(settings, role))
    .catch(() => ({}));
  cache = { token, role, at: Date.now(), p };
  return p;
}
export const resetSoundCache = () => { cache = null; };

/** Plays the configured sound for an event. Returns true when a custom sound was started. */
export async function playConfiguredSound(event: string, token: string | null, role: string | null): Promise<boolean> {
  const map = await getMySounds(token, role);
  const url = map[event];
  if (!url) return false;
  try { const a = new Audio(url); a.volume = 0.9; await a.play(); return true; } catch { return false; }
}

export function soundEnabledFromStorage(): boolean {
  try { return JSON.parse(localStorage.getItem('sound_enabled') ?? 'true') !== false; } catch { return true; }
}
export function setSoundEnabledStorage(v: boolean) { localStorage.setItem('sound_enabled', JSON.stringify(v)); }
