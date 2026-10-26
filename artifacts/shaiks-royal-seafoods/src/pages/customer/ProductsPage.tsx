import { usePageContent } from '@/lib/pageContent';
import React, { useRef, useState, useEffect } from 'react';
import { Navbar } from '@/components/Navbar';
import { useListProducts, useGetContent, type ProductsHero } from '@workspace/api-client-react';
import { useCartStore, getPacks, lineKey, itemKey } from '@/store/useCartStore';
import { useAuthStore } from '@/store/useAuthStore';
import { playConfiguredSound, soundEnabledFromStorage } from '@/lib/sounds';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Plus, Minus, ShoppingBag, Info } from 'lucide-react';
import { showCartToast } from '@/components/CartToast';
import { useLocation } from 'wouter';
import { formatRupees, getPackPricing } from '@/lib/productPricing';

export default function ProductsPage() {
  const t = usePageContent();
    const [, navigate] = useLocation();
  const { data: products, isLoading } = useListProducts();
  const { items, addItem, removeItem, updateQuantity, syncCatalog } = useCartStore();

  const { data: productsHero } = useGetContent<ProductsHero>('products_hero');
  const [heroIn, setHeroIn] = useState(false);
  const heroImgRef = useRef<HTMLImageElement>(null);

  const { token, user } = useAuthStore();
  const [selected, setSelected] = useState<Record<number, string>>({});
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
                    <span className="rounded-full border border-primary/30 bg-background/80 px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-primary backdrop-blur-md sm:px-2.5 sm:text-[10px]">
                      {product.category}
                    </span>
                  </div>
                  <div className="absolute inset-0 bg-gradient-to-t from-background/70 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
                </div>

                {/* Card content */}
                <CardContent className="flex flex-1 flex-col p-3 sm:p-4">
                  <h3 className="mb-1 line-clamp-2 min-h-9 font-serif text-sm font-bold leading-tight text-foreground sm:mb-2 sm:min-h-0 sm:text-xl">
                    {product.name}
                  </h3>
                  <p className="mb-2 line-clamp-2 flex-1 text-[10px] leading-relaxed text-muted-foreground sm:mb-3 sm:text-xs">
                    {product.description}
                  </p>
                  <div className="flex items-center gap-1.5 rounded-lg border border-border/50 bg-background/50 px-2 py-1.5 text-[9px] text-muted-foreground sm:gap-2 sm:px-2.5 sm:py-2 sm:text-xs">
                    <Info className="h-3 w-3 shrink-0 text-primary sm:h-3.5 sm:w-3.5" />
                    <span>Net weight after cleaning</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1 sm:mt-3 sm:gap-1.5" role="radiogroup" aria-label="Pack size">
                    {getPacks(product).map(pk => {
                      const on = packFor(product).id === pk.id;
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
                        </button>
                      );
                    })}
                  </div>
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
                      className="h-9 w-full rounded-full px-3 text-xs shadow-md shadow-primary/20 transition-all duration-200 hover:scale-[1.02] hover:shadow-primary/40 active:scale-[0.97] sm:w-auto sm:px-5 sm:text-sm"
                      onClick={() => handleAdd(product)}
                    >
                      Add to Cart
                    </Button>
                  )}
                </CardFooter>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
