import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { format } from 'date-fns';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  getGetOrderSummaryQueryKey, getListManualSalesQueryKey,
  useCreateManualSale, useListManualSales, useVoidManualSale,
} from '@workspace/api-client-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Badge } from '@/components/ui/badge';
import { Plus, ReceiptText, Ban, RotateCw } from 'lucide-react';

const manualSaleSchema = z.object({
  customerName: z.string().trim().min(1, 'Enter a name for this sale').max(160),
  customerPhone: z.string().trim().max(16).optional(),
  amount: z.coerce.number().positive('Amount must be greater than zero').max(10_000_000),
  saleDate: z.string().min(1, 'Choose a sale date'),
  paymentMethod: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'other']),
  notes: z.string().max(1000).optional(),
});
type ManualSaleValues = z.infer<typeof manualSaleSchema>;

function messageFrom(error: unknown) {
  const value = error as { data?: { error?: string }; error?: string; message?: string };
  return value?.data?.error ?? value?.error ?? value?.message ?? 'The request could not be completed.';
}

export function ManualSalesPanel({ todayTotal }: { todayTotal: number }) {
  const queryClient = useQueryClient();
  const salesQuery = useListManualSales();
  const createSale = useCreateManualSale();
  const voidSale = useVoidManualSale();
  const [open, setOpen] = useState(false);
  const form = useForm<ManualSaleValues>({
    resolver: zodResolver(manualSaleSchema),
    defaultValues: { customerName: '', customerPhone: '', amount: undefined, saleDate: format(new Date(), 'yyyy-MM-dd'), paymentMethod: 'cash', notes: '' },
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: getListManualSalesQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getGetOrderSummaryQueryKey() });
  };

  const onSubmit = (values: ManualSaleValues) => {
    createSale.mutate({
      data: {
        customerName: values.customerName.trim(),
        customerPhone: values.customerPhone?.trim() || undefined,
        amount: Number(values.amount),
        saleDate: values.saleDate,
        paymentMethod: values.paymentMethod,
        notes: values.notes?.trim() || undefined,
      },
    }, {
      onSuccess: () => {
        toast.success('Manual sale recorded');
        refresh();
        form.reset({ customerName: '', customerPhone: '', amount: undefined, saleDate: format(new Date(), 'yyyy-MM-dd'), paymentMethod: 'cash', notes: '' });
        setOpen(false);
      },
      onError: (error) => toast.error(messageFrom(error)),
    });
  };

  const onVoid = (id: number, name: string) => {
    if (!window.confirm(`Void the manual sale for ${name}? This cannot be undone.`)) return;
    voidSale.mutate({ id }, {
      onSuccess: () => {
        toast.success('Manual sale voided');
        refresh();
      },
      onError: (error) => toast.error(messageFrom(error)),
    });
  };

  const recentSales = [...(salesQuery.data ?? [])]
    .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime())
    .slice(0, 6);

  return (
    <Card className="bg-card border-border/50">
      <CardHeader className="flex flex-row items-start justify-between gap-3 border-b border-border/50 pb-4">
        <div>
          <CardTitle className="flex items-center gap-2 font-serif text-xl"><ReceiptText className="h-5 w-5 text-primary" /> Manual sales</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">No email or account needed. Walk-in sales stay separate from customer accounts and delivery orders.</p>
          <p className="mt-2 text-sm font-semibold text-primary" data-testid="manual-sales-today-total">Today's manual sales: ₹{todayTotal.toFixed(2)}</p>
        </div>
        <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) form.reset(); }}>
          <DialogTrigger asChild><Button size="sm" data-testid="manual-sale-open"><Plus className="mr-1.5 h-4 w-4" /> Record sale</Button></DialogTrigger>
          <DialogContent className="border-border bg-card sm:max-w-lg">
            <DialogHeader><DialogTitle className="font-serif text-2xl">Record manual sale</DialogTitle></DialogHeader>
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                <FormField control={form.control} name="customerName" render={({ field }) => (
                  <FormItem><FormLabel>Customer / sale name</FormLabel><FormControl><Input data-testid="manual-sale-name" placeholder="Walk-in customer" {...field} /></FormControl><FormMessage /></FormItem>
                )} />
                <FormField control={form.control} name="customerPhone" render={({ field }) => (
                  <FormItem><FormLabel>Phone <span className="text-muted-foreground">(optional)</span></FormLabel><FormControl><Input data-testid="manual-sale-phone" type="tel" {...field} /></FormControl><FormMessage /></FormItem>
                )} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField control={form.control} name="amount" render={({ field }) => (
                    <FormItem><FormLabel>Amount (₹)</FormLabel><FormControl><Input data-testid="manual-sale-amount" type="number" min="0.01" step="0.01" value={field.value ?? ''} onChange={field.onChange} /></FormControl><FormMessage /></FormItem>
                  )} />
                  <FormField control={form.control} name="saleDate" render={({ field }) => (
                    <FormItem><FormLabel>Sale date</FormLabel><FormControl><Input data-testid="manual-sale-date" type="date" {...field} /></FormControl><FormMessage /></FormItem>
                  )} />
                </div>
                <FormField control={form.control} name="paymentMethod" render={({ field }) => (
                  <FormItem><FormLabel>Payment method</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl><SelectTrigger data-testid="manual-sale-payment"><SelectValue /></SelectTrigger></FormControl>
                      <SelectContent>
                        <SelectItem value="cash">Cash</SelectItem><SelectItem value="upi">UPI</SelectItem>
                        <SelectItem value="card">Card</SelectItem><SelectItem value="bank_transfer">Bank transfer</SelectItem>
                        <SelectItem value="other">Other</SelectItem>
                      </SelectContent>
                    </Select><FormMessage />
                  </FormItem>
                )} />
                <FormField control={form.control} name="notes" render={({ field }) => (
                  <FormItem><FormLabel>Notes <span className="text-muted-foreground">(optional)</span></FormLabel><FormControl><Input data-testid="manual-sale-notes" {...field} /></FormControl><FormMessage /></FormItem>
                )} />
                <Button type="submit" className="w-full" disabled={createSale.isPending} data-testid="manual-sale-submit">
                  {createSale.isPending ? 'Saving sale…' : 'Save manual sale'}
                </Button>
              </form>
            </Form>
          </DialogContent>
        </Dialog>
      </CardHeader>
      <CardContent className="p-0">
        {salesQuery.isLoading ? (
          <div className="space-y-3 p-5" aria-label="Loading manual sales">{[1, 2, 3].map((row) => <div key={row} className="h-10 animate-pulse rounded bg-secondary/60" />)}</div>
        ) : salesQuery.isError ? (
          <div className="p-6 text-sm">
            <p className="font-medium">Manual sales could not be loaded.</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => salesQuery.refetch()} data-testid="manual-sales-retry"><RotateCw className="mr-2 h-3.5 w-3.5" />Retry</Button>
          </div>
        ) : recentSales.length === 0 ? (
          <div className="p-7 text-center">
            <ReceiptText className="mx-auto h-6 w-6 text-muted-foreground" />
            <p className="mt-2 font-medium">No manual sales recorded</p>
            <p className="text-sm text-muted-foreground">New walk-in entries will appear here, separate from delivery orders.</p>
          </div>
        ) : (
          <div className="divide-y divide-border/50">
            {recentSales.map((sale) => (
              <div key={sale.id} data-testid={`manual-sale-row-${sale.id}`} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{sale.customerName}</p>
                    {sale.voidedAt && <Badge variant="outline" className="border-destructive/30 text-destructive">Voided</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {format(new Date(sale.saleDate), 'MMM d, yyyy')} · {sale.paymentMethod.replace('_', ' ')}
                    {sale.customerPhone ? ` · ${sale.customerPhone}` : ''}
                  </p>
                  {sale.notes && <p className="mt-1 truncate text-xs text-muted-foreground">{sale.notes}</p>}
                </div>
                <div className="flex items-center justify-between gap-4 sm:justify-end">
                  <p className={`font-semibold tabular-nums ${sale.voidedAt ? 'text-muted-foreground line-through' : 'text-primary'}`}>₹{sale.amount}</p>
                  {!sale.voidedAt && <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => onVoid(sale.id, sale.customerName)} disabled={voidSale.isPending} data-testid={`manual-sale-void-${sale.id}`}><Ban className="mr-1.5 h-4 w-4" />Void</Button>}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
