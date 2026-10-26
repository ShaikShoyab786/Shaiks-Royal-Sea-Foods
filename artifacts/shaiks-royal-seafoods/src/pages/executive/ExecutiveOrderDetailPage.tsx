import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { usePageContent } from '@/lib/pageContent';
import { PageImageBanner } from '@/components/PageImageBanner';
import { useRequireAuth } from '@/hooks/useAuthGuard';
import { useParams, Link } from 'wouter';
import { 
  UserRole, 
  useGetOrder, 
  useUpdateOrderStatus,
  useRequestDeliveryOtp,
  useVerifyDeliveryOtp,
  OrderStatusUpdateStatus,
  getGetMyDeliveriesQueryKey,
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Form, FormControl, FormField, FormItem, FormMessage } from '@/components/ui/form';
import { ArrowLeft, MapPin, Phone, IndianRupee, Navigation, CheckCircle2, Box } from 'lucide-react';
import { InstallAppButton } from '@/components/PwaInstallExperience';

const deliveryCodeSchema = z.object({ code: z.string().optional() });

export default function ExecutiveOrderDetailPage() {
  const t = usePageContent();
  useRequireAuth([UserRole.executive]);
  const { id } = useParams();
  const orderId = Number(id);
  const queryClient = useQueryClient();
  const [cashReceived, setCashReceived] = useState(false);
  const verificationForm = useForm<z.infer<typeof deliveryCodeSchema>>({
    resolver: zodResolver(deliveryCodeSchema),
    defaultValues: { code: '' },
  });
  
  const { data: order, isLoading } = useGetOrder(orderId, {
    query: { enabled: !!orderId, queryKey: ['getOrder', orderId], refetchInterval: 5000 }
  });

  const updateStatusMutation = useUpdateOrderStatus();
  const requestDeliveryOtpMutation = useRequestDeliveryOtp();
  const verifyDeliveryOtpMutation = useVerifyDeliveryOtp();

  const handleUpdateStatus = (newStatus: OrderStatusUpdateStatus) => {
    updateStatusMutation.mutate(
      { id: orderId, data: { status: newStatus } },
      {
        onSuccess: (updated) => {
          toast.success(`Marked as ${newStatus.replace('_', ' ')}`);
          queryClient.setQueryData(['getOrder', orderId], updated);
          // Invalidate list
          void queryClient.invalidateQueries({ queryKey: getGetMyDeliveriesQueryKey() });
        },
        onError: (err: any) => toast.error(err.error || 'Failed to update')
      }
    );
  };

  const ensureLegacyDeliveryCode = () => {
    requestDeliveryOtpMutation.mutate(
      { id: orderId },
      {
        onSuccess: (result) => {
          void queryClient.invalidateQueries({ queryKey: ['getOrder', orderId] });
          toast.success(result.message);
        },
        onError: (err: any) => toast.error(err?.data?.error || err?.error || 'Could not prepare the delivery code'),
      },
    );
  };

  const handleVerifyDelivery = (values: z.infer<typeof deliveryCodeSchema>) => {
    const code = values.code?.trim();
    const codeAlreadyVerified = Boolean(order?.deliveryCodeVerified);
    if (!codeAlreadyVerified && !/^\d{6}$/.test(code ?? '')) {
      toast.error('Enter the six-digit code provided by the customer');
      return;
    }
    verifyDeliveryOtpMutation.mutate(
      {
        id: orderId,
        data: {
          ...(codeAlreadyVerified ? {} : { code }),
          cashReceived,
        },
      },
      {
        onSuccess: (updated) => {
          queryClient.setQueryData(['getOrder', orderId], updated);
          if (updated.status === 'out_for_delivery' && updated.deliveryCodeVerified) {
            verificationForm.reset();
            setCashReceived(false);
            toast.success('Customer code verified. Collect the COD payment, then confirm delivery.');
            return;
          }
          toast.success('Delivery verified and completed');
          verificationForm.reset();
          setCashReceived(false);
          void queryClient.invalidateQueries();
        },
        onError: (err: any) => toast.error(err?.data?.error || err?.error || 'Could not verify the delivery code'),
      },
    );
  };

  const openMaps = () => {
    if (!order) return;
    const destinationUrl = `https://www.google.com/maps/dir/?api=1&destination=${order.latitude},${order.longitude}&travelmode=driving`;
    const mapWindow = window.open('about:blank', '_blank');
    if (!mapWindow) {
      window.location.assign(destinationUrl);
      return;
    }
    mapWindow.opener = null;
    if (!navigator.geolocation) {
      mapWindow.location.href = destinationUrl;
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const origin = `${coords.latitude},${coords.longitude}`;
        mapWindow.location.href = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${order.latitude},${order.longitude}&travelmode=driving`;
      },
      () => {
        mapWindow.location.href = destinationUrl;
        toast.error('Location access was unavailable; Maps opened the delivery destination without a starting point.');
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  };

  if (isLoading || !order) return <div className="p-8 text-center text-muted-foreground">Loading details...</div>;

  const isCOD = order.paymentMethod === 'cod';
  const canShowCODCollection = isCOD && (order.cashCollected || !['cancelled', 'rejected'].includes(order.status));
  const needsCollection = canShowCODCollection && !order.cashCollected;
  const isDelivered = order.status === 'delivered';

  return (
    <div className="min-h-screen bg-background flex flex-col pb-24">
      <header className="bg-card border-b border-border/50 sticky top-0 z-10 px-4 py-4 flex items-center gap-3">
        <Link href="/executive">
          <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        </Link>
        <h1 className="font-serif text-lg font-bold">Order #{order.id}</h1>
        <InstallAppButton compact />
        <Badge variant="outline" className={`ml-auto uppercase text-[10px] ${order.status === 'out_for_delivery' ? 'bg-orange-500/20 text-orange-500 border-orange-500/30' : order.status === 'delivered' ? 'bg-green-500/20 text-green-500 border-green-500/30' : 'bg-indigo-500/20 text-indigo-500 border-indigo-500/30'}`}>
          {order.status === 'assigned' ? 'Accepted · Packed' : order.status.replace(/_/g, ' ')}
        </Badge>
      </header>

      <div className="p-4 space-y-4">
        <PageImageBanner src={t('executiveOrderImage')} label="Delivery details" className="mb-0" />
        
        {/* Customer & Location */}
        <Card className="bg-card border-primary/20 shadow-lg">
          <CardContent className="p-5 space-y-4">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Customer</p>
                <h2 className="text-xl font-bold">{order.customerName}</h2>
                {order.recipientName && (
                  <p className="mt-1 text-sm text-muted-foreground">Deliver to: <span className="font-medium text-foreground">{order.recipientName}</span></p>
                )}
              </div>
              <Button data-testid="executive-call-customer" size="icon" variant="outline" className="rounded-full border-primary/50 text-primary bg-primary/5" onClick={() => window.open(`tel:${order.customerPhone}`)}>
                <Phone className="h-5 w-5" />
              </Button>
            </div>

            <div className="bg-secondary/20 p-4 rounded-xl border border-border/50 relative overflow-hidden">
              <div className="flex gap-3">
                <MapPin className="h-5 w-5 text-primary shrink-0 mt-0.5" />
                <p className="text-sm leading-relaxed z-10 relative">{order.deliveryAddress}</p>
              </div>
              
              <Button data-testid="executive-open-directions" className="w-full mt-4 bg-background border border-border text-foreground hover:bg-secondary/50 shadow-sm" onClick={openMaps}>
                <Navigation className="h-4 w-4 mr-2 text-blue-400" /> Get Directions · {order.distanceKm} km from hub
              </Button>
            </div>

            {order.notes && (
              <div className="bg-yellow-500/10 p-3 rounded border border-yellow-500/20">
                <p className="text-xs font-bold text-yellow-500 mb-1 uppercase">Delivery Note</p>
                <p className="text-sm text-muted-foreground italic">{order.notes}</p>
              </div>
            )}
          </CardContent>
        </Card>

        {order.status === 'out_for_delivery' && (
          <Card data-testid="executive-delivery-verification" className="border-primary/30 bg-card">
            <CardHeader className="border-b border-border/50 bg-primary/5 pb-3">
              <CardTitle className="font-serif text-lg flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-primary" /> Delivery verification
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Order #{order.id} · {order.customerId === null ? 'Phone order — the admin can relay the customer’s code' : 'The customer can view the code in their order page'}
              </p>
            </CardHeader>
            <CardContent className="space-y-3 p-4">
              {!order.deliveryCodeRequested && !order.deliveryCodeVerified ? (
                <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
                  <p className="text-sm text-muted-foreground">
                    This older order has no delivery code yet. Generate its order-specific code here; the customer can then view it in the app, or the admin can relay it for a phone order.
                  </p>
                  <Button
                    data-testid="executive-generate-legacy-delivery-code"
                    className="min-h-11 w-full"
                    onClick={ensureLegacyDeliveryCode}
                    disabled={requestDeliveryOtpMutation.isPending}
                  >
                    {requestDeliveryOtpMutation.isPending ? 'Preparing code…' : 'Prepare delivery code'}
                  </Button>
                </div>
              ) : order.deliveryCodeVerified && isCOD ? (
                <div className="space-y-3 rounded-xl border border-green-500/30 bg-green-500/5 p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-green-500">
                    <CheckCircle2 className="h-5 w-5" /> Customer OTP verified
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Now collect ₹{order.total} cash from the customer, then confirm below to complete this delivery.
                  </p>
                  <label className="flex items-start gap-3 text-sm">
                    <Checkbox checked={cashReceived} onCheckedChange={(checked) => setCashReceived(checked === true)} />
                    <span>I confirm I received ₹{order.total} cash from the customer.</span>
                  </label>
                  <Button
                    data-testid="executive-verify-delivery-code"
                    type="button"
                    className="min-h-11 w-full bg-green-600 text-white hover:bg-green-700"
                    disabled={verifyDeliveryOtpMutation.isPending || !cashReceived}
                    onClick={() => handleVerifyDelivery({})}
                  >
                    {verifyDeliveryOtpMutation.isPending ? 'Completing delivery…' : 'Confirm cash & complete delivery'}
                  </Button>
                </div>
              ) : (
                <Form {...verificationForm}>
                  <form onSubmit={verificationForm.handleSubmit(handleVerifyDelivery)} className="space-y-3">
                    <div>
                      <p className="font-semibold">Enter the customer’s delivery OTP</p>
                      <p className="text-sm text-muted-foreground">
                        {order.customerId === null
                          ? 'The customer tells you the six-digit OTP after the admin relays it. Verify it before collecting COD cash.'
                          : 'Ask the customer to open this order in the app and tell you the six-digit OTP. Verify it before collecting COD cash.'}
                      </p>
                    </div>
                    <FormField control={verificationForm.control} name="code" render={({ field }) => (
                      <FormItem>
                        <FormControl>
                          <input
                            {...field}
                            data-testid="executive-delivery-code-input"
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            pattern="[0-9]{6}"
                            maxLength={6}
                            aria-label="Six-digit delivery confirmation code"
                            placeholder="Enter 6-digit OTP"
                            className="h-12 w-full rounded-md border border-input bg-background px-4 text-center font-mono text-xl tracking-[0.4em]"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )} />
                    <div className="flex gap-2">
                      <Button
                        data-testid="executive-verify-delivery-code"
                        type="submit"
                        className="min-h-11 flex-1 bg-green-600 text-white hover:bg-green-700"
                        disabled={verifyDeliveryOtpMutation.isPending}
                      >
                        {verifyDeliveryOtpMutation.isPending ? 'Verifying…' : isCOD ? 'Verify OTP before collecting cash' : 'Verify OTP & complete delivery'}
                      </Button>
                    </div>
                  </form>
                </Form>
              )}
            </CardContent>
          </Card>
        )}

        {/* Payment Required Card */}
        <Card className={`bg-card border-2 shadow-lg ${needsCollection && !isDelivered ? 'border-primary shadow-[0_0_20px_rgba(212,175,55,0.15)]' : 'border-border/50'}`}>
          <CardContent className="space-y-3 p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1">
                  {isCOD ? canShowCODCollection ? order.cashCollected ? 'COD cash collected' : 'COD cash to collect' : 'COD order total' : 'Online payment'}
                </p>
                <h3 className={`text-2xl font-bold font-serif flex items-center ${needsCollection ? 'text-primary' : 'text-foreground'}`}>
                  <IndianRupee className="h-5 w-5" />{order.total}
                </h3>
              </div>
              {canShowCODCollection && (
                order.cashCollected ? (
                  <div className="flex items-center text-green-500 text-sm font-bold bg-green-500/10 px-3 py-1.5 rounded-full border border-green-500/20">
                    <CheckCircle2 className="h-4 w-4 mr-1" /> Collected
                  </div>
                ) : (
                  <div className="text-xs text-muted-foreground text-right max-w-32">Confirm cash only after OTP verification</div>
                )
              )}
            </div>
            <div className="space-y-2 border-t border-border/50 pt-3 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-muted-foreground">Original product subtotal</span>
                <span>₹{order.subtotal}</span>
              </div>
              <div className={`flex justify-between gap-3 ${order.couponDiscount > 0 ? 'text-green-600' : 'text-muted-foreground'}`}>
                <span>{order.couponCode ? `Coupon ${order.couponCode}` : 'Coupon discount'}</span>
                <span>−₹{order.couponDiscount}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-muted-foreground">Discounted product subtotal</span>
                <span>₹{Math.max(0, order.subtotal - order.couponDiscount)}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-muted-foreground">Delivery fee</span>
                <span>₹{order.deliveryCharge}</span>
              </div>
              <div className="flex justify-between gap-3 border-t border-border/50 pt-2 font-semibold">
                <span>Final customer payable</span>
                <span>₹{order.total}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Package Contents */}
        <Card className="bg-card border-border/50">
          <CardHeader className="p-4 border-b border-border/50 pb-3">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <Box className="h-4 w-4 text-muted-foreground" /> Package Contents ({order.items.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-border/50">
              {order.items.map(item => (
                <div key={item.id} className="p-4 flex justify-between items-center text-sm">
                  <span className="font-medium">{item.productName}</span>
                  <span className="font-mono bg-secondary/50 px-2 py-1 rounded text-muted-foreground">{item.packLabel ?? `${item.weightKg} KG`}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

      </div>

      {/* The invitation acceptance puts the order out for delivery. Keep Start Trip only for legacy/manual assigned orders. */}
      {order.status === 'assigned' && (
        <div className="fixed bottom-0 left-0 right-0 p-4 bg-background/80 backdrop-blur-xl border-t border-border/50 z-20">
          <Button
            data-testid="executive-start-trip"
            size="lg"
            className="w-full h-14 rounded-xl text-lg shadow-[0_0_20px_rgba(212,175,55,0.2)]"
            onClick={() => handleUpdateStatus('out_for_delivery')}
            disabled={updateStatusMutation.isPending}
          >
            Start Trip
          </Button>
        </div>
      )}
    </div>
  );
}
