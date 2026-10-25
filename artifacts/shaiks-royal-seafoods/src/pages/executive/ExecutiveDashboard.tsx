import { usePageContent } from '@/lib/pageContent';
import { PageImageBanner } from '@/components/PageImageBanner';
import React from 'react';
import { useRequireAuth } from '@/hooks/useAuthGuard';
import { UserRole, useGetMyDeliveries, useGetMyAssignmentOffers, useRespondToAssignmentOffer, getGetMyAssignmentOffersQueryKey, getGetMyDeliveriesQueryKey } from '@workspace/api-client-react';
import { User as UserIcon2 } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Link } from 'wouter';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { MapPin, Navigation, IndianRupee, LogOut, PackageCheck, Phone, Bell } from 'lucide-react';
import { LogoutConfirmation } from '@/components/LogoutConfirmation';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

const EXECUTIVE_REJECTION_REASONS = [
  ['schedule_conflict', 'Schedule conflict'],
  ['vehicle_issue', 'Vehicle problem'],
  ['outside_delivery_area', 'Outside my delivery area'],
  ['unable_to_contact_customer', 'Unable to contact the customer'],
  ['personal_emergency', 'Personal emergency'],
  ['other', 'Other reason'],
] as const;

export default function ExecutiveDashboard() {
  const t = usePageContent();
  const { user } = useRequireAuth([UserRole.executive]);
  const queryClient = useQueryClient();
  const [declineDialog, setDeclineDialog] = React.useState<{ orderId: number; offerId: number } | null>(null);
  const [declineReason, setDeclineReason] = React.useState('');
  const [declineCustomReason, setDeclineCustomReason] = React.useState('');
  const dashboardDate = format(new Date(), 'yyyy-MM-dd');
  const deliveriesQueryKey = getGetMyDeliveriesQueryKey({ date: dashboardDate });
  const { data: deliveries, isLoading } = useGetMyDeliveries(
    { date: dashboardDate },
    { query: {
      queryKey: deliveriesQueryKey,
      refetchInterval: 10_000,
      refetchOnWindowFocus: true,
    } },
  );
  const { data: assignmentOffers, isLoading: loadingOffers } = useGetMyAssignmentOffers({
    query: { queryKey: getGetMyAssignmentOffersQueryKey(), refetchInterval: 12_000 },
  });
  const respondToOffer = useRespondToAssignmentOffer();

  const handleOfferResponse = (
    orderId: number,
    offerId: number,
    response: 'accept' | 'reject',
    reason?: string,
    customReason?: string,
  ) => {
    respondToOffer.mutate(
      {
        id: orderId,
        offerId,
        data: {
          response,
          ...(response === 'reject' ? {
            reason: reason as typeof EXECUTIVE_REJECTION_REASONS[number][0],
            customReason: customReason?.trim() || undefined,
          } : {}),
        },
      },
      {
        onSuccess: () => {
          toast.success(response === 'accept' ? 'Accepted. The order is packed; start the trip when you are ready to leave.' : 'Offer rejected. The admin has been notified.');
          void queryClient.invalidateQueries({ queryKey: deliveriesQueryKey });
          void queryClient.invalidateQueries({ queryKey: getGetMyAssignmentOffersQueryKey() });
          if (response === 'reject') setDeclineDialog(null);
        },
        onError: (error: any) => toast.error(error?.error || 'Could not respond to this delivery offer'),
      },
    );
  };

  const activeDeliveries = deliveries?.filter(d => ['assigned', 'out_for_delivery'].includes(d.status)) || [];
  const completedDeliveries = deliveries?.filter(d => d.status === 'delivered') || [];
  
  // Calculate earnings from completed only, or all assigned if that's the metric.
  // The API executive stats usually aggregate this, but we can do it here.
  const cashToCollect = activeDeliveries.filter(d => d.paymentMethod === 'cod').reduce((sum, d) => sum + d.total, 0);
  const cashCollected = completedDeliveries.filter(d => d.paymentMethod === 'cod').reduce((sum, d) => sum + d.total, 0);
  const fuelEarned = completedDeliveries.reduce((sum, d) => sum + d.deliveryCharge, 0);

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {/* Mobile-friendly header */}
      <header className="bg-card border-b border-border/50 sticky top-0 z-10 px-4 py-4 flex justify-between items-center">
        <div>
          <h1 className="font-serif text-xl font-bold text-primary">{t('executivePortalTitle')}</h1>
          <p className="text-xs text-muted-foreground">Hi, {user?.name}</p>
        </div>
        <LogoutConfirmation
          trigger={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Log out"
              className="text-muted-foreground hover:text-destructive hover:bg-destructive/10"
            >
              <LogOut className="h-5 w-5" />
            </Button>
          }
        />
        <Link href="/notifications" aria-label="Notifications" className="rounded-md p-2 text-muted-foreground hover:bg-secondary hover:text-primary">
          <Bell className="h-5 w-5" />
        </Link>
      </header>

      <div className="p-4 flex-1 space-y-6">
        <PageImageBanner src={t('executiveDashboardImage')} label="Delivery operations" className="mb-0" />
        <p className="text-sm text-muted-foreground">{t('executiveDashboardSubtitle')}</p>
        {/* Earnings Summary */}
        <div className="grid grid-cols-2 gap-4">
          <Card className="bg-card border-border/50">
            <CardContent className="p-4 text-center">
              <PackageCheck className="h-5 w-5 text-green-500 mx-auto mb-2" />
              <p className="text-2xl font-bold font-serif">{completedDeliveries.length}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Delivered</p>
            </CardContent>
          </Card>
          <Card className="bg-card border-border/50">
            <CardContent className="p-4 text-center">
              <Navigation className="h-5 w-5 text-blue-500 mx-auto mb-2" />
              <p className="text-2xl font-bold font-serif">{activeDeliveries.length}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Remaining</p>
            </CardContent>
          </Card>
          <Card className="bg-card border-border/50 col-span-2">
            <CardContent className="p-4 flex justify-around items-center">
              <div className="text-center">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Cash to Drop</p>
                <p className="text-xl font-bold text-primary flex items-center justify-center gap-1">
                  <IndianRupee className="h-4 w-4" />{cashCollected}
                </p>
              </div>
              <div className="h-8 w-px bg-border/50"></div>
              <div className="text-center">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Fuel Earned</p>
                <p className="text-xl font-bold text-green-500 flex items-center justify-center gap-1">
                  <IndianRupee className="h-4 w-4" />{fuelEarned}
                </p>
              </div>
            </CardContent>
          </Card>
        </div>

        <section>
          <h2 className="mb-4 flex items-center gap-2 font-serif text-lg font-bold">
            Delivery requests
            <Badge variant="secondary" className="ml-auto">
              {assignmentOffers?.filter((item) => item.offer.status === 'offered').length ?? 0} waiting
            </Badge>
          </h2>
          <div className="space-y-3">
            {loadingOffers ? (
              <p className="py-5 text-center text-sm text-muted-foreground">Loading delivery requests...</p>
            ) : !assignmentOffers?.length ? (
              <div className="rounded-xl border border-border/50 bg-card p-5 text-sm text-muted-foreground">
                No delivery requests right now.
              </div>
            ) : (
              assignmentOffers.map(({ offer, order }) => (
                <Card key={offer.id} className="border-primary/20 bg-card">
                  <CardContent className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-semibold">Order #{order.id}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {format(new Date(order.deliveryDate), 'MMM d')} · {order.timeslotLabel}
                        </p>
                      </div>
                      <Badge variant="outline" className="capitalize">{offer.status}</Badge>
                    </div>
                    <div className="rounded-md border border-border/50 bg-background p-3 text-sm text-muted-foreground">
                      {order.deliveryAddress}
                    </div>
                    <div className="rounded-md border border-border/50 bg-background p-3 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold">{order.customerName}</p>
                          <a href={`tel:${order.customerPhone}`} className="text-primary hover:underline">
                            {order.customerPhone}
                          </a>
                        </div>
                        <a href={`tel:${order.customerPhone}`} aria-label={`Call ${order.customerName}`} className="rounded-md border p-2 text-primary">
                          <Phone className="h-4 w-4" />
                        </a>
                      </div>
                      <div className="mt-3 border-t border-border/50 pt-3">
                        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Order items</p>
                        <ul className="space-y-1">
                          {order.items.map((item) => (
                            <li key={item.id} className="flex justify-between gap-3">
                              <span>{item.productName} · {item.packLabel ?? `${item.weightKg} KG`}</span>
                              <span className="whitespace-nowrap">₹{item.total}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <p className="mt-3 border-t border-border/50 pt-3 text-sm font-semibold text-green-600">
                        Petrol incentive: ₹{order.deliveryCharge}
                      </p>
                    </div>
                    {offer.status === 'offered' ? (
                      <div className="flex gap-3">
                        <Button className="flex-1" disabled={respondToOffer.isPending} onClick={() => handleOfferResponse(order.id, offer.id, 'accept')}>
                          Accept
                        </Button>
                        <Button className="flex-1" variant="outline" disabled={respondToOffer.isPending} onClick={() => {
                          setDeclineReason('');
                          setDeclineCustomReason('');
                          setDeclineDialog({ orderId: order.id, offerId: offer.id });
                        }}>
                          Reject
                        </Button>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">Accepted. The order is packed; start the trip separately when you are ready to leave.</p>
                    )}
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </section>

      {/* Accepted, active, and completed orders */}
        <div>
          <h2 className="font-serif text-lg font-bold mb-4 flex items-center gap-2">
            Accepted & active orders
            <Badge variant="secondary" className="ml-auto">{activeDeliveries.length} Remaining</Badge>
          </h2>

          <div className="space-y-4">
            {isLoading ? (
              <div className="text-center py-8 text-muted-foreground text-sm">Loading trips...</div>
            ) : activeDeliveries.length === 0 ? (
              <div className="text-center py-12 bg-card rounded-xl border border-border/50">
                <Navigation className="h-10 w-10 text-muted-foreground mx-auto mb-3 opacity-50" />
                <p className="text-muted-foreground">{t('executiveEmptyText')}</p>
                <p className="text-xs text-muted-foreground mt-1">You're all caught up!</p>
              </div>
            ) : (
              activeDeliveries.map(delivery => (
                <Link key={delivery.id} href={`/executive/orders/${delivery.id}`} className="block">
                  <Card className="bg-card border-primary/20 hover:border-primary/50 transition-colors shadow-lg shadow-black/20">
                    <CardHeader className="p-4 border-b border-border/50 bg-secondary/10 flex flex-row items-start justify-between space-y-0">
                      <div>
                        <CardTitle className="text-base font-bold text-foreground">Order #{delivery.id}</CardTitle>
                        <p className="text-xs text-muted-foreground mt-1">
                          {format(parseISO(delivery.deliveryDate), 'MMM d')} · {delivery.timeslotLabel}
                        </p>
                        <p className="text-xs font-medium text-primary mt-1">Collect: ₹{delivery.paymentMethod === 'cod' ? delivery.total : '0 (Paid)'}</p>
                      </div>
                      <Badge variant="outline" className={`uppercase text-[10px] ${delivery.status === 'out_for_delivery' ? 'bg-orange-500/20 text-orange-500 border-orange-500/30' : 'bg-indigo-500/20 text-indigo-500 border-indigo-500/30'}`}>
                        {delivery.status === 'assigned' ? 'Accepted · Packed' : 'Out for delivery'}
                      </Badge>
                    </CardHeader>
                    <CardContent className="p-4 space-y-3">
                      <div className="flex items-center gap-2 text-sm text-foreground font-medium">
                        <span className="w-8 h-8 rounded bg-secondary/50 flex items-center justify-center shrink-0">
                          <UserIcon2 className="h-4 w-4 text-muted-foreground" />
                        </span>
                        <div>
                          <p>{delivery.customerName}</p>
                          <p className="text-xs text-muted-foreground font-normal flex items-center gap-1">
                            <Phone className="h-3 w-3" /> {delivery.customerPhone}
                          </p>
                        </div>
                      </div>
                      
                      <div className="bg-background border border-border/50 rounded p-3 flex gap-2 items-start">
                        <MapPin className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                        <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
                          {delivery.deliveryAddress}
                        </p>
                      </div>

                      <p className="text-xs font-medium text-primary">
                        {delivery.status === 'out_for_delivery'
                          ? 'Trip started. At the customer’s door, enter the OTP they provide to complete this order.'
                          : 'Accepted and packed. Open this order, then tap Start Trip when you leave.'}
                      </p>

                      <Button variant="ghost" className="w-full bg-primary/5 text-primary hover:bg-primary/10 hover:text-primary h-10 text-sm">
                        {delivery.status === 'out_for_delivery' ? 'Open · Enter delivery OTP' : 'Open · Start trip'}
                        <ArrowRightCircle className="h-4 w-4 ml-2" />
                      </Button>
                    </CardContent>
                  </Card>
                </Link>
              ))
            )}
          </div>
          
          {completedDeliveries.length > 0 && (
            <div className="mt-8">
              <h3 className="font-serif text-md font-bold mb-4 text-muted-foreground">Completed Today</h3>
              <div className="space-y-3">
                {completedDeliveries.map(delivery => (
                  <Card key={delivery.id} className="bg-card border-border/50 opacity-70">
                    <CardContent className="p-4 flex justify-between items-center">
                      <div>
                        <p className="text-sm font-bold">#{delivery.id} - {delivery.customerName}</p>
                        <p className="text-xs text-muted-foreground">Earned: ₹{delivery.deliveryCharge}</p>
                      </div>
                      <Badge variant="outline" className="bg-green-500/10 text-green-500 border-green-500/20 text-[10px] uppercase">
                        Delivered
                      </Badge>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      <Dialog open={!!declineDialog} onOpenChange={(open) => !open && setDeclineDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject delivery request</DialogTitle>
            <DialogDescription>
              The reason is sent to the admin only. The customer’s order status will not change.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label className="text-sm font-medium">Reason</label>
            <Select value={declineReason} onValueChange={setDeclineReason}>
              <SelectTrigger>
                <SelectValue placeholder="Choose a reason" />
              </SelectTrigger>
              <SelectContent>
                {EXECUTIVE_REJECTION_REASONS.map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {declineReason === 'other' && (
              <Textarea
                value={declineCustomReason}
                onChange={(event) => setDeclineCustomReason(event.target.value)}
                maxLength={500}
                placeholder="Write the reason for the admin"
                rows={4}
              />
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeclineDialog(null)}>Keep request</Button>
            <Button
              variant="destructive"
              onClick={() => declineDialog && handleOfferResponse(
                declineDialog.orderId,
                declineDialog.offerId,
                'reject',
                declineReason,
                declineCustomReason,
              )}
              disabled={respondToOffer.isPending || !declineReason || (declineReason === 'other' && !declineCustomReason.trim())}
            >
              {respondToOffer.isPending ? 'Sending…' : 'Reject request'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// Dummy import to make the compiler happy until next file
import { ArrowRightCircle } from 'lucide-react';
