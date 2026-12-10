import { usePageContent } from '@/lib/pageContent';
import React, { useRef, useState, useEffect } from 'react';
import { Navbar } from '@/components/Navbar';
import { getGetPublicLiveStockQueryKey, useListProducts, useGetContent, useGetPublicLiveStock, type ProductsHero } from '@workspace/api-client-react';
import { useCartStore, getPacks, lineKey, itemKey } from '@/store/useCartStore';
import { useAuthStore } from '@/store/useAuthStore';
import { playConfiguredSound, soundEnabledFromStorage } from '@/lib/sounds';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Plus, Minus, ShoppingBag, Info, ChevronLeft, ChevronRight, Flame, CalendarClock, Sparkles } from 'lucide-react';
import { showCartToast } from '@/components/CartToast';
import { useLocation } from 'wouter';
import { formatRupees, getPackPricing } from '@/lib/productPricing';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { type CustomerMessageCatalog } from '@/lib/customerMessages';
import { getPackStockStatus } from '@/lib/liveStockUi';

export default function ProductsPage() {
  const t = usePageContent();
    const [, navigate] = useLocation();
  const { data: products, isLoading } = useListProducts();
  const { data: liveStock } = useGetPublicLiveStock({
    query: {
      queryKey: getGetPublicLiveStockQueryKey(),
      refetchInterval: 10_000,
    },
  });
  const { data: customerMessages } = useGetContent<CustomerMessageCatalog>('customer_messages');
  const { items, addItem, removeItem, updateQuantity, syncCatalog, preferredDeliveryDate, setPreferredDeliveryDate } = useCartStore();

  const { data: productsHero } = useGetContent<ProductsHero>('products_hero');
  const [heroIn, setHeroIn] = useState(false);
  const heroImgRef = useRef<HTMLImageElement>(null);

  const { token, user } = useAuthStore();
  const [selected, setSelected] = useState<Record<number, string>>({});
  const [quickViewProduct, setQuickViewProduct] = useState<any>(null);
  const [quickViewImageIndex, setQuickViewImageIndex] = useState(0);
  const [quickViewQuantity, setQuickViewQuantity] = useState(1);
  useEffect(() => {
    if (products) syncCatalog(products);
  }, [products, syncCatalog]);
  const packFor = (product: any) => {
    const packs = getPacks(product);
    return packs.find(p => p.id === selected[product.id]) ?? packs[0];
  };
  const getQuantity = (productId: number, packId: string) =>
    items.find(i => itemKey(i) === lineKey(productId, packId))?.quantity || 0;

  const handleAdd = (product: any) => {
    const pack = packFor(product);
    addItem(product, pack, 1);
    showCartToast({ productName: `${product.name} (${pack.label})`, navigate });
    playCartAddedSound();
  };
  const handleIncrement = (product: any) => {
    const pack = packFor(product);
    updateQuantity(product.id, pack.id, getQuantity(product.id, pack.id) + 1);
    playCartAddedSound();
  };
  const playCartAddedSound = () => {
    if (soundEnabledFromStorage()) void playConfiguredSound('cart_added', token, user?.role ?? null);
  };
  const handleDecrement = (product: any) => {
    const pack = packFor(product);
    const q = getQuantity(product.id, pack.id);
    if (q <= 1) removeItem(product.id, pack.id);
    else updateQuantity(product.id, pack.id, q - 1);
  };
  const openQuickView = (product: any) => {
    if (product.quickViewEnabled === false) return;
    setQuickViewProduct(product);
    setQuickViewImageIndex(0);
    setQuickViewQuantity(1);
    const pack = packFor(product);
    if (pack) setSelected((current) => ({ ...current, [product.id]: pack.id }));
  };
  const addQuickViewProduct = () => {
    if (!quickViewProduct?.inStock) return;
    const pack = packFor(quickViewProduct);
    if (!pack) return;
    addItem(quickViewProduct, pack, quickViewQuantity);
    showCartToast({ productName: `${quickViewProduct.name} (${pack.label})`, navigate });
    playCartAddedSound();
    setQuickViewProduct(null);
  };

  /* Hero fade-in on mount */
  useEffect(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => setHeroIn(true)));
  }, []);

  /* Subtle parallax on scroll */
  useEffect(() => {
    const onScroll = () => {
      if (heroImgRef.current) {
        const y = Math.min(window.scrollY * 0.22, 70);
        heroImgRef.current.style.transform = `scale(1.12) translateY(${y}px)`;
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      {/* ── Cinematic hero ── */}
      <div
        className="relative overflow-hidden"
        style={{ height: 'clamp(260px, 36vw, 420px)' }}
      >
        {/* Parallax image */}
        <img
          ref={heroImgRef}
          src={productsHero?.backgroundImage || '/images/products-hero.png'}
          alt="Premium seafood selection"
          className="absolute inset-0 w-full h-full object-cover"
          style={{ transform: 'scale(1.12) translateY(0px)', objectPosition: '72% center' }}
        />

        {/* Fade the image's built-in label area while preserving the uploaded image. */}
        <div className="products-hero-image-overlay pointer-events-none absolute inset-0" />

        {/* Floating gold glow orbs */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden>
          <div
            className="absolute top-[15%] left-[8%] w-72 h-72 rounded-full bg-primary/[0.04] blur-[70px]"
            style={{ animation: 'float-particle 12s ease-in-out infinite' }}
          />
          <div
            className="absolute bottom-[10%] right-[12%] w-56 h-56 rounded-full bg-primary/[0.03] blur-[60px]"
            style={{ animation: 'float-particle 15s ease-in-out infinite 2s' }}
          />
        </div>

        {/* Hero text content */}
        <div
          className="relative z-10 mx-auto h-full max-w-7xl flex flex-col items-start justify-center text-left px-5 sm:px-8
            transition-[opacity,transform] duration-700"
          style={{
            opacity:   heroIn ? 1 : 0,
            transform: heroIn ? 'translateY(0)' : 'translateY(22px)',
          }}
        >
          <h1 className="mb-4 max-w-full font-serif text-3xl font-bold sm:text-4xl md:text-5xl lg:text-6xl">
            {t('productsTitle')}
          </h1>

          {/* Gold ornament divider */}
          <div className="flex items-center gap-3 mb-4">
            <div className="h-px w-14 bg-gradient-to-r from-transparent to-primary/75" />
            <div className="h-2 w-2 rotate-45 bg-primary shadow-[0_0_10px_rgba(212,175,55,0.7)]" />
            <div className="h-px w-14 bg-gradient-to-l from-transparent to-primary/75" />
          </div>

          <p className="text-foreground/80 text-sm md:text-base max-w-xl leading-relaxed">{t('productsSubtitle')}</p>
        </div>
      </div>

      {/* ── Products grid ── */}
      <div className="container mx-auto px-4 py-10">
        {liveStock?.settings.enabled && preferredDeliveryDate && preferredDeliveryDate > liveStock.todayDate && (() => {
          const matchedDay = liveStock.advanceDates.find((d) => d.date === preferredDeliveryDate);
          return (
            <div
              className="mb-6 flex flex-col gap-2 rounded-2xl border border-indigo-500/35 bg-indigo-500/10 p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between sm:text-sm"
              data-testid="products-advance-date-banner"
            >
              <div className="flex items-center gap-2 font-semibold text-indigo-950 dark:text-indigo-100">
                <CalendarClock className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-300" />
                <span>
                  Advance Booking Selected: <span className="font-bold">{matchedDay?.label ?? preferredDeliveryDate}</span>
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPreferredDeliveryDate(null)}
                className="self-start sm:self-auto border-indigo-500/30 text-xs"
              >
                Switch to Today
              </Button>
            </div>
          );
        })()}
        <div className="mb-7">
          <h2 className="font-serif text-2xl font-bold">{t('productsSectionTitle')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('productsSectionSubtitle')}</p>
        </div>
        {isLoading ? (
          <div className="grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map(i => (
              <Card key={i} className="bg-card border-border/50 overflow-hidden">
                <Skeleton className="h-52 w-full rounded-none" />
                <CardContent className="p-4">
                  <Skeleton className="h-6 w-3/4 mb-3" />
                  <Skeleton className="h-4 w-full mb-2" />
                  <Skeleton className="h-4 w-2/3" />
                </CardContent>
                <CardFooter className="p-4 pt-0 flex justify-between items-center">
                  <Skeleton className="h-7 w-20" />
                  <Skeleton className="h-9 w-28 rounded-full" />
                </CardFooter>
              </Card>
            ))}
          </div>
        ) : products?.length === 0 ? (
          <div className="text-center py-20">
            <h3 className="font-serif text-2xl font-bold mb-2">No products available</h3>
            <p className="text-muted-foreground">Check back soon for fresh catch.</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-2 lg:grid-cols-3">
            {products?.filter(p => p.inStock).map(product => (
              <Card
                key={product.id}
                className="group flex flex-col overflow-hidden border-primary/20 bg-card shadow-lg transition-all duration-300 hover:border-primary/55 sm:hover:-translate-y-1 sm:hover:shadow-[0_10px_36px_rgba(212,175,55,0.16)]"
              >
                {/* Product image */}
                <div className="relative aspect-square overflow-hidden bg-background sm:aspect-[4/3]">
                  {product.imageUrl ? (
                    <img
                      src={product.imageUrl}
                      alt={product.name}
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-secondary/50">
                      <ShoppingBag className="h-10 w-10 text-muted-foreground/30 sm:h-14 sm:w-14" />
                    </div>
                  )}
                  <div className="absolute left-2 top-2 sm:left-3 sm:top-3">
                    <span className="rounded-full border border-amber-300 bg-[#071827] px-2.5 py-1 text-[9px] font-black uppercase tracking-wider !text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.95)] shadow-[0_2px_10px_rgba(0,0,0,0.65)] sm:px-3 sm:py-1.5 sm:text-[10px]">
                      {product.category}
                    </span>
                  </div>
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-background/70 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
                  {product.quickViewEnabled !== false && (
                    <button
                      type="button"
                      aria-label={`Quick view ${product.name}`}
                      aria-haspopup="dialog"
                      onClick={() => openQuickView(product)}
                      className="absolute inset-0 z-10 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                    />
                  )}
                </div>

                {/* Card content */}
                <CardContent className="flex flex-1 flex-col p-3 sm:p-4">
                  <h3 className="mb-1 line-clamp-2 min-h-9 font-serif text-sm font-bold leading-tight text-foreground sm:mb-2 sm:min-h-0 sm:text-xl">
                    {product.quickViewEnabled === false ? product.name : (
                      <button type="button" className="text-left" onClick={() => openQuickView(product)}>{product.name}</button>
                    )}
                  </h3>
                  <p className="mb-2 line-clamp-2 flex-1 text-[10px] leading-relaxed text-muted-foreground sm:mb-3 sm:text-xs">
                    {product.quickViewEnabled === false ? product.description : (
                      <button type="button" className="text-left" onClick={() => openQuickView(product)}>{product.description}</button>
                    )}
                  </p>
                  <div className="flex items-center gap-1.5 rounded-lg border border-border/50 bg-background/50 px-2 py-1.5 text-[9px] text-muted-foreground sm:gap-2 sm:px-2.5 sm:py-2 sm:text-xs">
                    <Info className="h-3 w-3 shrink-0 text-primary sm:h-3.5 sm:w-3.5" />
                    <span>Net weight after cleaning</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1 sm:mt-3 sm:gap-1.5" role="radiogroup" aria-label="Pack size">
                    {getPacks(product).map(pk => {
                      const on = packFor(product).id === pk.id;
                      const pkStock = getPackStockStatus({
                        snapshot: liveStock,
                        catalog: customerMessages,
                        productId: product.id,
                        productInStock: product.inStock,
                        packOptionId: pk.id,
                      });
                      return (
                        <button
                          key={pk.id}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          data-testid={`button-pack-${product.id}-${pk.id}`}
                          onClick={() => setSelected(s => ({ ...s, [product.id]: pk.id }))}
                          className={`rounded-full border px-2 py-1 text-[10px] font-semibold transition-all duration-200 active:scale-95 sm:px-3 sm:py-1.5 sm:text-xs ${on ? 'border-primary bg-primary text-primary-foreground shadow-md shadow-primary/20' : 'border-primary/30 text-muted-foreground hover:border-primary/60 hover:text-primary'}`}
                        >
                          {pk.label}
                          {pkStock.tracked && (
                            <span className={`ml-1 text-[9px] ${on ? 'opacity-85' : 'text-primary'}`}>
                              · {pkStock.isSoldOutToday ? (pkStock.hasAvailableAdvanceDate ? 'Adv' : '0') : pkStock.todayRemaining}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {(() => {
                    const activePack = packFor(product);
                    const stockStatus = getPackStockStatus({
                      snapshot: liveStock,
                      catalog: customerMessages,
                      productId: product.id,
                      productInStock: product.inStock,
                      packOptionId: activePack.id,
                    });
                    if (!stockStatus.tracked || !stockStatus.headline) return null;
                    const cartQty = getQuantity(product.id, activePack.id);
                    const exceedsToday =
                      stockStatus.todayRemaining !== null &&
                      stockStatus.todayRemaining > 0 &&
                      cartQty > stockStatus.todayRemaining &&
                      stockStatus.hasAvailableAdvanceDate;
                    const boxClass =
                      stockStatus.badgeTone === 'low'
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                        : stockStatus.badgeTone === 'advance'
                          ? 'border-indigo-500/35 bg-indigo-500/10 text-indigo-900 dark:text-indigo-200'
                          : stockStatus.badgeTone === 'sold_out'
                            ? 'border-destructive/30 bg-destructive/10 text-destructive'
                            : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200';
                    return (
                      <div className={`mt-2 rounded-lg border px-2.5 py-1.5 text-[10px] sm:text-xs ${boxClass}`} data-testid={`pack-stock-banner-${product.id}`}>
                        <p className="flex items-center gap-1.5 font-semibold leading-snug">
                          {stockStatus.badgeTone === 'low' ? (
                            <Flame className="h-3.5 w-3.5 shrink-0" />
                          ) : stockStatus.badgeTone === 'advance' ? (
                            <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span>{stockStatus.headline}</span>
                        </p>
                        {exceedsToday ? (
                          <p className="mt-0.5 text-[10px] opacity-90">
                            {cartQty} in cart (&gt; {stockStatus.todayRemaining} today) — schedules for Advance Booking at checkout.
                          </p>
                        ) : stockStatus.subline ? (
                          <p className="mt-0.5 text-[10px] opacity-90">{stockStatus.subline}</p>
                        ) : null}
                      </div>
                    );
                  })()}
                </CardContent>

                {/* Footer */}
                <CardFooter className="mt-auto flex flex-col items-stretch gap-2 border-t border-border/50 bg-card p-3 pt-2 sm:flex-row sm:items-center sm:justify-between sm:p-4 sm:pt-0">
                  <div className="flex items-baseline justify-between gap-2 sm:block">
                    <p className="mb-0.5 text-[9px] uppercase tracking-wider text-muted-foreground sm:text-[10px]">{packFor(product).label}</p>
                    <div className="flex flex-wrap items-baseline justify-end gap-x-2 sm:justify-start">
                      <p className="font-serif text-xl font-bold text-primary sm:text-2xl">
                        {formatRupees(getPackPricing(packFor(product)).sellingPrice)}
                      </p>
                      {getPackPricing(packFor(product)).discountEnabled && (
                        <del className="text-xs text-muted-foreground">
                          {formatRupees(getPackPricing(packFor(product)).regularPrice)}
                        </del>
                      )}
                    </div>
                  </div>
                  {getPackPricing(packFor(product)).discountEnabled && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] sm:text-xs">
                      <span className="rounded-full bg-emerald-600/10 px-2 py-0.5 font-bold text-emerald-700 dark:text-emerald-300">
                        {getPackPricing(packFor(product)).discountPercent}% OFF
                      </span>
                      <span className="font-medium text-emerald-700 dark:text-emerald-300">
                        Save {formatRupees(getPackPricing(packFor(product)).savings)}
                      </span>
                    </div>
                  )}

                  {getQuantity(product.id, packFor(product).id) > 0 ? (
                    <div className="flex items-center justify-between gap-2 self-center rounded-full border border-primary/30 bg-background p-0.5 sm:self-auto">
                      <Button
                        variant="ghost" size="icon"
                        data-testid={`button-decrement-${product.id}`}
                        aria-label={`Remove one ${product.name}`}
                        className="h-8 w-8 rounded-full text-foreground transition-colors duration-150 hover:bg-primary/10 hover:text-primary sm:h-7 sm:w-7"
                        onClick={() => handleDecrement(product)}
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </Button>
                      <span className="w-5 text-center font-mono text-sm font-bold" data-testid={`text-quantity-${product.id}`}>
                        {getQuantity(product.id, packFor(product).id)}
                      </span>
                      <Button
                        variant="ghost" size="icon"
                        data-testid={`button-increment-${product.id}`}
                        aria-label={`Add one ${product.name}`}
                        className="h-8 w-8 rounded-full text-foreground transition-colors duration-150 hover:bg-primary/10 hover:text-primary sm:h-7 sm:w-7"
                        onClick={() => handleIncrement(product)}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ) : (
                    <Button
                      data-testid={`button-add-to-cart-${product.id}`}
                      disabled={(() => {
                        const st = getPackStockStatus({
                          snapshot: liveStock,
                          catalog: customerMessages,
                          productId: product.id,
                          productInStock: product.inStock,
                          packOptionId: packFor(product).id,
                        });
                        return !st.canAddToCart;
                      })()}
                      className="h-9 w-full rounded-full px-3 text-xs shadow-md shadow-primary/20 transition-all duration-200 hover:scale-[1.02] hover:shadow-primary/40 active:scale-[0.97] sm:w-auto sm:px-5 sm:text-sm"
                      onClick={() => handleAdd(product)}
                    >
                      {(() => {
                        const st = getPackStockStatus({
                          snapshot: liveStock,
                          catalog: customerMessages,
                          productId: product.id,
                          productInStock: product.inStock,
                          packOptionId: packFor(product).id,
                        });
                        if (!st.canAddToCart) return 'Sold Out';
                        if (st.isSoldOutToday && st.hasAvailableAdvanceDate) return 'Book Advance';
                        return 'Add to Cart';
                      })()}
                    </Button>
                  )}
                </CardFooter>
              </Card>
            ))}
          </div>
        )}
      </div>
      <Dialog open={Boolean(quickViewProduct)} onOpenChange={(open) => { if (!open) setQuickViewProduct(null); }}>
        {quickViewProduct && (() => {
          const pack = packFor(quickViewProduct);
          const images = [quickViewProduct.imageUrl, ...(quickViewProduct.additionalImageUrls ?? [])].filter((url: string | null | undefined): url is string => Boolean(url));
          const image = images[quickViewImageIndex] ?? null;
          return (
            <DialogContent className="fixed bottom-0 left-0 top-auto max-h-[92dvh] w-full max-w-none translate-x-0 translate-y-0 gap-0 overflow-y-auto rounded-t-2xl border-border bg-card p-0 sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:max-w-4xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl">
              <div className="grid min-h-0 sm:grid-cols-2">
                <div className="space-y-3 bg-background/30 p-4 sm:p-6">
                  <div className="relative flex aspect-square items-center justify-center overflow-hidden rounded-xl border border-border/50 bg-secondary/30">
                    {image ? <img src={image} alt={quickViewProduct.name} className="h-full w-full object-cover" /> : (
                      <div className="flex flex-col items-center gap-2 text-muted-foreground"><ShoppingBag className="h-12 w-12" /><span>No product image available</span></div>
                    )}
                    {images.length > 1 && (
                      <>
                        <Button type="button" size="icon" variant="secondary" aria-label="Previous product image" className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full" onClick={() => setQuickViewImageIndex((current) => (current - 1 + images.length) % images.length)}><ChevronLeft className="h-5 w-5" /></Button>
                        <Button type="button" size="icon" variant="secondary" aria-label="Next product image" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full" onClick={() => setQuickViewImageIndex((current) => (current + 1) % images.length)}><ChevronRight className="h-5 w-5" /></Button>
                      </>
                    )}
                  </div>
                  {images.length > 1 && (
                    <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Product image gallery">
                      {images.map((url: string, index: number) => (
                        <button key={`${url}-${index}`} type="button" aria-label={`Show product image ${index + 1}`} aria-pressed={quickViewImageIndex === index} onClick={() => setQuickViewImageIndex(index)} className={`h-16 w-16 shrink-0 overflow-hidden rounded-md border-2 ${quickViewImageIndex === index ? 'border-primary' : 'border-border/50'}`}>
                          <img src={url} alt="" className="h-full w-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="space-y-4 p-4 sm:p-6">
                  <DialogHeader className="space-y-2 text-left">
                    <DialogTitle className="pr-8 font-serif text-2xl sm:text-3xl">{quickViewProduct.name}</DialogTitle>
                    <DialogDescription>{quickViewProduct.category}</DialogDescription>
                  </DialogHeader>
                  <div className="space-y-2">
                    <p className="font-serif text-2xl font-bold text-primary">{formatRupees(getPackPricing(pack).sellingPrice)}</p>
                    {getPackPricing(pack).discountEnabled && <p className="text-sm text-muted-foreground"><del>{formatRupees(getPackPricing(pack).regularPrice)}</del> · {getPackPricing(pack).discountPercent}% off</p>}
                  </div>
                  <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{quickViewProduct.description || 'Product details will be available soon.'}</p>
                  {quickViewProduct.highlights?.length > 0 && (
                    <ul className="space-y-2">
                      {quickViewProduct.highlights.map((highlight: string, index: number) => <li key={`${highlight}-${index}`} className="flex gap-2 text-sm"><span className="text-primary">•</span><span>{highlight}</span></li>)}
                    </ul>
                  )}
                  <div className="space-y-2">
                    <p className="text-sm font-semibold">Choose pack</p>
                    <div className="flex flex-wrap gap-2">
                      {getPacks(quickViewProduct).map((option) => (
                        <button key={option.id} type="button" aria-pressed={pack.id === option.id} onClick={() => setSelected((current) => ({ ...current, [quickViewProduct.id]: option.id }))} className={`rounded-full border px-3 py-2 text-sm font-medium ${pack.id === option.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground'}`}>
                          {option.label} · {formatRupees(getPackPricing(option).sellingPrice)}
                        </button>
                      ))}
                    </div>
                    {(() => {
                      const qvStock = getPackStockStatus({
                        snapshot: liveStock,
                        catalog: customerMessages,
                        productId: quickViewProduct.id,
                        productInStock: quickViewProduct.inStock,
                        packOptionId: pack.id,
                      });
                      if (!qvStock.tracked || !qvStock.headline) return null;
                      return (
                        <p className="rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-xs font-medium text-primary">
                          {qvStock.headline}
                          {qvStock.subline ? ` · ${qvStock.subline}` : ''}
                        </p>
                      );
                    })()}
                  </div>
                  <div className="flex items-center justify-between gap-3 border-t border-border/50 pt-4">
                    <div className="inline-flex items-center gap-3 rounded-full border border-border p-1">
                      <Button type="button" size="icon" variant="ghost" aria-label="Decrease quantity" disabled={quickViewQuantity <= 1} onClick={() => setQuickViewQuantity((quantity) => Math.max(1, quantity - 1))}><Minus className="h-4 w-4" /></Button>
                      <span className="min-w-5 text-center font-semibold" aria-live="polite">{quickViewQuantity}</span>
                      <Button type="button" size="icon" variant="ghost" aria-label="Increase quantity" onClick={() => setQuickViewQuantity((quantity) => quantity + 1)}><Plus className="h-4 w-4" /></Button>
                    </div>
                    {(() => {
                      const qvStock = getPackStockStatus({
                        snapshot: liveStock,
                        catalog: customerMessages,
                        productId: quickViewProduct.id,
                        productInStock: quickViewProduct.inStock,
                        packOptionId: pack.id,
                      });
                      return (
                        <Button type="button" className="flex-1" onClick={addQuickViewProduct} disabled={!quickViewProduct.inStock || !qvStock.canAddToCart}>
                          {!quickViewProduct.inStock || !qvStock.canAddToCart
                            ? 'Out of stock'
                            : qvStock.isSoldOutToday && qvStock.hasAvailableAdvanceDate
                              ? `Book Advance · ${formatRupees(getPackPricing(pack).sellingPrice * quickViewQuantity)}`
                              : `Add to Cart · ${formatRupees(getPackPricing(pack).sellingPrice * quickViewQuantity)}`}
                        </Button>
                      );
                    })()}
                  </div>
                </div>
              </div>
            </DialogContent>
          );
        })()}
      </Dialog>
    </div>
  );
}
