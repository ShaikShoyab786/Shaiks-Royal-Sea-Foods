import React from 'react';
import { getGetPublicLiveStockQueryKey, useListProducts, useGetPublicLiveStock, useGetContent } from '@workspace/api-client-react';
import { usePageContent } from '@/lib/pageContent';
import { PageImageBanner } from '@/components/PageImageBanner';
import { Navbar } from '@/components/Navbar';
import { useCartStore, itemKey } from '@/store/useCartStore';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Minus, Plus, Trash2, ArrowRight, ShoppingBag, CalendarClock, TicketPercent } from 'lucide-react';
import { Separator } from '@/components/ui/separator';
import { formatRupees, getPackPricing } from '@/lib/productPricing';
import { type CustomerMessageCatalog } from '@/lib/customerMessages';
import { formatAdvanceCouponSummary, getPackStockStatus } from '@/lib/liveStockUi';

export default function CartPage() {
  const t = usePageContent();
  const { data: catalog } = useListProducts();
  const { data: liveStock } = useGetPublicLiveStock({
    query: {
      queryKey: getGetPublicLiveStockQueryKey(),
      refetchInterval: 10_000,
    },
  });
  const { data: customerMessages } = useGetContent<CustomerMessageCatalog>('customer_messages');
  const { items, updateQuantity, removeItem, getTotal, syncCatalog, preferredDeliveryDate, setPreferredDeliveryDate } = useCartStore();
  React.useEffect(() => {
    if (catalog) syncCatalog(catalog);
  }, [catalog, syncCatalog]);
  const subtotal = getTotal();
  const estimatedDelivery = items.length > 0 ? "Calculated at checkout" : "₹0";
  const anyNeedsAdvance = Boolean(
    liveStock?.settings.enabled &&
      items.some((item) => {
        const st = getPackStockStatus({
          snapshot: liveStock,
          catalog: customerMessages,
          productId: item.product.id,
          productInStock: item.product.inStock,
          packOptionId: item.pack.id,
        });
        return st.tracked && (st.todayRemaining ?? 0) < item.quantity;
      }),
  );

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />
      
      <div className="container mx-auto px-4 py-12 flex-1">
        <PageImageBanner src={t('cartImage')} label="Your cart" />
        <h1 className="font-serif text-4xl font-bold mb-2 text-center md:text-left">{t('cartTitle')}</h1>
        <p className="mb-8 text-center text-muted-foreground md:text-left">{t('cartSubtitle')}</p>
        
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 max-w-md mx-auto text-center">
            <div className="w-24 h-24 bg-card rounded-full flex items-center justify-center border border-border/50 mb-6">
              <ShoppingBag className="h-10 w-10 text-muted-foreground" />
            </div>
            <h2 className="font-serif text-2xl font-bold mb-3">{t('cartEmptyTitle')}</h2>
            <p className="text-muted-foreground mb-8">
              {t('cartEmptyText')}
            </p>
            <Link href="/products">
              <Button size="lg" className="rounded-full px-8">
                Explore Collection
              </Button>
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-12">
            <div className="lg:col-span-2 space-y-6">
              {items.map((item) => (
                <Card key={itemKey(item)} className="bg-card border-primary/10 overflow-hidden">
                  <CardContent className="p-0 flex flex-col sm:flex-row">
                    <div className="w-full sm:w-40 h-40 bg-secondary/30 relative">
                      {item.product.imageUrl ? (
                        <img 
                          src={item.product.imageUrl} 
                          alt={item.product.name} 
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <ShoppingBag className="h-8 w-8 text-muted-foreground/30" />
                        </div>
                      )}
                    </div>
                    
                    <div className="flex-1 p-6 flex flex-col justify-between">
                      <div className="flex justify-between items-start mb-4">
                        <div>
                          <h3 className="font-serif text-xl font-bold mb-1">{item.product.name}</h3>
                          <p className="text-muted-foreground text-sm">
                            {item.pack.label} pack · {formatRupees(getPackPricing(item.pack).sellingPrice)} each
                          </p>
                          {getPackPricing(item.pack).discountEnabled && (
                            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                              {formatRupees(getPackPricing(item.pack).regularPrice)} regular · Save {formatRupees(getPackPricing(item.pack).savings)} each
                            </p>
                          )}
                          {(() => {
                            const st = getPackStockStatus({
                              snapshot: liveStock,
                              catalog: customerMessages,
                              productId: item.product.id,
                              productInStock: item.product.inStock,
                              packOptionId: item.pack.id,
                            });
                            if (!st.tracked) return null;
                            const needsAdvance = (st.todayRemaining ?? 0) < item.quantity;
                            return (
                              <p
                                className={`mt-1.5 inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium ${
                                  needsAdvance
                                    ? 'bg-indigo-500/10 text-indigo-800 dark:text-indigo-200'
                                    : st.badgeTone === 'low'
                                      ? 'bg-amber-500/10 text-amber-800 dark:text-amber-200'
                                      : 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                                }`}
                              >
                                <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                                {needsAdvance
                                  ? st.hasAvailableAdvanceDate
                                    ? `Only ${st.todayRemaining ?? 0} left today — Advance Booking (Tomorrow–+${liveStock?.settings.advanceBookingDays ?? 7}d) selects at checkout`
                                    : `Only ${st.todayRemaining ?? 0} left`
                                  : st.headline}
                              </p>
                            );
                          })()}
                        </div>
                        <p className="font-serif text-xl font-bold text-primary">
                          {formatRupees(item.pack.price * item.quantity)}
                        </p>
                      </div>
                      
                      <div className="flex justify-between items-center mt-auto">
                        <div className="flex items-center gap-1 bg-background border border-border/50 rounded-lg p-1">
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            className="h-8 w-8 rounded-md hover:bg-muted"
                            onClick={() => item.quantity > 1 ? updateQuantity(item.product.id, item.pack.id, item.quantity - 1) : removeItem(item.product.id, item.pack.id)}
                          >
                            <Minus className="h-4 w-4" />
                          </Button>
                          <span className="w-10 text-center font-mono font-medium">{item.quantity}</span>
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            className="h-8 w-8 rounded-md hover:bg-muted"
                            onClick={() => updateQuantity(item.product.id, item.pack.id, item.quantity + 1)}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                        
                        <Button 
                          variant="ghost" 
                          size="sm" 
                          className="text-destructive hover:text-destructive hover:bg-destructive/10"
                          onClick={() => removeItem(item.product.id, item.pack.id)}
                        >
                          <Trash2 className="h-4 w-4 mr-2" />
                          Remove
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
            
            <div className="lg:col-span-1">
              <Card className="bg-card/50 border-primary/20 sticky top-28">
                <CardContent className="p-6">
                  <h3 className="font-serif text-2xl font-bold mb-6">Order Summary</h3>
                  
                  <div className="space-y-4 text-sm">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Subtotal ({items.length} items)</span>
                      <span className="font-medium">₹{subtotal}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Delivery Charge</span>
                      <span className="font-medium">{estimatedDelivery}</span>
                    </div>
                    
                    <Separator className="bg-border/50 my-4" />
                    
                    <div className="flex justify-between items-center text-lg">
                      <span className="font-bold font-serif">Estimated Total</span>
                      <span className="font-bold font-serif text-primary text-2xl">₹{subtotal}</span>
                    </div>
                  </div>

                  {(anyNeedsAdvance || (liveStock?.settings.enabled && preferredDeliveryDate && preferredDeliveryDate > liveStock.todayDate)) && liveStock?.settings.advanceBookingEnabled && (
                    <div className="mt-5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs text-indigo-950 dark:text-indigo-100">
                      <p className="flex items-center gap-1.5 font-semibold">
                        <CalendarClock className="h-4 w-4 shrink-0" />
                        {preferredDeliveryDate && preferredDeliveryDate > liveStock.todayDate
                          ? `Advance Booking for ${liveStock.advanceDates.find((d) => d.date === preferredDeliveryDate)?.label ?? preferredDeliveryDate}`
                          : 'Advance Booking Scheduled'}
                      </p>
                      <p className="mt-1 opacity-90">
                        {anyNeedsAdvance
                          ? `Your cart includes items sold out for today. At checkout you can choose Tomorrow or up to ${liveStock.settings.advanceBookingDays} days ahead.`
                          : 'Your selected future delivery date will be pre-selected at checkout.'}
                      </p>
                      {!anyNeedsAdvance && preferredDeliveryDate && (
                        <button
                          type="button"
                          onClick={() => setPreferredDeliveryDate(null)}
                          className="mt-1.5 underline font-semibold text-primary"
                        >
                          Switch back to Today
                        </button>
                      )}
                      {liveStock.advanceCoupons.length > 0 && (
                        <p className="mt-1.5 flex items-center gap-1 font-semibold text-primary">
                          <TicketPercent className="h-3.5 w-3.5 shrink-0" />
                          Use {liveStock.advanceCoupons[0].code} ({formatAdvanceCouponSummary(liveStock.advanceCoupons[0])}) at checkout!
                        </p>
                      )}
                    </div>
                  )}
                  
                  <Link href="/checkout">
                    <Button size="lg" className="w-full mt-8 h-14 rounded-xl text-lg shadow-[0_0_20px_rgba(212,175,55,0.15)]">
                      {t('cartCheckoutLabel')}
                      <ArrowRight className="ml-2 h-5 w-5" />
                    </Button>
                  </Link>
                  
                  <p className="text-xs text-center text-muted-foreground mt-6 leading-relaxed">
                    Delivery is ₹10 per kilometer from the Sri Keerthi Function Hall hub. The fee is calculated at checkout.
                  </p>
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
