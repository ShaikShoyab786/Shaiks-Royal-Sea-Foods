import { usePageContentState } from '@/lib/pageContent';
import React, { useRef, useState, useEffect } from 'react';
import { Navbar } from '@/components/Navbar';
import { Link, useLocation } from 'wouter';
import { ArrowRight, ShieldCheck, Snowflake, Truck, Droplets, Star, Package, Phone, MessageCircle, Info, CalendarClock, Flame, Sparkles, TicketPercent } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { getGetPublicLiveStockQueryKey, useListProducts, useListTimeslots, useGetContent, useGetPublicLiveStock, type EventCta } from '@workspace/api-client-react';
import { RoyalStandardSection } from '@/components/RoyalStandardSection';
import { JourneySection } from '@/components/JourneySection';
import { useSiteIdentity, type FooterBackgroundSettings } from '@/lib/site-identity';
import { getPacks, useCartStore } from '@/store/useCartStore';
import { formatRupees, getPackPricing } from '@/lib/productPricing';
import { resolveCustomerMessage, type CustomerMessageCatalog } from '@/lib/customerMessages';
import { formatAdvanceCouponSummary, getPackStockStatus } from '@/lib/liveStockUi';
import { AdvanceBookingDateModal, HeroLiveStockCard } from '@/components/customer/HeroLiveStockWidget';
import { toast } from 'sonner';

export default function LandingPage() {
  const { t, isLoading: isPageContentLoading } = usePageContentState();
  const customHeroImage = t('homeHeroImage');
  const heroImageSrc = customHeroImage || (isPageContentLoading ? '' : '/images/hero.jpg');
  const siteIdentity = useSiteIdentity();
  const [, navigate] = useLocation();
  const { preferredDeliveryDate, setPreferredDeliveryDate } = useCartStore();
  const [advanceModalOpen, setAdvanceModalOpen] = useState(false);
  const { data: products } = useListProducts();
  const { data: timeslots } = useListTimeslots();
  const { data: liveStock } = useGetPublicLiveStock({
    query: {
      queryKey: getGetPublicLiveStockQueryKey(),
      refetchInterval: 10_000,
    },
  });
  const { data: customerMessages } = useGetContent<CustomerMessageCatalog>('customer_messages');
  const { data: eventCta } = useGetContent<EventCta>('event_cta');
  const { data: footerBackground } = useGetContent<FooterBackgroundSettings>('footer_background');
  const footerBackgroundUrl = footerBackground?.backgroundImage ?? '';
  const [loadedFooterBackgroundUrl, setLoadedFooterBackgroundUrl] = useState<string | null>(null);
  const isFooterBackgroundLoaded = Boolean(
    footerBackgroundUrl && loadedFooterBackgroundUrl === footerBackgroundUrl,
  );
  const ctaRef = useRef<HTMLElement>(null);
  const [ctaVisible, setCtaVisible] = useState(false);

  useEffect(() => {
    const el = ctaRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) { setCtaVisible(true); obs.disconnect(); } },
      { threshold: 0.1 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      {/* ── HERO ── */}
      <section className="relative w-full overflow-hidden bg-background">
        {/* Background image with overlay */}
        <div className="absolute inset-0 z-0">
          {heroImageSrc && (
            <img
              src={heroImageSrc}
              alt="Premium Seafood"
              className="w-full h-full object-cover object-center"
            />
          )}
          <div className="home-hero-image-overlay absolute inset-0" />
        </div>

        {/* Hero content — balanced 2-column desktop + compact mobile flow */}
        <div className="relative z-10 container mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-0 lg:pt-14 lg:pb-0">
          <div className={`grid grid-cols-1 gap-8 items-center ${liveStock?.settings.enabled ? 'lg:grid-cols-12 lg:gap-10' : ''}`}>
          <div className={`max-w-xl space-y-5 ${liveStock?.settings.enabled ? 'lg:col-span-7' : ''}`}>
            {/* Brand badge + Live Catch pill */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="hero-brand-badge inline-flex items-center gap-2 px-3 py-1 rounded-full border backdrop-blur-sm">
                <Star className="h-3 w-3" />
                <span className="text-xs font-semibold tracking-widest uppercase">{t('homeBadge')}</span>
              </div>
              {liveStock?.settings.enabled && (
                <button
                  type="button"
                  onClick={() => {
                    if (liveStock.settings.advanceBookingEnabled) setAdvanceModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 backdrop-blur-sm transition hover:bg-emerald-500/25"
                  data-testid="hero-top-live-pill"
                >
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                  </span>
                  Live Catch · {liveStock.items
                    .filter((i) => i.trackStock)
                    .reduce((sum, i) => sum + (i.todayRemaining ?? 0), 0)} Packs Left
                </button>
              )}
            </div>

            {/* Headline */}
            <h1 className="font-serif text-5xl sm:text-6xl font-bold leading-[1.05] text-foreground">
              {t('homeTitleLine1')}<br />
              <span className="hero-gold-line">{t('homeTitleLine2')}</span>
            </h1>

            {/* Gold ornament line */}
            <div className="flex items-center gap-3">
              <div className="h-px w-8 bg-primary/60" />
              <span className="text-primary/80 text-sm font-medium italic tracking-wide">{t('homeTagline')}</span>
              <div className="h-px w-8 bg-primary/60" />
            </div>

            <p className="text-base text-muted-foreground font-light leading-relaxed">
              {t('homeIntro')}
            </p>

            {/* Mini feature badges */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {[
                { icon: ShieldCheck, label: 'Premium Quality' },
                { icon: Droplets,   label: 'Hygienically Cleaned' },
                { icon: Snowflake,  label: 'Keep Frozen' },
                { icon: Package,    label: 'Ready to Cook' },
              ].map(({ icon: Icon, label }) => (
                <div key={label} className="flex flex-col items-center gap-1.5 rounded-xl border border-primary/20 bg-card/60 backdrop-blur-sm p-3 text-center hover:border-primary/40 transition-colors duration-200">
                  <Icon className="h-5 w-5 text-primary" strokeWidth={1.5} />
                  <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide leading-tight">{label}</span>
                </div>
              ))}
            </div>

            {/* CTA buttons */}
            <div className="flex flex-col sm:flex-row flex-wrap gap-3 pt-1">
              {liveStock?.settings.enabled && liveStock.settings.advanceBookingEnabled ? (
                <>
                  <Button
                    type="button"
                    size="lg"
                    onClick={() => {
                      setPreferredDeliveryDate(null);
                      navigate('/products');
                    }}
                    className="w-full sm:w-auto px-7 rounded-full bg-emerald-600 text-white hover:bg-emerald-700 shadow-[0_0_24px_rgba(16,185,129,0.3)] transition-all duration-300 hover:scale-[1.02] active:scale-[0.98]"
                    data-testid="button-hero-book-now"
                  >
                    Book Now (Today)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={() => setAdvanceModalOpen(true)}
                    className="w-full sm:w-auto px-7 rounded-full border-primary/50 bg-card/60 backdrop-blur-sm text-primary hover:bg-primary hover:text-primary-foreground transition-all duration-200 gap-2"
                    data-testid="button-hero-advance-book"
                  >
                    <CalendarClock className="h-4 w-4" />
                    Advance Book ({liveStock.settings.advanceBookingDays}d)
                  </Button>
                  <a href="#products" className="sm:hidden lg:inline-flex">
                    <Button variant="ghost" size="lg" className="w-full sm:w-auto px-5 rounded-full text-primary hover:bg-primary/10 gap-1.5">
                      Explore Catch
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </a>
                </>
              ) : (
                <>
                  <Link href="/products">
                    <Button size="lg" className="w-full sm:w-auto px-8 rounded-full shadow-[0_0_24px_rgba(212,175,55,0.35)] hover:shadow-[0_0_36px_rgba(212,175,55,0.55)] transition-all duration-300 hover:scale-[1.02] active:scale-[0.98]">
                      Shop Now
                    </Button>
                  </Link>
                  <a href="#products">
                    <Button variant="outline" size="lg" className="w-full sm:w-auto px-8 rounded-full border-primary/40 text-primary hover:bg-primary/10 hover:border-primary/60 transition-all duration-200">
                      Explore Products
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Button>
                  </a>
                </>
              )}
            </div>
          </div>

          {liveStock?.settings.enabled && (
            <div className="lg:col-span-5">
              <HeroLiveStockCard
                liveStock={liveStock}
                products={products ?? []}
                timeslots={timeslots ?? []}
                preferredDate={preferredDeliveryDate}
                onBookNowToday={() => {
                  setPreferredDeliveryDate(null);
                  navigate('/products');
                }}
                onOpenAdvanceDialog={setAdvanceModalOpen}
              />
            </div>
          )}
          </div>
        </div>

        {liveStock && (
          <AdvanceBookingDateModal
            open={advanceModalOpen}
            onOpenChange={setAdvanceModalOpen}
            liveStock={liveStock}
            preferredDate={preferredDeliveryDate}
            onSelectAdvanceDate={(date, label) => {
              const isToday = date <= liveStock.todayDate;
              setPreferredDeliveryDate(isToday ? null : date);
              toast.success(
                isToday
                  ? 'Switched to Today delivery'
                  : `Advance Booking set for ${label} — choose your seafood!`,
              );
              if (!isToday) {
                navigate('/products');
              }
            }}
          />
        )}

        {/* Bottom trust bar */}
        <div className="relative z-10 mt-10 border-t border-border/30 bg-card/80 backdrop-blur-sm">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-border/30">
              {[
                { icon: Truck,       label: 'Fast & Reliable', sub: 'Delivery' },
                { icon: ShieldCheck, label: 'Safe & Secure',   sub: 'Packaging' },
                { icon: Snowflake,   label: '100% Natural',    sub: 'No Preservatives' },
                { icon: Star,        label: 'Customer Care',   sub: 'Support' },
              ].map(({ icon: Icon, label, sub }) => (
                <div key={label} className="flex items-center gap-3 px-4 py-3.5">
                  <Icon className="h-5 w-5 text-primary shrink-0" strokeWidth={1.5} />
                  <div>
                    <p className="text-[11px] font-bold text-foreground uppercase tracking-wide">{label}</p>
                    <p className="text-[10px] text-muted-foreground">{sub}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ── PRODUCTS PREVIEW ── */}
      <section id="products" className="py-16">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row justify-between items-end mb-10 gap-4">
            <div>
              <h2 className="font-serif text-4xl font-bold mb-2">{t('homeProductsTitle')}</h2>
              <p className="text-muted-foreground">{t('homeProductsSubtitle')}</p>
            </div>
            <Link href="/products">
              <Button variant="ghost" className="text-primary hover:text-primary hover:bg-primary/10 gap-2 hover:scale-105 transition-all duration-200">
                Shop All Products <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
          </div>

          {t('homeProductsImage') && (
            <div className="mb-8 h-44 overflow-hidden rounded-2xl border border-primary/20">
              <img src={t('homeProductsImage')} alt="Featured seafood collection" className="h-full w-full object-cover" />
            </div>
          )}

          {liveStock?.settings.enabled && liveStock.settings.advanceBookingEnabled && liveStock.advanceCoupons.length > 0 && (
            <div
              className="mb-6 flex flex-col gap-3 rounded-2xl border border-amber-500/35 bg-gradient-to-r from-amber-500/10 via-primary/5 to-secondary/10 p-4 sm:flex-row sm:items-center sm:justify-between"
              data-testid="home-advance-booking-banner"
            >
              <div className="flex items-start gap-3">
                <div className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-500/20 text-amber-800 dark:text-amber-200">
                  <TicketPercent className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-900 dark:text-amber-200">
                    {liveStock.settings.advanceBookingDays}-Day Advance Booking Open
                  </p>
                  <p className="mt-0.5 text-sm text-foreground">
                    {resolveCustomerMessage(customerMessages, 'advance_booking_banner', {
                      days: liveStock.settings.advanceBookingDays,
                      code: liveStock.advanceCoupons[0].code,
                    })}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {liveStock.advanceCoupons.slice(0, 2).map((coupon) => (
                  <span
                    key={coupon.code}
                    className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-card px-3 py-1 text-xs font-semibold text-primary shadow-xs"
                  >
                    <span className="font-mono">{coupon.code}</span>
                    <span className="text-muted-foreground">· {formatAdvanceCouponSummary(coupon)}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {products?.filter(p => p.inStock).map(product => (
              <Link key={product.id} href="/products" className="block group">
                <div className="rounded-2xl border border-border/50 bg-card overflow-hidden
                  hover:border-primary/50 transition-all duration-300
                  hover:shadow-[0_8px_32px_rgba(212,175,55,0.15)] hover:-translate-y-1 flex flex-col cursor-pointer">
                  {/* Image — compact aspect ratio */}
                  <div className="relative aspect-[2/1] overflow-hidden bg-secondary/20">
                    {product.imageUrl ? (
                      <img
                        src={product.imageUrl}
                        alt={product.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Package className="h-10 w-10 text-muted-foreground/20" />
                      </div>
                    )}
                    <Badge className="product-card-badge absolute top-2 left-2 uppercase text-[9px] tracking-wider font-black">
                      {product.category}
                    </Badge>
                    <div className="absolute inset-0 bg-primary/10 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-center justify-center">
                      <span className="bg-primary text-primary-foreground text-xs font-semibold px-3 py-1 rounded-full shadow-lg translate-y-2 group-hover:translate-y-0 transition-transform duration-300">
                        Order Now →
                      </span>
                    </div>
                  </div>

                  {/* Info — tighter padding */}
                  <div className="p-3 flex flex-col flex-1">
                    <h3 className="product-card-title text-base font-bold mb-1 leading-snug">
                      {product.name}
                    </h3>
                    <p className="text-xs text-muted-foreground mb-2 line-clamp-2 flex-1 leading-relaxed">{product.description}</p>

                    {liveStock?.settings.enabled && (() => {
                      const packs = getPacks(product);
                      const packStatuses = packs
                        .map((pk) => ({
                          pack: pk,
                          status: getPackStockStatus({
                            snapshot: liveStock,
                            catalog: customerMessages,
                            productId: product.id,
                            productInStock: product.inStock,
                            packOptionId: pk.id,
                          }),
                        }))
                        .filter((entry) => entry.status.tracked);
                      if (packStatuses.length === 0) return null;
                      const featured = packStatuses[0];
                      const toneClasses =
                        featured.status.badgeTone === 'low'
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                          : featured.status.badgeTone === 'advance'
                            ? 'border-indigo-500/35 bg-indigo-500/10 text-indigo-900 dark:text-indigo-200'
                            : featured.status.badgeTone === 'sold_out'
                              ? 'border-destructive/30 bg-destructive/10 text-destructive'
                              : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200';
                      return (
                        <div className="mb-2.5 space-y-1.5" data-testid={`home-live-stock-${product.id}`}>
                          <div className="flex flex-wrap gap-1.5">
                            {packStatuses.map(({ pack, status }) => (
                              <span
                                key={pack.id}
                                className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/80 px-2 py-0.5 text-[10px] font-semibold text-foreground"
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    status.badgeTone === 'low'
                                      ? 'bg-amber-500 animate-pulse'
                                      : status.badgeTone === 'advance'
                                        ? 'bg-indigo-500'
                                        : status.badgeTone === 'sold_out'
                                          ? 'bg-destructive'
                                          : 'bg-emerald-500 animate-pulse'
                                  }`}
                                />
                                <span>{pack.label}:</span>
                                <span>
                                  {status.isSoldOutToday
                                    ? status.hasAvailableAdvanceDate
                                      ? 'Advance'
                                      : 'Sold out'
                                    : `${status.todayRemaining} left`}
                                </span>
                              </span>
                            ))}
                          </div>
                          {featured.status.headline && (
                            <p className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium leading-snug ${toneClasses}`}>
                              {featured.status.badgeTone === 'low' ? (
                                <Flame className="h-3.5 w-3.5 shrink-0" />
                              ) : featured.status.badgeTone === 'advance' ? (
                                <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                              ) : (
                                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                              )}
                              <span>{featured.status.headline}</span>
                            </p>
                          )}
                        </div>
                      );
                    })()}

                    <div className="flex flex-col gap-1.5 pt-2.5 border-t border-border/40">
                      {(() => {
                        const packs = getPacks(product);
                        const lowestPack = packs.reduce((lowest, pack) =>
                          getPackPricing(pack).sellingPrice < getPackPricing(lowest).sellingPrice ? pack : lowest,
                        );
                        const pricing = getPackPricing(lowestPack);
                        return (
                          <>
                            <div className="flex flex-wrap items-baseline gap-x-2">
                              <span className="text-lg font-bold text-primary">
                                <span className="mr-1 text-[10px] text-muted-foreground">from</span>
                                {formatRupees(pricing.sellingPrice)}
                              </span>
                              {pricing.discountEnabled && (
                                <del className="text-xs text-muted-foreground">{formatRupees(pricing.regularPrice)}</del>
                              )}
                            </div>
                            {pricing.discountEnabled && (
                              <div className="flex flex-wrap items-center gap-x-2 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                <span>{pricing.discountPercent}% OFF</span>
                                <span>Save {formatRupees(pricing.savings)} on {lowestPack.label}</span>
                              </div>
                            )}
                          </>
                        );
                      })()}
                      <span className="text-[10px] text-primary/70 font-medium group-hover:text-primary transition-colors duration-200">
                        Click to order →
                      </span>
                    </div>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* ── ROYAL STANDARD — premium interactive section ── */}
      <RoyalStandardSection />

      {/* ── HOW IT WORKS — premium journey section ── */}
      <JourneySection />

      {/* ── HOSTING AN EVENT CTA ── */}
      <section ref={ctaRef} className="relative overflow-hidden py-20 md:py-28">
        {/* Cinematic background */}
        <img
          src={eventCta?.backgroundImage || '/images/event-hero.png'}
          alt=""
          aria-hidden
          className="absolute inset-0 w-full h-full object-cover"
        />
        {/* Match the homepage hero's directional fade: readable copy on the left, visible image on the right. */}
        <div className="home-hero-image-overlay pointer-events-none absolute inset-0" />

        {/* Animated content */}
        <div
          className="relative z-10 container mx-auto px-4 sm:px-6 lg:px-8 transition-[opacity,transform] duration-700"
          style={{
            opacity:   ctaVisible ? 1 : 0,
            transform: ctaVisible ? 'translateY(0)' : 'translateY(32px)',
          }}
        >
          <div className="max-w-xl">
            <h2 className="font-serif text-4xl md:text-5xl font-bold mb-4 leading-tight">
              {t('homeEventTitle')}
            </h2>

            {/* Gold divider */}
            <div className="flex items-center gap-3 mb-4">
              <div className="h-px w-14 bg-gradient-to-r from-primary/80 to-transparent" />
              <div className="h-1.5 w-1.5 rounded-full bg-primary shadow-[0_0_6px_rgba(212,175,55,0.6)]" />
            </div>

            <p className="text-muted-foreground mb-4 text-sm font-medium uppercase tracking-widest">
              {t('homeEventSubtitle')}
            </p>

            {/* Event type badges */}
            <div className="flex flex-wrap gap-2 mb-7">
              {[
                'Weddings',
                'Private parties',
                'Hotels',
                'Restaurants',
                'Corporate events',
              ].map(ev => (
                <span
                  key={ev}
                  className="text-xs font-semibold text-foreground/90 bg-card/75 backdrop-blur-sm
                    border border-primary/25 px-3 py-1.5 rounded-full
                    hover:border-primary/60 hover:bg-card transition-colors duration-200 cursor-default"
                >
                  {ev}
                </span>
              ))}
            </div>

            {/* CTA buttons */}
            <div className="flex flex-col sm:flex-row gap-3 mb-6">
              <a
                href={`https://wa.me/${eventCta?.phone || '919908998659'}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Button
                  size="lg"
                  className="w-full sm:w-auto bg-green-600 hover:bg-green-500 text-white rounded-full px-7 gap-2.5
                    shadow-lg shadow-green-900/30 hover:shadow-green-800/50
                    hover:-translate-y-0.5 hover:scale-[1.02] active:scale-[0.98] transition-all duration-200"
                >
                  <MessageCircle className="h-5 w-5" />
                  Order on WhatsApp
                </Button>
              </a>
              <a href={`tel:+${eventCta?.phone || '919908998659'}`}>
                <Button
                  size="lg"
                  variant="outline"
                  className="w-full sm:w-auto border-primary text-primary hover:bg-primary/10 rounded-full px-7 gap-2.5
                    shadow-lg shadow-primary/10 hover:shadow-primary/25
                    hover:-translate-y-0.5 hover:scale-[1.02] active:scale-[0.98] transition-all duration-200"
                >
                  <Phone className="h-5 w-5" />
                  Call: +{eventCta?.phone ? eventCta.phone.replace(/(\d{2})(\d{5})(\d{5})/, '$1 $2 $3') : '91 99089 98659'}
                </Button>
              </a>
            </div>

            {/* Bulk order note */}
            <div className="flex items-start gap-3 p-4 bg-card/65 backdrop-blur-sm border border-border/40 rounded-xl max-w-sm">
              <Info className="h-4 w-4 text-primary mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-foreground mb-0.5">Need a bulk order?</p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {t('homeEventDescription')}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── FOOTER ── */}
      <footer className="relative isolate overflow-hidden border-t border-border/50 bg-background py-10 md:py-12">
        {footerBackgroundUrl && (
          <>
            <img
              src={footerBackgroundUrl}
              alt=""
              aria-hidden="true"
              loading="lazy"
              onLoad={() => setLoadedFooterBackgroundUrl(footerBackgroundUrl)}
              onError={() => setLoadedFooterBackgroundUrl(current => (
                current === footerBackgroundUrl ? null : current
              ))}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
            />
            {isFooterBackgroundLoaded && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{ backgroundColor: 'rgba(4, 24, 39, 0.5)' }}
              />
            )}
          </>
        )}
        <div className="relative z-10 container mx-auto flex flex-col items-center justify-between gap-4 px-4 text-center sm:gap-5 md:flex-row md:flex-wrap md:justify-center md:gap-x-5 md:gap-y-4 md:py-1 lg:flex-nowrap lg:justify-between lg:px-8 lg:text-left">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/70 bg-[#fffaf0] p-1 shadow-md">
              <img src={siteIdentity.logoUrl} alt="Shaik's Royal Sea Foods" className="h-full w-full rounded-full object-contain" />
            </div>
            <span className={`whitespace-nowrap font-serif text-xl font-bold drop-shadow-sm ${isFooterBackgroundLoaded ? 'text-[#fffaf0]' : 'text-foreground'}`}>
              Shaik's <span className={`${isFooterBackgroundLoaded ? 'text-[#fffaf0]' : 'text-primary'} italic`}>Royal</span> Sea Foods
            </span>
          </div>
          <p className={`text-sm font-medium drop-shadow-sm sm:text-base ${isFooterBackgroundLoaded ? 'text-[#fffaf0]' : 'text-muted-foreground'}`}>
            © {new Date().getFullYear()} Shaik's Royal Sea Foods. All rights reserved.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
            {[
              { href: '/terms', label: 'Terms' },
              { href: '/privacy', label: 'Privacy' },
              { href: '/refund-policy', label: 'Refunds' },
              { href: '/shipping-policy', label: 'Shipping' },
              { href: '/contact', label: 'Contact' },
            ].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`inline-flex min-h-10 items-center rounded-md px-2.5 text-sm font-semibold underline underline-offset-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                  isFooterBackgroundLoaded
                    ? 'text-[#fffaf0] decoration-[#fffaf0]/80 hover:bg-white/10 hover:text-white focus-visible:ring-[#fffaf0] focus-visible:ring-offset-[#061827]'
                    : 'text-muted-foreground decoration-primary/50 hover:bg-muted hover:text-primary focus-visible:ring-primary focus-visible:ring-offset-background'
                }`}
              >
                {item.label}
              </Link>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
}
