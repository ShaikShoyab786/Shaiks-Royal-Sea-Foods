import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Info, Loader2 } from 'lucide-react';
import {
  CancelOrderInputReason,
  getListOrderStatusHistoryQueryKey,
  useCancelOrder,
} from '@workspace/api-client-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';

const CANCEL_REASONS = [
  'Changed my mind',
  'Ordered by mistake',
  'Found better price',
  'Delivery taking too long',
  'Need different product',
  'Other',
];

/**
 * Customers may cancel orders while pending or confirmed, until a delivery
 * executive accepts the order (which transitions status to `assigned` / Packed).
 */
export function isCustomerCancellable(status?: string | null): boolean {
  return status === 'pending' || status === 'confirmed';
}

interface CancelOrderDialogProps {
  open: boolean;
  orderId: number | null;
  paymentMethod?: string | null;
  onOpenChange: (open: boolean) => void;
}

export function CancelOrderDialog({
  open,
  orderId,
  paymentMethod,
  onOpenChange,
}: CancelOrderDialogProps) {
  const queryClient = useQueryClient();
  const cancelOrderMutation = useCancelOrder();
  const [cancelReason, setCancelReason] = useState('');
  const [otherReason, setOtherReason] = useState('');

  useEffect(() => {
    if (open) {
      setCancelReason('');
      setOtherReason('');
    }
  }, [open, orderId]);

  const handleConfirmCancel = () => {
    if (!orderId) return;
    if (!cancelReason) {
      toast.error('Please select a cancellation reason');
      return;
    }
    const finalReason =
      cancelReason === 'Other' ? otherReason.trim() : cancelReason;
    if (!finalReason) {
      toast.error('Please describe your reason');
      return;
    }

    cancelOrderMutation.mutate(
      {
        id: orderId,
        data: {
          reason: CancelOrderInputReason.other,
          customReason: finalReason,
        },
      },
      {
        onSuccess: (updatedOrder) => {
          toast.success('Order cancelled successfully');
          queryClient.setQueryData(['getOrder', String(orderId)], updatedOrder);
          void queryClient.invalidateQueries({ queryKey: ['/api/orders'] });
          void queryClient.invalidateQueries({ queryKey: ['getOrder', String(orderId)] });
          void queryClient.invalidateQueries({
            queryKey: getListOrderStatusHistoryQueryKey(orderId),
          });
          onOpenChange(false);
        },
        onError: (err: any) => {
          toast.error(err?.error || 'Failed to cancel order. Please try again.');
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-primary/20 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-serif text-xl text-foreground">
            Cancel Order
          </DialogTitle>
          <DialogDescription>
            Please let us know why you&apos;re cancelling. This helps us improve.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <label className="text-sm font-medium">Reason for cancellation</label>
            <Select value={cancelReason} onValueChange={setCancelReason}>
              <SelectTrigger className="bg-background">
                <SelectValue placeholder="Select a reason..." />
              </SelectTrigger>
              <SelectContent>
                {CANCEL_REASONS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {cancelReason === 'Other' && (
            <div className="space-y-2">
              <label className="text-sm font-medium">Please specify</label>
              <Textarea
                value={otherReason}
                onChange={(e) => setOtherReason(e.target.value)}
                placeholder="Tell us more..."
                className="bg-background resize-none"
                rows={3}
                maxLength={500}
              />
            </div>
          )}

          {paymentMethod === 'online' && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-primary/10 border border-primary/20 text-xs text-muted-foreground">
              <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
              <span>
                Any online payment will be refunded to your original payment
                method within 5–7 business days.
              </span>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={cancelOrderMutation.isPending}
          >
            Keep Order
          </Button>
          <Button
            variant="destructive"
            onClick={handleConfirmCancel}
            disabled={
              cancelOrderMutation.isPending ||
              !cancelReason ||
              (cancelReason === 'Other' && !otherReason.trim())
            }
          >
            {cancelOrderMutation.isPending && (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            )}
            Confirm Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
