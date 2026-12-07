import React, { useRef, useState, useEffect } from 'react';
import { AdminLayout } from '@/components/AdminLayout';
import { useRequireAuth } from '@/hooks/useAuthGuard';
import {
  UserRole,
  useGetContent,
  useUpdateContent,
  uploadAppImage,
  uploadContentImage,
  type QualityCard,
  type JourneyStep,
  type EventCta,
  type ProductsHero,
} from '@workspace/api-client-react';
import { useAuthStore } from '@/store/useAuthStore';
import { toast } from 'sonner';
import { SoundSettings } from '@/components/admin/SoundSettings';
import { BrandAssetCropper } from '@/components/admin/BrandAssetCropper';
import { PageTextSettings } from '@/components/admin/PageTextSettings';
import { ThemeSettingsPanel } from '@/components/admin/ThemeSettingsPanel';
import { CustomerMessageSettings } from '@/components/admin/CustomerMessageSettings';
import { DeliverySettingsPanel } from '@/components/admin/DeliverySettingsPanel';
import { BusinessInfoSettings } from '@/components/admin/BusinessInfoSettings';
import {
  DEFAULT_FOOTER_BACKGROUND_SETTINGS,
  DEFAULT_SITE_IDENTITY,
  type FooterBackgroundSettings,
  type SiteIdentity,
} from '@/lib/site-identity';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Upload, Loader2, CheckCircle, ChevronDown, ChevronUp,
  Award, MapPin, CalendarDays, Image as ImageLucide, Phone, Type, Volume2,
  ArrowLeft, ChevronRight, Home, ShoppingBag, ShoppingCart, CreditCard, Palette,
  UserRound, ClipboardList, MapPinned, LogIn, Shield, BriefcaseBusiness, Bell,
  MessageSquareText, Truck, FileText,
} from 'lucide-react';

// ─── Small helper: image upload button ────────────────────────────────────────

function ImageUploadSlot({
  label,
  currentSrc,
  uploading,
  onUpload,
}: {
  label: string;
  currentSrc: string;
  uploading: boolean;
  onUpload: (file: File) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-2">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div
        className="relative rounded-xl overflow-hidden border border-border/50 bg-secondary/10 aspect-square cursor-pointer hover:border-primary/40 transition-colors duration-200"
        onClick={() => inputRef.current?.click()}
      >
        <img src={currentSrc} alt={label} className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-background/50 opacity-0 hover:opacity-100 transition-opacity duration-200 flex items-center justify-center">
          {uploading ? (
            <Loader2 className="h-6 w-6 text-primary animate-spin" />
          ) : (
            <Upload className="h-6 w-6 text-primary" />
          )}
        </div>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/jpg,image/png,image/webp"
        className="hidden"
        onChange={e => { const f = e.target.files?.[0]; if (f) onUpload(f); e.target.value = ''; }}
      />
    </div>
  );
}

// ─── Section toggle wrapper ───────────────────────────────────────────────────

function SectionCard({
  icon: Icon,
  title,
  description,
  children,
  defaultOpen = false,
}: {
  icon: React.ElementType;
  title: string;
  description: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Card className="border-border/50 bg-card mb-6">
      <CardHeader
        className="cursor-pointer select-none"
        onClick={() => setOpen(p => !p)}
        data-testid={`settings-section-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(p => !p); } }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-primary/10 flex items-center justify-center border border-primary/20">
              <Icon className="h-4 w-4 text-primary" />
            </div>
            <div>
              <CardTitle className="font-serif text-lg">{title}</CardTitle>
              <CardDescription className="text-xs mt-0.5">{description}</CardDescription>
            </div>
          </div>
          {open ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
        </div>
      </CardHeader>
      {open && <CardContent>{children}</CardContent>}
    </Card>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function AdminSettingsPage() {
  useRequireAuth([UserRole.admin]);
  const [activeView, setActiveView] = useState<string | null>(null);
  const { token } = useAuthStore();
  const { data: pageContentData } = useGetContent<Record<string, unknown>>('page_content');
  const updatePageContent = useUpdateContent<Record<string, unknown>>('page_content');
  const DEFAULT_IDENTITY: SiteIdentity = DEFAULT_SITE_IDENTITY;
  const { data: identityData } = useGetContent<SiteIdentity>('site_identity');
  const updateIdentity = useUpdateContent<SiteIdentity>('site_identity');
  const [identityDraft, setIdentityDraft] = useState<SiteIdentity>(DEFAULT_IDENTITY);
  const [identityUploading, setIdentityUploading] = useState<'logo' | 'favicon' | null>(null);
  const [identityCrop, setIdentityCrop] = useState<{ kind: 'logo' | 'favicon'; file: File } | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const faviconInputRef = useRef<HTMLInputElement>(null);
  const { data: footerBackgroundData, isLoading: footerBackgroundLoading } = useGetContent<FooterBackgroundSettings>('footer_background');
  const updateFooterBackground = useUpdateContent<FooterBackgroundSettings>('footer_background');
  const [footerBackgroundDraft, setFooterBackgroundDraft] = useState(DEFAULT_FOOTER_BACKGROUND_SETTINGS.backgroundImage);
  const [footerBackgroundUploading, setFooterBackgroundUploading] = useState(false);
  const [footerBackgroundSaving, setFooterBackgroundSaving] = useState(false);
  const footerBackgroundInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setIdentityDraft({
      logoUrl: identityData?.logoUrl || DEFAULT_IDENTITY.logoUrl,
      faviconUrl: identityData?.faviconUrl || DEFAULT_IDENTITY.faviconUrl,
      ...(identityData?.logoSourceUrl ? { logoSourceUrl: identityData.logoSourceUrl } : {}),
      ...(identityData?.faviconSourceUrl ? { faviconSourceUrl: identityData.faviconSourceUrl } : {}),
    });
  }, [identityData]);

  const handleIdentityUpload = async (kind: 'logo' | 'favicon', file?: File) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error('Choose a JPG, PNG, or WebP image.');
      return;
    }
    if (!file.size || file.size > 10 * 1024 * 1024) {
      toast.error('Image must be smaller than 10 MB.');
      return;
    }
    setIdentityCrop({ kind, file });
  };

  const handleCroppedIdentityUpload = async (
    kind: 'logo' | 'favicon',
    originalFile: File,
    processedFiles: { logo?: File; favicon: File },
  ) => {
    setIdentityUploading(kind);
    try {
      if (kind === 'logo' && !processedFiles.logo) throw new Error('The logo crop is missing. Please try again.');
      const [sourceUrl, processedUrl, logoUrl] = await Promise.all([
        uploadAppImage(originalFile, token || ''),
        uploadAppImage(processedFiles.favicon, token || ''),
        kind === 'logo' ? uploadAppImage(processedFiles.logo!, token || '') : Promise.resolve(undefined),
      ]);
      setIdentityDraft(current => kind === 'logo'
        ? {
            ...current,
            logoUrl: logoUrl!,
            faviconUrl: processedUrl,
            logoSourceUrl: sourceUrl,
          }
        : {
            ...current,
            faviconUrl: processedUrl,
            faviconSourceUrl: sourceUrl,
          });
      setIdentityCrop(null);
      toast.success(`${kind === 'logo' ? 'Logo and matching favicon' : 'Favicon'} uploaded. Save to publish.`);
    } catch (error: any) {
      toast.error(error?.message || 'Image upload failed. Your draft and saved brand assets are unchanged.');
    } finally {
      setIdentityUploading(null);
    }
  };

  const saveIdentity = async () => {
    try {
      await updateIdentity.mutateAsync({ value: identityDraft, token: token || '' });
      toast.success('Brand assets saved');
    } catch (error: any) {
      toast.error(error?.message || 'Could not save brand assets');
    }
  };

  const cancelIdentity = () => setIdentityDraft({
    logoUrl: identityData?.logoUrl || DEFAULT_IDENTITY.logoUrl,
    faviconUrl: identityData?.faviconUrl || DEFAULT_IDENTITY.faviconUrl,
    ...(identityData?.logoSourceUrl ? { logoSourceUrl: identityData.logoSourceUrl } : {}),
    ...(identityData?.faviconSourceUrl ? { faviconSourceUrl: identityData.faviconSourceUrl } : {}),
  });

  useEffect(() => {
    if (!footerBackgroundData) return;
    setFooterBackgroundDraft(footerBackgroundData?.backgroundImage || DEFAULT_FOOTER_BACKGROUND_SETTINGS.backgroundImage);
  }, [footerBackgroundData]);

  const handleFooterBackgroundUpload = async (file?: File) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error('Choose a JPG, PNG, or WebP image.');
      return;
    }
    if (!file.size || file.size > 10 * 1024 * 1024) {
      toast.error('Image must be 10 MB or smaller.');
      return;
    }

    setFooterBackgroundUploading(true);
    try {
      const url = await uploadAppImage(file, token || '');
      setFooterBackgroundDraft(url);
      toast.success('Footer image uploaded. Save to apply it.');
    } catch (error: any) {
      toast.error(error?.message || 'Image upload failed. The saved footer image is unchanged.');
    } finally {
      setFooterBackgroundUploading(false);
    }
  };

  const saveFooterBackground = async () => {
    setFooterBackgroundSaving(true);
    try {
      await updateFooterBackground.mutateAsync({
        value: { backgroundImage: footerBackgroundDraft },
        token: token || '',
      });
      toast.success(footerBackgroundDraft ? 'Footer background saved.' : 'Footer restored to its default background.');
    } catch (error: any) {
      toast.error(error?.message || 'Could not save the footer background.');
    } finally {
      setFooterBackgroundSaving(false);
    }
  };

  const cancelFooterBackground = () => {
    setFooterBackgroundDraft(footerBackgroundData?.backgroundImage || DEFAULT_FOOTER_BACKGROUND_SETTINGS.backgroundImage);
  };

  // ── Hero banner state ──
  const [heroUploading, setHeroUploading] = useState(false);
  const [heroPreview, setHeroPreview] = useState('/images/hero.jpg');
  const heroInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const savedImage = pageContentData?.homeHeroImage;
    if (typeof savedImage === 'string' && savedImage) setHeroPreview(savedImage);
  }, [pageContentData]);

  const handleHeroUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setHeroUploading(true);
    try {
      const url = await uploadAppImage(file, token || '');
      await updatePageContent.mutateAsync({
        value: { ...(pageContentData ?? {}), homeHeroImage: url },
        token: token || '',
      });
      setHeroPreview(url);
      toast.success('Hero image updated!', { duration: 4000 });
    } catch (err: any) {
      toast.error(err.message || 'Upload failed');
    } finally {
      setHeroUploading(false);
    }
  };

  const handleHeroReset = async () => {
    const next = { ...(pageContentData ?? {}), homeHeroImage: '' };
    try {
      await updatePageContent.mutateAsync({ value: next, token: token || '' });
      setHeroPreview('/images/hero.jpg');
      toast.success('Home hero image restored');
    } catch (err: any) {
      toast.error(err.message || 'Could not restore the default image');
    }
  };

  // ── Royal Standard state ──
  const { data: rsData } = useGetContent<QualityCard[]>('royal_standard');
  const updateRS = useUpdateContent<QualityCard[]>('royal_standard');
  const [rsCards, setRsCards] = useState<QualityCard[]>([]);
  const [rsImgUploading, setRsImgUploading] = useState<boolean[]>([false, false, false, false]);
  const [rsSaving, setRsSaving] = useState(false);

  useEffect(() => { if (rsData) setRsCards(rsData); }, [rsData]);

  const handleRsFieldChange = (idx: number, field: keyof QualityCard, val: string) => {
    setRsCards(prev => prev.map((c, i) => i === idx ? { ...c, [field]: val } : c));
  };

  const handleRsImageUpload = async (idx: number, file: File) => {
    setRsImgUploading(prev => prev.map((v, i) => i === idx ? true : v));
    try {
      const url = await uploadContentImage('royal_standard', idx, file, token || '');
      setRsCards(prev => prev.map((c, i) => i === idx ? { ...c, image: `${url}?t=${Date.now()}` } : c));
      toast.success('Image updated!');
    } catch (err: any) {
      toast.error(err.message || 'Image upload failed');
    } finally {
      setRsImgUploading(prev => prev.map((v, i) => i === idx ? false : v));
    }
  };

  const handleRsSave = async () => {
    setRsSaving(true);
    try {
      await updateRS.mutateAsync({ value: rsCards, token: token || '' });
      toast.success('Royal Standard section saved!');
    } catch (err: any) {
      toast.error(err.message || 'Save failed');
    } finally {
      setRsSaving(false);
    }
  };

  // ── Journey Steps state ──
  const { data: jsData } = useGetContent<JourneyStep[]>('journey_steps');
  const updateJS = useUpdateContent<JourneyStep[]>('journey_steps');
  const [jsSteps, setJsSteps] = useState<JourneyStep[]>([]);
  const [jsImgUploading, setJsImgUploading] = useState<boolean[]>([false, false, false]);
  const [jsSaving, setJsSaving] = useState(false);

  useEffect(() => { if (jsData) setJsSteps(jsData); }, [jsData]);

  const handleJsFieldChange = (idx: number, field: keyof JourneyStep, val: string) => {
    setJsSteps(prev => prev.map((s, i) => i === idx ? { ...s, [field]: val } : s));
  };

  const handleJsImageUpload = async (idx: number, file: File) => {
    setJsImgUploading(prev => prev.map((v, i) => i === idx ? true : v));
    try {
      const url = await uploadContentImage('journey_steps', idx, file, token || '');
      setJsSteps(prev => prev.map((s, i) => i === idx ? { ...s, image: `${url}?t=${Date.now()}` } : s));
      toast.success('Image updated!');
    } catch (err: any) {
      toast.error(err.message || 'Image upload failed');
    } finally {
      setJsImgUploading(prev => prev.map((v, i) => i === idx ? false : v));
    }
  };

  const handleJsSave = async () => {
    setJsSaving(true);
    try {
      await updateJS.mutateAsync({ value: jsSteps, token: token || '' });
      toast.success('Journey section saved!');
    } catch (err: any) {
      toast.error(err.message || 'Save failed');
    } finally {
      setJsSaving(false);
    }
  };

  // ── Event CTA state ──
  const { data: ctaData } = useGetContent<EventCta>('event_cta');
  const updateCta = useUpdateContent<EventCta>('event_cta');
  const [ctaForm, setCtaForm] = useState<EventCta>({ phone: '919908998659', backgroundImage: '/images/event-hero.png' });
  const [ctaImgUploading, setCtaImgUploading] = useState(false);
  const [ctaSaving, setCtaSaving] = useState(false);

  useEffect(() => { if (ctaData) setCtaForm(ctaData); }, [ctaData]);

  const handleCtaImageUpload = async (file: File) => {
    setCtaImgUploading(true);
    try {
      const url = await uploadContentImage('event_cta', 0, file, token || '');
      setCtaForm(prev => ({ ...prev, backgroundImage: `${url}?t=${Date.now()}` }));
      toast.success('Background image updated!');
    } catch (err: any) {
      toast.error(err.message || 'Image upload failed');
    } finally {
      setCtaImgUploading(false);
    }
  };

  const handleCtaSave = async () => {
    setCtaSaving(true);
    try {
      await updateCta.mutateAsync({ value: ctaForm, token: token || '' });
      toast.success('Event CTA section saved!');
    } catch (err: any) {
      toast.error(err.message || 'Save failed');
    } finally {
      setCtaSaving(false);
    }
  };

  // ── Products Hero state ──
  const { data: phData } = useGetContent<ProductsHero>('products_hero');
  const updatePH = useUpdateContent<ProductsHero>('products_hero');
  const [phBg, setPhBg] = useState('/images/products-hero.png');
  const [phImgUploading, setPhImgUploading] = useState(false);

  useEffect(() => { if (phData) setPhBg(phData.backgroundImage); }, [phData]);

  const handlePhImageUpload = async (file: File) => {
    setPhImgUploading(true);
    try {
      const url = await uploadContentImage('products_hero', 0, file, token || '');
      const newUrl = `${url}?t=${Date.now()}`;
      setPhBg(newUrl);
      await updatePH.mutateAsync({ value: { backgroundImage: url }, token: token || '' });
      toast.success('Products hero image updated!');
    } catch (err: any) {
      toast.error(err.message || 'Upload failed');
    } finally {
      setPhImgUploading(false);
    }
  };

  const savedFooterBackground = footerBackgroundData?.backgroundImage || '';
  const footerBackgroundHasChanges = footerBackgroundDraft !== savedFooterBackground;

  return (
    <AdminLayout>
      <div className="p-4 sm:p-6 lg:p-8 max-w-5xl">
        <div className="mb-7">
          {activeView && (
            <button type="button" onClick={() => setActiveView(activeView === 'admin-directory' || activeView === 'executive-directory' ? null : activeView.startsWith('admin:') ? 'admin-directory' : activeView.startsWith('executive:') ? 'executive-directory' : null)}
              className="inline-flex items-center gap-2 text-sm text-primary hover:text-primary/80 mb-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-md"
              data-testid="button-settings-back">
              <ArrowLeft className="h-4 w-4" /> {activeView.startsWith('admin:') ? 'Admin Portal' : activeView.startsWith('executive:') ? 'Executive Portal' : 'All settings'}
            </button>
          )}
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-primary mb-2">Royal Sea Foods · Control room</p>
              <h1 className="font-serif text-3xl sm:text-4xl font-bold mb-1">Site Settings</h1>
              <p className="text-muted-foreground text-sm">{activeView ? 'Edit one page at a time. Changes remain within their own portal.' : 'Choose a storefront page or portal to manage its content.'}</p>
            </div>
            {activeView && <span className="hidden sm:inline-flex items-center gap-2 text-xs text-muted-foreground border border-border/60 rounded-full px-3 py-2"><span className="h-1.5 w-1.5 rounded-full bg-primary" /> Page-specific settings</span>}
          </div>
          {activeView && <nav aria-label="Settings breadcrumb" className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
            <button type="button" className="hover:text-primary" onClick={() => setActiveView(null)} data-testid="link-settings-root">Settings directory</button>
            <ChevronRight className="h-3 w-3" />
            <span className="text-foreground">{activeView === 'site_identity' ? 'Site Identity' : activeView === 'home' ? 'Home Page' : activeView === 'products' ? 'Products' : activeView === 'admin-directory' ? 'Admin Portal' : activeView === 'executive-directory' ? 'Executive Portal' : activeView === 'notifications' ? 'Notification Settings' : activeView === 'messages' ? 'Messages & Customer Communication' : activeView === 'delivery' ? 'Delivery Hub & Pricing' : activeView === 'business_info' ? 'Business Contact & Policies' : activeView.replace('admin:', '').replace('executive:', '')}</span>
          </nav>}
        </div>

        {!activeView && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3" data-testid="settings-directory">
            {[
              { id: 'site_identity', label: 'Site Identity', note: 'Logo, favicon, footer background and shared theme', icon: ImageLucide },
              { id: 'home', label: 'Home Page', note: 'Hero, sections, event CTA & Shop Premium image', icon: Home },
              { id: 'products', label: 'Products', note: 'Product catalog and page copy', icon: ShoppingBag },
              { id: 'cart', label: 'Cart', note: 'Cart page content', icon: ShoppingCart },
              { id: 'checkout', label: 'Checkout', note: 'Checkout page content', icon: CreditCard },
              { id: 'account', label: 'Account', note: 'Customer profile page', icon: UserRound },
              { id: 'orders', label: 'Orders', note: 'Order history page', icon: ClipboardList },
              { id: 'tracking', label: 'Order Tracking', note: 'Delivery progress page', icon: MapPinned },
              { id: 'customer-login', label: 'Customer Sign-in', note: 'Customer access page', icon: LogIn },
              { id: 'admin-directory', label: 'Admin Portal', note: 'Choose an admin page to edit', icon: Shield },
              { id: 'executive-directory', label: 'Executive Portal', note: 'Choose an executive page to edit', icon: BriefcaseBusiness },
              { id: 'notifications', label: 'Notification Settings', note: 'Role-based sound controls', icon: Bell },
              { id: 'messages', label: 'Messages & Customer Communication', note: 'Manage checkout, order, delivery and coupon messages', icon: MessageSquareText },
              { id: 'delivery', label: 'Delivery Hub & Pricing', note: 'Manage hub location, km-to-km fare slabs and delivery radius', icon: Truck },
              { id: 'business_info', label: 'Business Contact & Policies', note: 'Edit support phone numbers, email, address and refund policy terms', icon: FileText },
            ].map(item => {
              const Icon = item.icon;
              return <button type="button" key={item.id} onClick={() => setActiveView(item.id)}
                data-testid={`settings-card-${item.id}`}
                className="group min-h-[108px] text-left rounded-xl border border-border/60 bg-card/70 p-4 flex items-center gap-4 transition-colors hover:border-primary/50 hover:bg-primary/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <span className="h-11 w-11 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0"><Icon className="h-5 w-5 text-primary" /></span>
                <span className="min-w-0 flex-1"><span className="block font-serif text-lg font-semibold">{item.label}</span><span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{item.note}</span></span>
                <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-1 group-hover:text-primary" />
              </button>;
            })}
          </div>
        )}

        {activeView === 'site_identity' && (
          <>
            <SectionCard icon={ImageLucide} title="Brand Assets" description="Preview and update the logo and browser favicon used by the site." defaultOpen>
              <div className="grid gap-5 sm:grid-cols-2">
                {([
                  { kind: 'logo' as const, label: 'Site logo', value: identityDraft.logoUrl, saved: identityData?.logoUrl || DEFAULT_IDENTITY.logoUrl, inputRef: logoInputRef, fallback: DEFAULT_IDENTITY.logoUrl },
                  { kind: 'favicon' as const, label: 'Site favicon', value: identityDraft.faviconUrl, saved: identityData?.faviconUrl || DEFAULT_IDENTITY.faviconUrl, inputRef: faviconInputRef, fallback: DEFAULT_IDENTITY.faviconUrl },
                ]).map(asset => (
                  <div key={asset.kind} className="rounded-xl border border-border/70 bg-background/70 p-4">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-foreground">{asset.label}</p>
                        <p className="text-xs text-muted-foreground">Current preview · upload to stage a replacement</p>
                      </div>
                      <span className="rounded-full bg-secondary/10 px-2.5 py-1 text-[11px] font-medium text-secondary">
                        {asset.value === asset.saved ? 'Saved' : 'Pending replacement'}
                      </span>
                    </div>
                    <div className="mb-4 grid grid-cols-2 gap-2">
                      <div className="min-w-0">
                        <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">Saved</p>
                        <div className={`flex h-28 items-center justify-center overflow-hidden rounded-lg border border-border/60 bg-card p-3`}>
                          <img src={asset.saved} alt={`${asset.label} saved preview`} onError={event => { event.currentTarget.src = asset.fallback; }} className={asset.kind === 'favicon' ? 'h-12 w-12 object-contain' : 'h-full w-full object-contain'} />
                        </div>
                      </div>
                      <div className="min-w-0">
                        <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">Pending</p>
                        <div className={`flex h-28 items-center justify-center overflow-hidden rounded-lg border ${asset.value !== asset.saved ? 'border-accent/60 bg-accent/5' : 'border-dashed border-border/60 bg-background'} p-3`}>
                          {asset.value !== asset.saved ? (
                            <img src={asset.value} alt={`${asset.label} pending preview`} onError={event => { event.currentTarget.src = asset.fallback; }} className={asset.kind === 'favicon' ? 'h-12 w-12 object-contain' : 'h-full w-full object-contain'} />
                          ) : <span className="px-2 text-center text-[11px] leading-relaxed text-muted-foreground">Upload an image to preview changes</span>}
                        </div>
                      </div>
                    </div>
                    <input
                      ref={asset.inputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      data-testid={`input-brand-${asset.kind}`}
                      onChange={event => { void handleIdentityUpload(asset.kind, event.target.files?.[0]); event.currentTarget.value = ''; }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      className="gap-2"
                      disabled={identityUploading !== null}
                      onClick={() => asset.inputRef.current?.click()}
                      data-testid={`button-upload-brand-${asset.kind}`}
                    >
                      {identityUploading === asset.kind ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                      {identityUploading === asset.kind ? 'Uploading…' : `Upload ${asset.kind}`}
                    </Button>
                  </div>
                ))}
              </div>
              <p className="mt-4 text-xs leading-relaxed text-muted-foreground">Accepted formats: JPG, PNG, WebP · Maximum size: 10 MB. Uploaded files are only published after you save.</p>
              <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-border/60 pt-4">
                <Button type="button" variant="outline" onClick={cancelIdentity} disabled={updateIdentity.isPending || identityUploading !== null}>Cancel</Button>
                <Button type="button" onClick={() => void saveIdentity()} disabled={updateIdentity.isPending || identityUploading !== null} className="gap-2" data-testid="button-save-site-identity">
                  {updateIdentity.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                  {updateIdentity.isPending ? 'Saving…' : 'Save brand assets'}
                </Button>
              </div>
            </SectionCard>
            {identityCrop && (
              <BrandAssetCropper
                file={identityCrop.file}
                kind={identityCrop.kind}
                busy={identityUploading !== null}
                onCancel={() => { if (!identityUploading) setIdentityCrop(null); }}
                onSave={files => void handleCroppedIdentityUpload(identityCrop.kind, identityCrop.file, files)}
              />
            )}
            <SectionCard
              icon={ImageLucide}
              title="Footer Background"
              description="Upload a background image for the public website footer."
              defaultOpen
            >
              <div className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  {[
                    { title: 'Saved footer background', image: savedFooterBackground, emptyLabel: 'Default light background' },
                    { title: 'Pending preview', image: footerBackgroundDraft, emptyLabel: 'Default light background' },
                  ].map(preview => (
                    <div key={preview.title} className="min-w-0 rounded-xl border border-border/60 bg-background/60 p-3">
                      <p className="mb-2 text-xs font-medium text-muted-foreground">{preview.title}</p>
                      <div className="relative h-32 overflow-hidden rounded-lg border border-border/50 bg-background">
                        {preview.image ? (
                          <img src={preview.image} alt={preview.title} className="h-full w-full object-cover" />
                        ) : (
                          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                            {preview.emptyLabel}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <input
                  ref={footerBackgroundInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  data-testid="input-footer-background"
                  onChange={event => {
                    const file = event.target.files?.[0];
                    event.currentTarget.value = '';
                    if (file) void handleFooterBackgroundUpload(file);
                  }}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    className="gap-2"
                    disabled={footerBackgroundLoading || footerBackgroundUploading || footerBackgroundSaving}
                    onClick={() => footerBackgroundInputRef.current?.click()}
                    data-testid="button-upload-footer-background"
                  >
                    {footerBackgroundUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                    {footerBackgroundUploading ? 'Uploading…' : 'Upload Footer Background'}
                  </Button>
                  <span className="text-xs text-muted-foreground">JPG, PNG, WebP · Max 10 MB</span>
                  {footerBackgroundDraft && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="text-muted-foreground"
                      disabled={footerBackgroundLoading || footerBackgroundUploading || footerBackgroundSaving}
                      onClick={() => setFooterBackgroundDraft('')}
                    >
                      Restore default
                    </Button>
                  )}
                </div>

                <div className="flex flex-wrap justify-end gap-2 border-t border-border/60 pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={cancelFooterBackground}
                    disabled={!footerBackgroundHasChanges || footerBackgroundLoading || footerBackgroundUploading || footerBackgroundSaving}
                    data-testid="button-cancel-footer-background"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    onClick={() => void saveFooterBackground()}
                    disabled={!footerBackgroundHasChanges || footerBackgroundLoading || footerBackgroundUploading || footerBackgroundSaving}
                    className="gap-2"
                    data-testid="button-save-footer-background"
                  >
                    {footerBackgroundSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                    {footerBackgroundSaving ? 'Saving…' : 'Save Footer Background'}
                  </Button>
                </div>
              </div>
            </SectionCard>
            <SectionCard icon={Palette} title="Shared Theme" description="Preview and manage the existing portal palette." defaultOpen>
              <ThemeSettingsPanel />
            </SectionCard>
          </>
        )}

        {(activeView === 'admin-directory' || activeView === 'executive-directory') && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" data-testid="portal-settings-directory">
            {(activeView === 'admin-directory' ? [
              ['admin:Sign-in', 'Sign-in', 'Login screen copy and background'],
              ['admin:Dashboard', 'Dashboard', 'Admin overview page'],
              ['admin:Orders', 'Orders', 'Order management page'],
              ['admin:Order Detail', 'Order Detail', 'Individual order view'],
              ['admin:Products', 'Products', 'Inventory page'],
              ['admin:Executives', 'Executives', 'Field team page'],
              ['admin:Time Slots', 'Time Slots', 'Delivery capacity page'],
              ['admin:Reports', 'Reports', 'Daily intelligence page'],
            ] : [
              ['executive:Sign-in', 'Sign-in', 'Executive login screen'],
              ['executive:Dashboard', 'Dashboard', 'Field portal overview'],
              ['executive:Delivery Detail', 'Delivery Detail', 'Individual delivery view'],
            ]).map(([id, label, note]) => <button type="button" key={id} onClick={() => setActiveView(id)} data-testid={`settings-card-${id.replace(':', '-')}`}
              className="group rounded-xl border border-border/60 bg-card/70 p-4 text-left flex items-center gap-4 hover:border-primary/50 hover:bg-primary/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <span className="h-10 w-10 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center text-primary"><Type className="h-4 w-4" /></span>
              <span className="flex-1"><span className="block font-serif text-lg font-semibold">{label}</span><span className="text-xs text-muted-foreground">{note}</span></span><ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-primary" />
            </button>)}
          </div>
        )}

        {activeView === 'home' && (
          <>

        <SectionCard icon={Type} title="Home Hero" description="Hero image and all headline copy shown at the top of the home page." defaultOpen>
          <PageTextSettings groups={['Home Hero']} excludeKeys={['homeHeroImage']} hideGroupTitles />
          <div className="space-y-4 mt-5 pt-5 border-t border-border/50">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><Label className="text-sm font-medium">Home hero image</Label><p className="text-xs text-muted-foreground mt-1">Full-width image · Recommended 1920 × 800 px</p></div>
              {heroPreview !== '/images/hero.jpg' && <Button type="button" size="sm" variant="ghost" onClick={() => void handleHeroReset()} disabled={updatePageContent.isPending} data-testid="button-reset-homeHeroImage">Restore default</Button>}
            </div>
            <div className="relative w-full aspect-[21/9] rounded-xl overflow-hidden border border-border/50 bg-secondary/20">
              <img key={heroPreview} src={heroPreview} alt="Current hero" data-testid="preview-content-homeHeroImage" className="w-full h-full object-cover" />
              <div className="home-hero-image-overlay pointer-events-none absolute inset-0" />
              <div className="absolute bottom-3 left-3">
                <span className="text-xs bg-background/80 backdrop-blur px-2 py-1 rounded-md text-muted-foreground">
                  Current hero image
                </span>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <Button variant="outline" className="gap-2 border-primary/30 text-primary hover:bg-primary/10"
                disabled={heroUploading} onClick={() => heroInputRef.current?.click()} data-testid="button-upload-homeHeroImage">
                {heroUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {heroUploading ? 'Uploading…' : 'Upload Hero Image'}
              </Button>
              <p className="text-xs text-muted-foreground">JPG, PNG, WebP · Max 10 MB</p>
            </div>
            <input ref={heroInputRef} type="file" accept="image/jpeg,image/jpg,image/png,image/webp"
              className="hidden" onChange={handleHeroUpload} data-testid="input-upload-homeHeroImage" />
          </div>
        </SectionCard>
        <SectionCard icon={Type} title="Home Products" description="Copy and imagery for the home page product showcase.">
          <PageTextSettings groups={['Home Products']} hideGroupTitles />
        </SectionCard>

        {/* ── Royal Standard Section ── */}
        <SectionCard
          icon={Award}
          title="Royal Standard Section"
          description="Edit the 4 quality cards shown on the home page."
        >
          <div className="space-y-8 pt-2">
            {rsCards.map((card, i) => (
              <div key={i} className="p-4 rounded-xl border border-border/40 bg-background/50 space-y-4">
                <p className="text-xs font-bold uppercase tracking-widest text-primary">Card {i + 1}</p>
                <div className="grid grid-cols-1 md:grid-cols-[160px_1fr] gap-4">
                  <ImageUploadSlot
                    label="Card Image"
                    currentSrc={card.image}
                    uploading={rsImgUploading[i]}
                    onUpload={file => handleRsImageUpload(i, file)}
                  />
                  <div className="space-y-3">
                    <div>
                      <Label className="text-xs text-muted-foreground mb-1 block">Title</Label>
                      <Input value={card.title} onChange={e => handleRsFieldChange(i, 'title', e.target.value)}
                        className="bg-background/50 border-primary/20 focus:border-primary/50" />
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground mb-1 block">Short Description (card)</Label>
                      <Textarea value={card.desc} rows={2} onChange={e => handleRsFieldChange(i, 'desc', e.target.value)}
                        className="bg-background/50 border-primary/20 focus:border-primary/50 resize-none text-sm" />
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground mb-1 block">Full Detail (popup modal)</Label>
                      <Textarea value={card.detail} rows={3} onChange={e => handleRsFieldChange(i, 'detail', e.target.value)}
                        className="bg-background/50 border-primary/20 focus:border-primary/50 resize-none text-sm" />
                    </div>
                  </div>
                </div>
              </div>
            ))}

            <Button onClick={handleRsSave} disabled={rsSaving || rsCards.length === 0}
              className="gap-2 rounded-full shadow-md shadow-primary/20">
              {rsSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
              {rsSaving ? 'Saving…' : 'Save Royal Standard'}
            </Button>
          </div>
        </SectionCard>

        {/* ── Journey Steps Section ── */}
        <SectionCard
          icon={MapPin}
          title="Journey to Your Table"
          description="Edit the 3 steps shown in the 'How It Works' section."
        >
          <div className="space-y-8 pt-2">
            {jsSteps.map((step, i) => (
              <div key={i} className="p-4 rounded-xl border border-border/40 bg-background/50 space-y-4">
                <p className="text-xs font-bold uppercase tracking-widest text-primary">Step {i + 1}</p>
                <div className="grid grid-cols-1 md:grid-cols-[160px_1fr] gap-4">
                  <ImageUploadSlot
                    label="Step Image"
                    currentSrc={step.image}
                    uploading={jsImgUploading[i]}
                    onUpload={file => handleJsImageUpload(i, file)}
                  />
                  <div className="space-y-3">
                    <div>
                      <Label className="text-xs text-muted-foreground mb-1 block">Title</Label>
                      <Input value={step.title} onChange={e => handleJsFieldChange(i, 'title', e.target.value)}
                        className="bg-background/50 border-primary/20 focus:border-primary/50" />
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground mb-1 block">Short Description (card)</Label>
                      <Textarea value={step.desc} rows={2} onChange={e => handleJsFieldChange(i, 'desc', e.target.value)}
                        className="bg-background/50 border-primary/20 focus:border-primary/50 resize-none text-sm" />
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground mb-1 block">Full Detail (popup modal)</Label>
                      <Textarea value={step.detail} rows={3} onChange={e => handleJsFieldChange(i, 'detail', e.target.value)}
                        className="bg-background/50 border-primary/20 focus:border-primary/50 resize-none text-sm" />
                    </div>
                  </div>
                </div>
              </div>
            ))}

            <Button onClick={handleJsSave} disabled={jsSaving || jsSteps.length === 0}
              className="gap-2 rounded-full shadow-md shadow-primary/20">
              {jsSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
              {jsSaving ? 'Saving…' : 'Save Journey Section'}
            </Button>
          </div>
        </SectionCard>

        {/* ── Hosting an Event CTA ── */}
        <SectionCard
          icon={CalendarDays}
          title="Hosting an Event CTA"
          description="Background image and contact number shown on the event section."
        >
          <PageTextSettings groups={['Hosting an Event']} />
          <div className="space-y-6 pt-2">
            {/* Background image */}
            <div>
              <Label className="text-xs text-muted-foreground mb-2 block">Background Image</Label>
              <div className="relative w-full aspect-[16/7] rounded-xl overflow-hidden border border-border/50 bg-secondary/20 mb-3">
                <img src={ctaForm.backgroundImage} alt="Event CTA background" className="w-full h-full object-cover" />
                <div className="home-hero-image-overlay pointer-events-none absolute inset-0" />
              </div>
              <Button variant="outline" className="gap-2 border-primary/30 text-primary hover:bg-primary/10"
                disabled={ctaImgUploading} onClick={() => { const i = document.createElement('input'); i.type='file'; i.accept='image/*'; i.onchange=(e:any) => handleCtaImageUpload(e.target.files[0]); i.click(); }}>
                {ctaImgUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {ctaImgUploading ? 'Uploading…' : 'Change Background'}
              </Button>
            </div>

            {/* Phone number */}
            <div className="max-w-sm">
              <Label className="text-xs text-muted-foreground mb-1 block flex items-center gap-1.5">
                <Phone className="h-3 w-3" /> WhatsApp / Call Number (digits only, with country code)
              </Label>
              <Input
                value={ctaForm.phone}
                onChange={e => setCtaForm(prev => ({ ...prev, phone: e.target.value.replace(/\D/g, '') }))}
                placeholder="919908998659"
                className="bg-background/50 border-primary/20 focus:border-primary/50 font-mono"
              />
              <p className="text-[11px] text-muted-foreground mt-1.5">
                Example: 919908998659 (91 = India country code, then 10-digit number)
              </p>
            </div>

            <Button onClick={handleCtaSave} disabled={ctaSaving}
              className="gap-2 rounded-full shadow-md shadow-primary/20">
              {ctaSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
              {ctaSaving ? 'Saving…' : 'Save Event CTA'}
            </Button>
          </div>
        </SectionCard>

        <SectionCard
          icon={ImageLucide}
          title="Shop Premium Hero Image"
          description="Change the background image shown at the top of the Shop Premium page."
        >
          <div className="space-y-4 pt-2">
            <div className="relative w-full aspect-[21/9] rounded-xl overflow-hidden border border-border/50 bg-secondary/20">
              <img src={phBg} alt="Shop Premium page hero" className="w-full h-full object-cover" />
              <div className="products-hero-image-overlay pointer-events-none absolute inset-0" />
              <div className="absolute bottom-3 left-3">
                <span className="text-xs bg-background/80 backdrop-blur px-2 py-1 rounded-md text-muted-foreground">
                  Current Shop Premium image
                </span>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <Button
                variant="outline"
                className="gap-2 border-primary/30 text-primary hover:bg-primary/10"
                disabled={phImgUploading}
                onClick={() => {
                  const input = document.createElement('input');
                  input.type = 'file';
                  input.accept = 'image/jpeg,image/jpg,image/png,image/webp';
                  input.onchange = (event: any) => {
                    const file = event.target.files?.[0] as File | undefined;
                    if (file) void handlePhImageUpload(file);
                  };
                  input.click();
                }}
              >
                {phImgUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {phImgUploading ? 'Uploading…' : 'Upload Shop Premium Image'}
              </Button>
              <p className="text-xs text-muted-foreground">JPG, PNG, WebP · Max 10 MB</p>
            </div>
          </div>
        </SectionCard>
          </>
        )}

        {activeView === 'products' && (
          <>
          <PageTextSettings groups={['Products']} />
          </>
        )}

        {/* ── Info card ── */}
        {activeView === 'home' && (
        <Card className="border-border/50 bg-card/50">
          <CardContent className="pt-6 flex items-start gap-4">
            <CheckCircle className="h-5 w-5 text-green-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium mb-1">How changes take effect</p>
              <p className="text-sm text-muted-foreground">
                Text changes are saved when you click "Save". Image uploads take effect immediately — no save button needed.
                Changes are reflected on the live site within seconds.
              </p>
            </div>
          </CardContent>
        </Card>
        )}

        {['cart', 'checkout', 'account', 'orders', 'tracking', 'customer-login'].includes(activeView ?? '') && (
          <PageTextSettings groups={[({
            cart: 'Cart',
            checkout: 'Checkout',
            account: 'Account',
            orders: 'Orders',
            tracking: 'Order tracking',
            'customer-login': 'Customer login',
          } as Record<string, string>)[activeView ?? '']]} />
        )}
        {(activeView?.startsWith('admin:') || activeView?.startsWith('executive:')) && (
          <PageTextSettings groups={[`${activeView.startsWith('admin:') ? 'Admin' : 'Executive'} · ${activeView.split(':')[1]}`]} />
        )}
        {activeView === 'notifications' && (
          <SectionCard defaultOpen icon={Volume2} title="Notification Sounds" description="Sound played per role and event.">
            <SoundSettings />
          </SectionCard>
        )}
        {activeView === 'messages' && (
          <SectionCard defaultOpen icon={MessageSquareText} title="Messages & Customer Communication" description="Edit customer-facing copy and preview each message. Inactive or blank messages use their built-in default.">
            <CustomerMessageSettings />
          </SectionCard>
        )}
        {activeView === 'delivery' && (
          <SectionCard defaultOpen icon={Truck} title="Delivery Hub & Pricing" description="Set your dispatch hub pin, progressive km fare slabs, and maximum delivery radius.">
            <DeliverySettingsPanel />
          </SectionCard>
        )}
        {activeView === 'business_info' && (
          <SectionCard defaultOpen icon={FileText} title="Business Contact & Legal Details" description="Manage your public business address, support phone numbers, support email, and refund terms shown on Terms, Privacy, Refund, Shipping, and Contact pages.">
            <BusinessInfoSettings />
          </SectionCard>
        )}
      </div>
    </AdminLayout>
  );
}
