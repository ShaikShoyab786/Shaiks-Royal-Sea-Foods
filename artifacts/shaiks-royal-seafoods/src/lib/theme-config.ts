export interface ThemeColors {
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  surface: string;
  text: string;
  border: string;
  muted: string;
  success: string;
  warning: string;
  danger: string;
}

export interface SiteTheme {
  id: string;
  name: string;
  description: string;
  colors: ThemeColors;
}

export interface ThemeSettings {
  version: 1;
  activeThemeId: string;
  themes: SiteTheme[];
}

export const DEFAULT_THEME: SiteTheme = {
  id: 'minimal-elegant-light',
  name: 'Minimal Elegant Light',
  description: 'A clear, composed palette for the storefront and operations.',
  colors: {
    primary: '#082B3A',
    secondary: '#168C91',
    accent: '#D4A437',
    background: '#F8F7F2',
    surface: '#FFFFFF',
    text: '#334155',
    border: '#E8D8BD',
    muted: '#64748B',
    success: '#247A5A',
    warning: '#A66513',
    danger: '#B54747',
  },
};

export const DEFAULT_THEME_SETTINGS: ThemeSettings = {
  version: 1,
  activeThemeId: DEFAULT_THEME.id,
  themes: [DEFAULT_THEME],
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function resolveThemeSettings(value: unknown): ThemeSettings {
  if (!isRecord(value) || value.version !== 1 || typeof value.activeThemeId !== 'string' || !Array.isArray(value.themes)) {
    return DEFAULT_THEME_SETTINGS;
  }

  if (value.themes.length < 1 || value.themes.length > 24) return DEFAULT_THEME_SETTINGS;
  const themes: SiteTheme[] = [];

  for (const candidate of value.themes) {
    if (!isRecord(candidate) || !isRecord(candidate.colors)) return DEFAULT_THEME_SETTINGS;
    const { id, name, description, colors } = candidate;
    if (
      typeof id !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,79}$/.test(id) ||
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 60 ||
      typeof description !== 'string' ||
      description.length > 180
    ) return DEFAULT_THEME_SETTINGS;

    const colorKeys: Array<keyof ThemeColors> = [
      'primary', 'secondary', 'accent', 'background', 'surface', 'text',
      'border', 'muted', 'success', 'warning', 'danger',
    ];
    const normalizedColors = {} as ThemeColors;
    for (const key of colorKeys) {
      if (typeof colors[key] !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(colors[key] as string)) {
        return DEFAULT_THEME_SETTINGS;
      }
      normalizedColors[key] = colors[key] as string;
    }

    themes.push({
      id,
      name,
      description,
      colors: normalizedColors,
    });
  }

  const ids = new Set(themes.map(theme => theme.id));
  if (ids.size !== themes.length || !ids.has(value.activeThemeId)) return DEFAULT_THEME_SETTINGS;
  return { version: 1, activeThemeId: value.activeThemeId, themes };
}

const colorToHsl = (hex: string) => {
  const clean = hex.replace('#', '');
  const value = clean.length === 3 ? clean.split('').map(part => part + part).join('') : clean;
  const number = Number.parseInt(value, 16);
  let r = ((number >> 16) & 255) / 255;
  let g = ((number >> 8) & 255) / 255;
  let b = (number & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > .5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4;
    }
    h /= 6;
  }
  return `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
};

type Rgb = [number, number, number];

const hexToRgb = (hex: string): Rgb => {
  const value = hex.slice(1);
  return [0, 2, 4].map(index => Number.parseInt(value.slice(index, index + 2), 16)) as Rgb;
};

const channelLuminance = (channel: number) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

const luminance = (rgb: Rgb) =>
  0.2126 * channelLuminance(rgb[0]) +
  0.7152 * channelLuminance(rgb[1]) +
  0.0722 * channelLuminance(rgb[2]);

const contrastRatio = (first: Rgb, second: Rgb) => {
  const l1 = luminance(first);
  const l2 = luminance(second);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

const mixRgb = (first: Rgb, second: Rgb, amount: number): Rgb =>
  first.map((channel, index) => Math.round(channel * (1 - amount) + second[index] * amount)) as Rgb;

const rgbToHex = (rgb: Rgb) =>
  `#${rgb.map(channel => Math.max(0, Math.min(255, channel)).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

function contrastSafeColor(color: string, backgrounds: string[]) {
  const original = hexToRgb(color);
  const backgroundValues = backgrounds.map(hexToRgb);
  const minimumContrast = (candidate: Rgb) =>
    Math.min(...backgroundValues.map(background => contrastRatio(candidate, background)));
  if (minimumContrast(original) >= 4.5) return color;

  const black: Rgb = [0, 0, 0];
  const white: Rgb = [255, 255, 255];
  const target = minimumContrast(black) >= minimumContrast(white) ? black : white;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 18; step += 1) {
    const middle = (low + high) / 2;
    if (minimumContrast(mixRgb(original, target, middle)) >= 4.5) high = middle;
    else low = middle;
  }
  return rgbToHex(mixRgb(original, target, high));
}

export function applyTheme(theme: SiteTheme) {
  const root = document.documentElement;
  const c = theme.colors;
  const primary = contrastSafeColor(c.primary, [c.surface]);
  const secondary = contrastSafeColor(c.secondary, [c.surface]);
  const accent = contrastSafeColor(c.accent, [primary]);
  const text = contrastSafeColor(c.text, [c.background, c.surface]);
  const muted = contrastSafeColor(c.muted, [c.background, c.surface]);
  const accentText = contrastSafeColor(c.accent, [c.background, c.surface]);
  const success = contrastSafeColor(c.success, [c.surface]);
  const warning = contrastSafeColor(c.warning, [c.surface]);
  const danger = contrastSafeColor(c.danger, [c.surface]);
  const primaryForeground = contrastSafeColor(c.surface, [primary]);
  const secondaryForeground = contrastSafeColor(c.surface, [secondary]);
  const accentForeground = contrastSafeColor(primary, [accent]);
  const dangerForeground = contrastSafeColor(c.surface, [danger]);
  root.style.setProperty('--theme-primary', c.primary);
  root.style.setProperty('--theme-secondary', c.secondary);
  root.style.setProperty('--theme-accent', c.accent);
  root.style.setProperty('--theme-background', c.background);
  root.style.setProperty('--theme-surface', c.surface);
  root.style.setProperty('--theme-text', c.text);
  root.style.setProperty('--theme-border', c.border);
  root.style.setProperty('--theme-muted', c.muted);
  root.style.setProperty('--theme-accent-text', accentText);
  root.style.setProperty('--theme-success', c.success);
  root.style.setProperty('--theme-warning', c.warning);
  root.style.setProperty('--theme-danger', c.danger);

  const vars: Record<string, string> = {
    '--primary': primary, '--secondary': secondary, '--accent': accent,
    '--background': c.background, '--card': c.surface, '--popover': c.surface,
    '--foreground': text, '--card-foreground': text, '--popover-foreground': text,
    '--border': c.border, '--card-border': c.border, '--popover-border': c.border,
    '--input': c.border, '--muted-foreground': muted, '--ring': secondary,
    '--success': success, '--warning': warning, '--destructive': danger,
    '--sidebar': c.surface, '--sidebar-foreground': text, '--sidebar-border': c.border,
    '--sidebar-primary': primary, '--sidebar-primary-foreground': primaryForeground,
    '--sidebar-accent': c.background, '--sidebar-accent-foreground': contrastSafeColor(primary, [c.background]),
    '--sidebar-ring': secondary, '--primary-border': primary,
    '--secondary-border': secondary, '--accent-border': accent,
    '--destructive-border': danger, '--muted': c.background,
    '--muted-border': c.border,
  };
  Object.entries(vars).forEach(([name, color]) => root.style.setProperty(name, colorToHsl(color)));
  root.style.setProperty('--primary-foreground', colorToHsl(primaryForeground));
  root.style.setProperty('--secondary-foreground', colorToHsl(secondaryForeground));
  root.style.setProperty('--accent-foreground', colorToHsl(accentForeground));
  root.style.setProperty('--destructive-foreground', colorToHsl(dangerForeground));
}
