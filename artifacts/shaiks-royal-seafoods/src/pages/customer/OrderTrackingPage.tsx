import { useState } from 'react';
import { usePageContent } from '@/lib/pageContent';
import { PageImageBanner } from '@/components/PageImageBanner';
import { Navbar } from '@/components/Navbar';
import { useRequireAuth } from '@/hooks/useAuthGuard';
import { UserRole, useGetOrder, useListOrderStatusHistory, getListOrderStatusHistoryQueryKey, useGetCustomerDeliveryCode, getGetCustomerDeliveryCodeQueryKey, useGetContent } from '@workspace/api-client-react';
import { useParams, Link } from 'wouter';
import { format } from 'date-fns';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { ArrowLeft, CheckCircle2, Clock, Truck, Package, PackageCheck, MapPin, ReceiptText, Calendar, Phone, XCircle, Lock } from 'lucide-react';
import { resolveCustomerMessage, type CustomerMessageCatalog } from '@/lib/customerMessages';
import { CancelOrderDialog, isCustomerCancellable } from '@/components/customer/CancelOrderDialog';

export default function OrderTrackingPage() {
  const t = usePageContent();
  const { user } = useRequireAuth();
  const { id } = useParams();
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const { data: customerMessages } = useGetContent<CustomerMessageCatalog>('customer_messages');
  
  const { data: order, isLoading } = useGetOrder(Number(id), { 
    query: { enabled: !!id, queryKey: ['getOrder', id], refetchInterval: 15_000 } 
  });
  const { data: statusHistory } = useListOrderStatusHistory(Number(id), {
    query: { queryKey: getListOrderStatusHistoryQueryKey(Number(id)), enabled: !!id, refetchInterval: 15_000 },
  });
  const isCustomer = user?.role === UserRole.customer;
  const canShowDeliveryCode = ['pending', 'confirmed', 'assigned', 'out_for_delivery'].includes(order?.status ?? '');
  const deliveryCodeQuery = useGetCustomerDeliveryCode(Number(id), {
    query: {
      enabled: !!id && isCustomer && canShowDeliveryCode,
      queryKey: getGetCustomerDeliveryCodeQueryKey(Number(id)),
      refetchInterval: canShowDeliveryCode && isCustomer ? 8_000 : false,
    },
  });

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'pending': return 'bg-yellow-500/20 text-yellow-500 border-yellow-500/30';
      case 'confirmed': return 'bg-blue-500/20 text-blue-500 border-blue-500/30';
      case 'assigned': return 'bg-indigo-500/20 text-indigo-500 border-indigo-500/30';
      case 'out_for_delivery': return 'bg-orange-500/20 text-orange-500 border-orange-500/30';
      case 'delivered': return 'bg-green-500/20 text-green-500 border-green-500/30';
      case 'cancelled': return 'bg-red-500/20 text-red-500 border-red-500/30';
      case 'rejected': return 'bg-red-500/20 text-red-500 border-red-500/30';
      default: return 'bg-secondary text-secondary-foreground border-border';
    }
  };

  const getStatusLabel = (status: string) => {
    if (status === 'rejected') return 'Not Accepted';
    if (status === 'assigned') return 'Packed';
    if (status === 'out_for_delivery') return 'Out for Delivery';
    return status.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  };

  const steps = [
    { id: 'pending', icon: Clock, label: 'Order Placed' },
    { id: 'confirmed', icon: CheckCircle2, label: 'Confirmed' },
    { id: 'assigned', icon: Package, label: 'Packed' },
    { id: 'out_for_delivery', icon: Truck, label: 'Out for Delivery' },
    { id: 'delivered', icon: PackageCheck, label: 'Delivered' }
  ];

  const currentStepIndex = steps.findIndex(s => s.id === order?.status);
  
  const isRejected = order?.status === 'rejected';
  const isCancelled = order?.status === 'cancelled' || isRejected;
  const cancellable = isCustomer && isCustomerCancellable(order?.status);
  const rejectionReason = statusHistory
    ?.find((entry) => entry.toStatus === 'rejected')
    ?.note?.replace(/^Order rejected by admin:\s*/, '');
  const cancellationNote = statusHistory
    ?.find((entry) => entry.toStatus === 'cancelled')
    ?.note;
  const cancellationReason =
    order?.cancellationReason ??
    (cancellationNote && cancellationNote !== 'Order cancelled by customer'
      ? cancellationNote.replace(/^Order cancelled by customer:\s*/, '')
      : null);
  const statusMessage = order?.status === 'pending'
    ? resolveCustomerMessage(customerMessages, 'order_received')
    : order?.status === 'confirmed'
      ? resolveCustomerMessage(customerMessages, 'order_confirmation')
      : order?.status === 'assigned'
        ? resolveCustomerMessage(customerMessages, 'order_processing')
        : order?.status === 'out_for_delivery'
          ? resolveCustomerMessage(customerMessages, 'order_out_for_delivery')
          : order?.status === 'delivered'
            ? resolveCustomerMessage(customerMessages, 'order_delivered')
            : isCancelled
              ? resolveCustomerMessage(customerMessages, 'order_cancelled')
              : '';

  if (isLoading) return <div className="min-h-screen bg-background pt-20 text-center text-muted-foreground">Loading...</div>;
  if (!order) return <div className="min-h-screen bg-background pt-20 text-center text-muted-foreground">Order not found</div>;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />
      
      <div className="container mx-auto px-4 py-8 max-w-4xl flex-1">
        <PageImageBanner src={t('trackingImage')} label="Delivery tracking" />
        <Link href="/orders" className="inline-flex items-center text-muted-foreground hover:text-primary mb-6 transition-colors">
          <ArrowLeft className="h-4 w-4 mr-2" /> {t('trackingBackLabel')}
        </Link>
        
        <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-8 gap-4">
          <div>
            <h1 className="font-serif text-3xl font-bold text-foreground">Order #{order.id}</h1>
            <p className="text-muted-foreground mt-1">Placed on {format(new Date(order.createdAt), 'MMMM dd, yyyy - hh:mm a')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {cancellable ? (
              <Button
                variant="outline"
                size="sm"
                data-testid="button-cancel-order-tracking"
                className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:border-destructive/60 gap-2"
                onClick={() => setCancelDialogOpen(true)}
              >
                <XCircle className="h-4 w-4" />
                Cancel Order
              </Button>
            ) : isCustomer && !isCancelled && order.status !== 'delivered' ? (
              <span
                data-testid="tracking-cancel-locked-pill"
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-400"
              >
                <Lock className="h-3.5 w-3.5 shrink-0" />
                {order.status === 'assigned'
                  ? 'Order packed · Cancellation locked'
                  : 'Out for delivery · Cancellation locked'}
              </span>
            ) : null}
            <Badge variant="outline" className={`${getStatusColor(order.status)} text-sm px-4 py-1.5 uppercase tracking-wider`}>
              {getStatusLabel(order.status)}
            </Badge>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* Main Content - Tracking & Items */}
          <div className="lg:col-span-2 space-y-8">
            
            {/* Tracking Timeline */}
            <Card className="bg-card border-primary/20">
              <CardHeader className="border-b border-border/50 bg-secondary/10">
                <CardTitle className="font-serif">{t('trackingTitle')}</CardTitle>
                {!isCancelled && (
                  <p className="text-sm text-muted-foreground">{statusMessage || t('trackingSubtitle')}</p>
                )}
              </CardHeader>
              <CardContent className="p-8">
                {isCustomer && !isCancelled && !cancellable && order.status !== 'delivered' && (
                  <div
                    data-testid="tracking-cancel-locked-banner"
                    className="mb-6 flex items-start gap-2.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200/90"
                  >
                    <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <span>
                      {order.status === 'assigned'
                        ? "You can't cancel this order after the product is packed."
                        : "Your order is out for delivery — cancellation is no longer available."}
                    </span>
                  </div>
                )}
                {isCancelled ? (
                  <div className="text-center py-8">
                    <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-destructive/10 text-destructive mb-4">
                      <CheckCircle2 className="h-8 w-8" />
                    </div>
                    <h3 className="text-xl font-bold text-destructive">{isRejected ? 'Order Not Accepted' : 'Order Cancelled'}</h3>
                    <p className="text-muted-foreground">
                      {isRejected ? 'The store could not accept this order.' : 'This order has been cancelled.'}
                    </p>
                    {isRejected && rejectionReason && (
                      <p className="mx-auto mt-4 max-w-lg rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-left text-sm">
                        <span className="font-semibold">Reason from the store: </span>{rejectionReason}
                      </p>
                    )}
                    {!isRejected && cancellationReason && (
                      <p className="mx-auto mt-4 max-w-lg rounded-lg border border-border/60 bg-secondary/20 p-4 text-left text-sm">
                        <span className="font-semibold">Cancellation reason: </span>{cancellationReason}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="relative">
                    <div className="absolute left-6 top-6 bottom-6 w-0.5 bg-border/50"></div>
                    
                    <div className="space-y-8 relative">
                      {steps.map((step, index) => {
                        const isCompleted = currentStepIndex >= index;
                        const isCurrent = currentStepIndex === index;
                        
                        return (
                          <div key={step.id} className="flex items-start gap-6">
                            <div className={`relative z-10 flex items-center justify-center w-12 h-12 rounded-full border-2 transition-colors ${
                              isCompleted ? 'bg-primary border-primary text-primary-foreground' : 'bg-background border-border text-muted-foreground'
                            } ${isCurrent ? 'shadow-[0_0_15px_rgba(212,175,55,0.4)] ring-4 ring-primary/20' : ''}`}>
                              <step.icon className="h-5 w-5" />
                            </div>
                            <div className="pt-3 flex-1">
                              <h4 className={`text-lg font-bold ${isCompleted ? 'text-foreground' : 'text-muted-foreground'}`}>
                                {step.label}
                              </h4>
                              {isCurrent && order.executiveName && order.status === 'out_for_delivery' && (
                                <p className="text-sm text-primary mt-1 flex items-center gap-1">
                                  <Truck className="h-3.5 w-3.5" /> 
                                  Out for delivery by {order.executiveName}
                                </p>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
                {!isCancelled && canShowDeliveryCode && isCustomer && (
                  <div data-testid="customer-delivery-code-panel" className="mt-8 rounded-xl border border-primary/30 bg-primary/5 p-5">
                    <div className="flex items-start gap-3">
                      <div className="rounded-lg bg-primary/10 p-2 text-primary"><Truck className="h-5 w-5" /></div>
                      <div className="min-w-0 flex-1">
                        <h3 className="font-semibold">Delivery confirmation code</h3>
                        <p className="mt-1 text-sm text-muted-foreground">Your code is ready for this order. Keep it private and show it to your delivery executive when the order arrives.</p>
                        {deliveryCodeQuery.isLoading ? (
                          <div className="mt-4 h-12 max-w-xs animate-pulse rounded-lg bg-secondary/70" aria-label="Checking for delivery code" />
                        ) : deliveryCodeQuery.isError ? (
                          <p role="alert" className="mt-3 text-sm text-destructive">The code could not be checked. This page will keep checking while the order is out for delivery.</p>
                        ) : deliveryCodeQuery.data?.code ? (
                          <p data-testid="customer-delivery-code" className="mt-4 inline-flex rounded-lg border border-primary/25 bg-background px-5 py-3 font-mono text-2xl font-bold tracking-[0.35em] text-primary">
                            {deliveryCodeQuery.data.code}
                          </p>
                        ) : (
                          <p className="mt-3 text-sm text-muted-foreground">A delivery code is not available yet. Refresh this order page or contact the store.</p>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {!!statusHistory?.length && (
              <Card className="bg-card border-border/50">
                <CardHeader className="border-b border-border/50">
                  <CardTitle className="font-serif text-lg">Order activity</CardTitle>
                </CardHeader>
                <CardContent className="divide-y divide-border/50 p-0">
                  {statusHistory.map((entry) => (
                    <div key={entry.id} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <p className="font-medium">{getStatusLabel(entry.toStatus)}</p>
                        <p className="text-sm text-muted-foreground">{entry.note}</p>
                        {entry.changedByName && <p className="mt-1 text-xs text-muted-foreground">Updated by {entry.changedByName}</p>}
                      </div>
                      <time className="text-xs text-muted-foreground">{format(new Date(entry.createdAt), 'MMM d, yyyy · h:mm a')}</time>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* Items */}
            <Card className="bg-card border-border/50">
              <CardHeader className="border-b border-border/50">
                <CardTitle className="font-serif flex items-center gap-2">
                  <Package className="h-5 w-5 text-primary" /> Order Items
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="divide-y divide-border/50">
                  {order.items.map((item) => (
                    <div key={item.id} className="flex justify-between items-center p-6">
                      <div>
                        <h4 className="font-bold text-foreground text-lg">{item.productName}</h4>
                        <p className="text-muted-foreground mt-1">{item.packLabel ? `${item.packLabel} pack` : `₹${item.pricePerKg} / KG`}</p>
                      </div>
                      <div className="text-right">
                        <div className="font-mono text-sm bg-secondary/50 px-3 py-1 rounded text-muted-foreground mb-1 inline-block">
                          {item.weightKg} KG
                        </div>
                        <p className="font-bold text-lg text-primary">₹{item.total}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

          </div>

          {/* Sidebar - Details */}
          <div className="space-y-8">
            
            <Card className="bg-card border-border/50">
              <CardHeader className="border-b border-border/50 bg-secondary/10">
                <CardTitle className="font-serif flex items-center gap-2 text-lg">
                  <ReceiptText className="h-4 w-4 text-primary" /> Payment Summary
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 space-y-4">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span>₹{order.subtotal}</span>
                </div>
                {order.couponDiscount > 0 && (
                  <div className="flex justify-between text-sm text-success">
                    <span>Coupon {order.couponCode}</span>
                    <span>−₹{order.couponDiscount}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Delivery Charge ({order.distanceKm} km)</span>
                  <span>₹{order.deliveryCharge}</span>
                </div>
                <Separator className="bg-border/50" />
                <div className="flex justify-between items-center">
                  <span className="font-bold font-serif">Total</span>
                  <span className="font-bold font-serif text-xl text-primary">₹{order.total}</span>
                </div>

                <div className="pt-4 mt-4 border-t border-border/50 space-y-3">
                  <div>
                    <p className="text-xs text-muted-foreground mb-1">Payment Method</p>
                    <p className="font-medium uppercase">{order.paymentMethod === 'cod' ? 'Cash on Delivery' : 'Online (UPI)'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground mb-1">Payment Status</p>
                    <Badge variant="outline" className={order.paymentStatus === 'paid' ? 'bg-green-500/10 text-green-500 border-green-500/20' : 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20'}>
                      {order.paymentStatus.toUpperCase()}
                    </Badge>
                  </div>
                  {order.razorpayPaymentId && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-1">Transaction Reference</p>
                      <p className="font-mono text-xs text-foreground break-all">{order.razorpayPaymentId}</p>
                    </div>
                  )}
                  {order.refundStatus && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-1">Refund Status</p>
                      <Badge variant="outline" className={order.refundStatus === 'failed' ? 'bg-red-500/10 text-red-500 border-red-500/20' : 'bg-blue-500/10 text-blue-500 border-blue-500/20'}>
                        {order.refundStatus === 'processed'
                          ? 'Refunded'
                          : order.refundStatus === 'initiated'
                            ? 'Refund initiated · 5–7 business days'
                            : 'Refund needs support follow-up'}
                      </Badge>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card border-border/50">
              <CardHeader className="border-b border-border/50">
                <CardTitle className="font-serif text-lg">Delivery Details</CardTitle>
              </CardHeader>
              <CardContent className="p-6 space-y-6">
                <div>
                  <p className="text-xs text-muted-foreground mb-2 flex items-center gap-1"><MapPin className="h-3 w-3" /> Address</p>
                  <p className="font-medium text-sm leading-relaxed">{order.deliveryAddress}</p>
                  {order.recipientName && (
                    <p className="mt-2 text-sm text-muted-foreground">
                      Deliver to: <span className="font-medium text-foreground">{order.recipientName}</span>
                    </p>
                  )}
                </div>
                {(order.status === 'assigned' || order.status === 'out_for_delivery' || order.status === 'delivered') && order.executiveName && (
                  <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                    <p className="text-sm font-semibold">Delivery executive: {order.executiveName}</p>
                    {order.executivePhone && (
                      <a
                        href={`tel:${order.executivePhone}`}
                        className="mt-2 inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"
                      >
                        <Phone className="h-4 w-4" /> Call delivery executive
                      </a>
                    )}
                  </div>
                )}
                
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-muted-foreground mb-1 flex items-center gap-1"><Calendar className="h-3 w-3" /> Date</p>
                    <p className="font-medium text-sm">{format(new Date(order.deliveryDate), 'MMM dd')}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground mb-1 flex items-center gap-1"><Clock className="h-3 w-3" /> Slot</p>
                    <p className="font-medium text-sm">{order.timeslotLabel}</p>
                  </div>
                </div>

                {order.notes && (
                  <div>
                    <p className="text-xs text-muted-foreground mb-2">Instructions</p>
                    <p className="text-sm bg-secondary/30 p-3 rounded border border-border/50 italic text-muted-foreground">
                      "{order.notes}"
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

          </div>
        </div>
      </div>

      <CancelOrderDialog
        open={cancelDialogOpen}
        orderId={order.id}
        paymentMethod={order.paymentMethod}
        onOpenChange={setCancelDialogOpen}
      />
    </div>
  );
}
