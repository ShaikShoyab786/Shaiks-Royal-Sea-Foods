import React, { useState } from 'react';
import { usePageContent } from '@/lib/pageContent';
import { PageImageBanner } from '@/components/PageImageBanner';
import { AdminLayout } from '@/components/AdminLayout';
import { useRequireAuth } from '@/hooks/useAuthGuard';
import { useParams, Link } from 'wouter';
import { 
  UserRole, 
  useGetOrder, 
  useUpdateOrderStatus, 
  useListExecutives,
  useCreateOrderAssignmentOffer,
  useListOrderAssignmentOffers,
  getListOrderAssignmentOffersQueryKey,
  useListOrderStatusHistory,
  getListOrderStatusHistoryQueryKey,
  useCancelOrder,
  useGetAdminManualOrderDeliveryCode,
  getGetAdminManualOrderDeliveryCodeQueryKey,
  OrderStatusUpdateStatus
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { format } from 'date-fns';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { ArrowLeft, User, MapPin, Truck, Calendar, Clock, CreditCard, Box, CheckCircle2, XCircle } from 'lucide-react';

const ADMIN_REJECTION_REASONS = [
  ['product_unavailable', 'Product unavailable right now'],
  ['no_executive_available', 'No delivery executive available'],
  ['delivery_slot_unavailable', 'Selected delivery time unavailable'],
  ['outside_delivery_area', 'Address outside our delivery area'],
  ['unable_to_fulfil', 'Unable to fulfil this order now'],
  ['order_details_issue', 'Issue with the order details'],
  ['other', 'Other reason'],
] as const;

export default function AdminOrderDetailPage() {
  const t = usePageContent();
  useRequireAuth([UserRole.admin]);
  const { id } = useParams();
  const orderId = Number(id);
  const queryClient = useQueryClient();
  const [rejectDialogOpen, setRejectDialogOpen] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [customReason, setCustomReason] = useState('');
  
  const { data: order, isLoading } = useGetOrder(orderId, {
    query: { enabled: !!orderId, queryKey: ['getOrder', orderId], refetchInterval: 5000 }
  });
  const isAdminCreatedOrder = order?.orderSource === 'admin';
  const isPhoneOnlyOrder = isAdminCreatedOrder && order?.customerId === null;
  const { data: deliveryCode } = useGetAdminManualOrderDeliveryCode(orderId, {
    query: {
      queryKey: getGetAdminManualOrderDeliveryCodeQueryKey(orderId),
      enabled: Boolean(orderId && isAdminCreatedOrder && !['delivered', 'cancelled', 'rejected'].includes(order?.status ?? '')),
      refetchInterval: 5000,
    },
  });
  
  const { data: executives } = useListExecutives();
  const updateStatusMutation = useUpdateOrderStatus();
  const offerMutation = useCreateOrderAssignmentOffer();
  const cancelMutation = useCancelOrder();
  const { data: assignmentOffers } = useListOrderAssignmentOffers(orderId, {
    query: { queryKey: getListOrderAssignmentOffersQueryKey(orderId), enabled: Boolean(orderId), refetchInterval: 10_000 },
  });
  const { data: statusHistory } = useListOrderStatusHistory(orderId, {
    query: { queryKey: getListOrderStatusHistoryQueryKey(orderId), enabled: Boolean(orderId), refetchInterval: 10_000 },
  });
  const pendingOffer = assignmentOffers?.find((offer) => offer.status === 'offered');
  const terminalNote = order?.status === 'cancelled'
    ? statusHistory?.find((entry) => entry.toStatus === 'cancelled')?.note
    : order?.status === 'rejected'
      ? statusHistory?.find((entry) => entry.toStatus === 'rejected')?.note
      : null;
  const fallbackReasonFromNote = terminalNote && terminalNote !== 'Order cancelled by customer'
    ? terminalNote.replace(/^Order (?:cancelled by customer|rejected by admin):\s*/, '').trim() || null
    : null;
  const displayCancellationReason = order?.cancellationReason ?? fallbackReasonFromNote;

  const handleStatusUpdate = (newStatus: string) => {
    updateStatusMutation.mutate(
      { id: orderId, data: { status: newStatus as OrderStatusUpdateStatus } },
      {
        onSuccess: (updated) => {
          toast.success(`Order marked as ${newStatus.replace('_', ' ')}`);
          queryClient.setQueryData(['getOrder', orderId], updated);
        },
        onError: (err: any) => toast.error(err.error || 'Failed to update status')
      }
    );
  };

  const handleAssignExecutive = (executiveId: string) => {
    offerMutation.mutate(
      { id: orderId, data: { executiveId: Number(executiveId) } },
      {
        onSuccess: () => {
          toast.success('Delivery request sent. Waiting for the executive to accept.');
          void queryClient.invalidateQueries();
        },
        onError: (err: any) => toast.error(err.error || 'Failed to send delivery request')
      }
    );
  };

  const handleRejectOrder = () => {
    if (!rejectionReason || (rejectionReason === 'other' && !customReason.trim())) {
      toast.error('Choose a rejection reason and provide the custom reason');
      return;
    }
    cancelMutation.mutate(
      {
        id: orderId,
        data: {
          reason: rejectionReason as typeof ADMIN_REJECTION_REASONS[number][0],
          customReason: customReason.trim() || undefined,
        },
      },
      {
        onSuccess: (updated) => {
          toast.success('Order rejected and the customer has been notified');
          queryClient.setQueryData(['getOrder', orderId], updated);
          void queryClient.invalidateQueries();
          setRejectDialogOpen(false);
        },
        onError: (err: any) => toast.error(err.error || 'Could not reject order'),
      },
    );
  };

  if (isLoading || !order) {
    return <AdminLayout><div className="p-8 text-muted-foreground">Loading...</div></AdminLayout>;
  }

  return (
    <AdminLayout>
      <div className="p-8 flex-1 overflow-y-auto">
        <PageImageBanner src={t('adminOrderDetailImage')} label="Order details" />
        <Link href="/admin/orders" className="inline-flex items-center text-muted-foreground hover:text-primary mb-6 transition-colors text-sm">
          <ArrowLeft className="h-4 w-4 mr-2" /> Back to Orders
        </Link>

        <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-8 gap-4">
          <div>
            <h1 className="font-serif text-3xl font-bold flex items-center gap-4">
              Order #{order.id}
              <Badge variant="outline" className="uppercase text-xs tracking-wider bg-primary/10 text-primary border-primary/20">
                {order.status === 'assigned' ? 'Executive accepted' : order.status === 'out_for_delivery' ? 'Trip started · Out for delivery' : order.status.replace(/_/g, ' ')}
              </Badge>
            </h1>
            <p className="text-muted-foreground mt-1">Placed {format(new Date(order.createdAt), 'MMM dd, yyyy - hh:mm a')}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t('adminOrderDetailSubtitle')}</p>
          </div>
          
          <div className="flex flex-wrap items-center gap-3">
            {order.status === 'pending' && (
              <Button
                onClick={() => handleStatusUpdate('confirmed')}
                disabled={updateStatusMutation.isPending}
              >
                <CheckCircle2 className="mr-2 h-4 w-4" /> Confirm order
              </Button>
            )}
            {(order.status === 'pending' || order.status === 'confirmed') && (
              <Button
                variant="outline"
                onClick={() => {
                  setRejectionReason('');
                  setCustomReason('');
                  setRejectDialogOpen(true);
                }}
                disabled={cancelMutation.isPending}
              >
                <XCircle className="mr-2 h-4 w-4" /> Reject order
              </Button>
            )}
            {order.status === 'pending' && (
              <span className="text-sm text-muted-foreground">Waiting for admin confirmation</span>
            )}
            {order.status === 'confirmed' && (
              <span className="text-sm text-muted-foreground">Confirmed; waiting for a delivery person to accept</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* Main info */}
          <div className="lg:col-span-2 space-y-6">
            {(order.status === 'cancelled' || order.status === 'rejected') && (
              <div data-testid="admin-order-cancellation-reason" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
                <p className="font-semibold text-destructive flex items-center gap-2">
                  <XCircle className="h-4 w-4 shrink-0" />
                  {order.status === 'cancelled' ? 'Order cancelled by customer' : 'Order rejected by store'}
                </p>
                <p className="mt-1.5 text-foreground">
                  <span className="font-medium text-muted-foreground">Reason: </span>
                  {displayCancellationReason || 'No reason provided'}
                </p>
              </div>
            )}
            
            <Card className="bg-card border-border/50">
              <CardHeader className="border-b border-border/50 pb-4">
                <CardTitle className="font-serif text-lg flex items-center gap-2">
                  <User className="h-5 w-5 text-primary" /> Customer & Delivery
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div>
                    <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Customer</p>
                    <p className="font-bold text-lg">{order.customerName}</p>
                    <p className="text-muted-foreground">{order.customerPhone}</p>
                    {order.recipientName && (
                      <p className="mt-2 text-sm">Deliver to: <span className="font-medium">{order.recipientName}</span></p>
                    )}
                  </div>
                  
                  <div>
                    <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Schedule</p>
                    <div className="flex items-center gap-2 mb-1">
                      <Calendar className="h-4 w-4 text-muted-foreground" />
                      <span className="font-medium">{format(new Date(order.deliveryDate), 'MMMM dd, yyyy')}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Clock className="h-4 w-4 text-muted-foreground" />
                      <span className="text-muted-foreground">{order.timeslotLabel}</span>
                    </div>
                  </div>
                  
                  <div className="md:col-span-2 pt-4 border-t border-border/50">
                    <p className="text-xs uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" /> Address ({order.distanceKm} km)
                    </p>
                    <p className="bg-secondary/20 p-4 rounded-lg border border-border/50 leading-relaxed">
                      {order.deliveryAddress}
                    </p>
                    {order.notes && (
                      <p className="mt-3 text-sm italic text-muted-foreground bg-yellow-500/5 p-3 rounded border border-yellow-500/10">
                        <span className="font-bold not-italic">Note:</span> {order.notes}
                      </p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            {isAdminCreatedOrder && !['delivered', 'cancelled', 'rejected'].includes(order.status) && (
              <Card className="border-primary/30 bg-card">
                <CardHeader className="border-b border-border/50 bg-primary/5 pb-4">
                  <CardTitle className="font-serif text-lg flex items-center gap-2">
                    <CheckCircle2 className="h-5 w-5 text-primary" /> Phone-order delivery code
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 p-5">
                  <p className="text-sm text-muted-foreground">
                    This order-specific code was created when the order was placed. {isPhoneOnlyOrder ? 'Give it to the phone-order customer when the executive arrives; the customer tells it to the executive.' : 'The registered customer can also view it on their order page.'}
                  </p>
                  {!deliveryCode?.code && !deliveryCode?.verified ? (
                    <div className="rounded-lg border border-border bg-secondary/20 p-3 text-sm text-muted-foreground">
                      The code is unavailable. Refresh this order page and check that the order is active.
                    </div>
                  ) : deliveryCode?.verified ? (
                    <div className="rounded-lg border border-green-500/30 bg-green-500/5 p-3">
                      <p className="font-semibold text-green-500">Customer code verified</p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        The executive verified the customer’s code.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 text-center">
                      <p className="text-xs uppercase tracking-wider text-muted-foreground">Share with customer for Order #{order.id}</p>
                      <p data-testid="admin-phone-order-delivery-code" className="my-2 font-mono text-4xl font-bold tracking-[0.35em] text-primary">
                        {deliveryCode?.code}
                      </p>
                      {deliveryCode?.expiresAt && (
                        <p className="text-xs text-muted-foreground">
                          Expires {format(new Date(deliveryCode.expiresAt), 'hh:mm a')}
                        </p>
                      )}
                      <p className="mt-3 text-xs text-muted-foreground">
                        Customer: {order.customerName} · {order.customerPhone}
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            <Card className="bg-card border-border/50">
              <CardHeader className="border-b border-border/50 pb-4">
                <CardTitle className="font-serif text-lg flex items-center gap-2">
                  <Box className="h-5 w-5 text-primary" /> Order Items
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <table className="w-full text-sm text-left">
                  <thead className="bg-secondary/20 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-6 py-3 font-medium">Product</th>
                      <th className="px-6 py-3 font-medium">Price</th>
                      <th className="px-6 py-3 font-medium">Qty</th>
                      <th className="px-6 py-3 font-medium text-right">{order.couponDiscount > 0 ? 'Line total before coupon' : 'Total'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {order.items.map(item => (
                      <tr key={item.id}>
                        <td className="px-6 py-4 font-bold">
                          {item.productName}
                          <span className="block text-xs font-normal text-muted-foreground">{item.packLabel ?? `${item.weightKg} KG`}</span>
                        </td>
                        <td className="px-6 py-4 text-muted-foreground">₹{item.unitPrice ?? item.pricePerKg}</td>
                        <td className="px-6 py-4"><span className="bg-secondary/50 px-2 py-1 rounded font-mono">{item.packLabel ?? `${item.weightKg} KG`}</span></td>
                        <td className="px-6 py-4 text-right font-bold text-primary">₹{item.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>

          </div>
          
          {/* Sidebar */}
          <div className="space-y-6">
            
            <Card className="bg-card border-primary/20">
              <CardHeader className="border-b border-border/50 bg-primary/5 pb-4">
                <CardTitle className="font-serif text-lg flex items-center gap-2">
                  <Truck className="h-5 w-5 text-primary" /> Field Executive
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6">
                {order.executiveId ? (
                  <div className="text-center py-4">
                    <div className="w-16 h-16 bg-primary/10 rounded-full border border-primary/30 flex items-center justify-center mx-auto mb-3">
                      <Truck className="h-8 w-8 text-primary" />
                    </div>
                    <h4 className="font-bold text-lg">{order.executiveName}</h4>
                    <p className="text-sm text-muted-foreground mb-4">
                      {order.status === 'out_for_delivery' ? 'Accepted the request and started the trip' : 'Accepted the request; trip not started'}
                    </p>
                    <Badge variant="outline" className="bg-green-500/10 text-green-500 border-green-500/20">
                      {order.status === 'out_for_delivery' ? 'Out for delivery' : 'Accepted · Packed'}
                    </Badge>
                  </div>
                ) : order.status !== 'confirmed' ? (
                  <p className="text-sm text-muted-foreground">
                    Confirm the order before sending it to a delivery person.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {pendingOffer ? (
                      <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                        <p className="font-semibold">{pendingOffer.executiveName}</p>
                        <p className="mt-1 text-sm text-muted-foreground">Delivery request sent. Waiting for a response.</p>
                      </div>
                    ) : (
                      <>
                        <p className="text-sm text-muted-foreground">Send a delivery request. After the executive accepts, the order is packed; the trip starts only when they tap Start Trip.</p>
                        <div className="space-y-2">
                          <label className="text-xs uppercase tracking-wider text-muted-foreground font-medium">Choose delivery person</label>
                          <Select onValueChange={handleAssignExecutive} disabled={offerMutation.isPending}>
                            <SelectTrigger className="bg-background/50">
                              <SelectValue placeholder="Choose someone..." />
                            </SelectTrigger>
                            <SelectContent>
                              {executives?.filter(e => e.isActive).map(ex => (
                                <SelectItem key={ex.id} value={ex.id.toString()}>{ex.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </>
                    )}
                    {!!assignmentOffers?.filter((offer) => offer.status === 'rejected').length && (
                      <div className="space-y-2 border-t border-border/50 pt-3">
                        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Previous responses</p>
                        {assignmentOffers.filter((offer) => offer.status === 'rejected').map((offer) => (
                          <p key={offer.id} className="text-sm text-muted-foreground">
                            {offer.executiveName} rejected
                            {offer.responseNote ? `: ${offer.responseNote}` : ''}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="bg-card border-border/50">
              <CardHeader className="border-b border-border/50 pb-4">
                <CardTitle className="font-serif text-lg flex items-center gap-2">
                  <CreditCard className="h-5 w-5 text-primary" /> Payment
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 space-y-4">
                <div className="flex justify-between items-center text-sm">
                  <span className="text-muted-foreground">Method</span>
                  <span className="font-medium uppercase">{order.paymentMethod === 'online' ? 'Online (UPI)' : 'COD'}</span>
                </div>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-muted-foreground">Status</span>
                  <Badge variant="outline" className={order.paymentStatus === 'paid' ? 'bg-green-500/10 text-green-500 border-green-500/20' : 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20'}>
                    {order.paymentStatus.toUpperCase()}
                  </Badge>
                </div>
                {order.razorpayPaymentId && (
                  <div className="flex justify-between items-start gap-2 text-xs">
                    <span className="text-muted-foreground">Razorpay ID</span>
                    <span className="font-mono text-right break-all">{order.razorpayPaymentId}</span>
                  </div>
                )}
                {order.refundStatus && (
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-muted-foreground">Refund</span>
                    <Badge variant="outline" className={order.refundStatus === 'failed' ? 'bg-red-500/10 text-red-500 border-red-500/20' : 'bg-blue-500/10 text-blue-500 border-blue-500/20'}>
                      {order.refundStatus.toUpperCase()}
                    </Badge>
                  </div>
                )}
                
                <Separator className="bg-border/50" />
                
                <div className="flex justify-between items-center text-sm">
                  <span className="text-muted-foreground">Original product subtotal</span>
                  <span>₹{order.subtotal}</span>
                </div>
                <div className={`flex justify-between items-center text-sm ${order.couponDiscount > 0 ? 'text-success' : 'text-muted-foreground'}`}>
                  <span>{order.couponCode ? `Coupon ${order.couponCode}` : 'Coupon discount'}</span>
                  <span>−₹{order.couponDiscount}</span>
                </div>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-muted-foreground">Discounted product subtotal</span>
                  <span>₹{Math.max(0, order.subtotal - order.couponDiscount)}</span>
                </div>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-muted-foreground">Delivery Fee</span>
                  <span>₹{order.deliveryCharge}</span>
                </div>
                <div className="flex justify-between items-center pt-2">
                  <span className="font-serif font-bold text-lg">Final payable</span>
                  <span className="font-serif font-bold text-2xl text-primary">₹{order.total}</span>
                </div>
                {order.paymentMethod === 'cod' && (order.cashCollected || !['cancelled', 'rejected'].includes(order.status)) && (
                  <div className="flex justify-between items-center rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-sm font-semibold">
                    <span>{order.cashCollected ? 'COD cash collected' : 'COD cash to collect'}</span>
                    <span>₹{order.total}</span>
                  </div>
                )}
              </CardContent>
            </Card>

          </div>

        </div>
      </div>
      <Dialog open={rejectDialogOpen} onOpenChange={setRejectDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject order #{order.id}</DialogTitle>
            <DialogDescription>
              Select the reason the customer will see. Choose “Other reason” to enter a custom explanation.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label className="text-sm font-medium">Reason</label>
            <Select value={rejectionReason} onValueChange={setRejectionReason}>
              <SelectTrigger>
                <SelectValue placeholder="Choose a reason" />
              </SelectTrigger>
              <SelectContent>
                {ADMIN_REJECTION_REASONS.map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {rejectionReason === 'other' && (
              <Textarea
                value={customReason}
                onChange={(event) => setCustomReason(event.target.value)}
                maxLength={500}
                placeholder="Write the reason the customer should see"
                rows={4}
              />
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectDialogOpen(false)}>Keep order</Button>
            <Button
              variant="destructive"
              onClick={handleRejectOrder}
              disabled={cancelMutation.isPending || !rejectionReason || (rejectionReason === 'other' && !customReason.trim())}
            >
              {cancelMutation.isPending ? 'Rejecting…' : 'Reject and notify customer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
