import { useCallback, useMemo, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AdminOrderInput, useCreateAdminOrder, useListProducts, useListTimeslots, getListOrdersQueryKey, getGetOrderSummaryQueryKey } from '@workspace/api-client-react';
import { calcDeliveryCharge, haversineKm, HUB_LAT, HUB_LNG } from '@workspace/delivery';
import { MapPicker } from '@/components/MapPicker';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Plus, MapPinCheck, MapPinned, Trash2 } from 'lucide-react';

const orderItemSchema = z.object({
  productId: z.coerce.number().int().positive('Choose a product'),
  packOptionId: z.string().min(1, 'Choose a pack'),
  quantity: z.coerce.number().int().min(1).max(500),
});
const schema = z.object({
  customerName: z.string().trim().min(2).max(160),
  customerEmail: z.string().trim().max(254).refine(
    (email) => !email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
    'Enter a valid email address',
  ).optional(),
  mobileNumber: z.string().trim().regex(/^\+?[1-9]\d{9,14}$/, 'Enter a valid mobile number'),
  deliveryDate: z.string().min(1, 'Choose a delivery date'),
  timeslotId: z.coerce.number().int().positive('Choose a delivery slot'),
  deliveryAddress: z.string().trim().min(5).max(1000),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  paymentMethod: z.enum(['cod', 'online']),
  notes: z.string().max(1000).optional(),
  items: z.array(orderItemSchema).min(1, 'Add at least one product'),
});
type FormValues = z.infer<typeof schema>;

function errorMessage(error: unknown) {
  const value = error as { data?: { error?: string }; error?: string; message?: string };
  return value?.data?.error ?? value?.error ?? value?.message ?? 'Could not create the order. Please try again.';
}

export function AdminCreateOrderDialog() {
  const [open, setOpen] = useState(false);
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const queryClient = useQueryClient();
  const productsQuery = useListProducts();
  const timeslotsQuery = useListTimeslots();
  const createOrder = useCreateAdminOrder();
  const products = productsQuery.data ?? [];
  const inStockProducts = products.filter((product) => product.inStock);
  const timeslots = (timeslotsQuery.data ?? []).filter((slot) => slot.isActive);
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      customerName: '', customerEmail: '', mobileNumber: '', deliveryDate: '',
      timeslotId: undefined, deliveryAddress: '', latitude: HUB_LAT, longitude: HUB_LNG,
      paymentMethod: 'cod', notes: '',
      items: [{ productId: 0, packOptionId: '', quantity: 1 }],
    },
  });
  const itemFields = useFieldArray({ control: form.control, name: 'items' });
  const watched = useWatch({ control: form.control });
  const watchedItems = watched.items ?? [];
  const subtotalPreview = watchedItems.reduce((sum, item) => {
    const selectedProduct = products.find((product) => product.id === Number(item?.productId));
    const selectedPack = selectedProduct?.packOptions.find((pack) => pack.id === item?.packOptionId);
    return sum + (selectedPack?.price ?? 0) * (Number(item?.quantity) || 0);
  }, 0);
  const distancePreview = haversineKm(HUB_LAT, HUB_LNG, Number(watched.latitude ?? HUB_LAT), Number(watched.longitude ?? HUB_LNG));
  const deliveryPreview = calcDeliveryCharge(distancePreview);
  const productsError = productsQuery.isError;
  const slotsError = timeslotsQuery.isError;

  const handleLocationChange = useCallback((lat: number, lng: number, address?: string) => {
    form.setValue('latitude', lat, { shouldValidate: true });
    form.setValue('longitude', lng, { shouldValidate: true });
    if (address) form.setValue('deliveryAddress', address, { shouldValidate: true });
    setLocationConfirmed(true);
    form.clearErrors('deliveryAddress');
  }, [form]);

  const submit = (values: FormValues) => {
    if (!locationConfirmed) {
      form.setError('deliveryAddress', { message: 'Confirm the delivery location on the map or with the coordinates below' });
      return;
    }
    const items = values.items.map((item, index) => {
      const product = products.find((candidate) => candidate.id === Number(item.productId));
      const pack = product?.packOptions.find((option) => option.id === item.packOptionId);
      if (!product || !pack || !product.inStock) {
        form.setError(`items.${index}.packOptionId`, { message: 'Choose an available product pack' });
        return null;
      }
      return {
        productId: product.id,
        weightKg: pack.weightGrams / 1000,
        packOptionId: pack.id,
        quantity: Number(item.quantity),
      };
    });
    if (items.some((item) => item === null)) return;
    const data: AdminOrderInput = {
      customerName: values.customerName.trim(),
      customerEmail: values.customerEmail?.trim() || undefined,
      mobileNumber: values.mobileNumber.trim(),
      timeslotId: Number(values.timeslotId),
      deliveryDate: values.deliveryDate,
      deliveryAddress: values.deliveryAddress.trim(),
      latitude: Number(values.latitude),
      longitude: Number(values.longitude),
      paymentMethod: values.paymentMethod,
      notes: values.notes?.trim() || undefined,
      items: items.filter((item): item is NonNullable<typeof item> => item !== null),
    };
    createOrder.mutate({ data }, {
      onSuccess: () => {
        toast.success('Delivery order created');
        void queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getGetOrderSummaryQueryKey() });
        setOpen(false);
        form.reset();
        setLocationConfirmed(false);
      },
      onError: (error) => toast.error(errorMessage(error)),
    });
  };

  const close = (next: boolean) => {
    setOpen(next);
    if (!next) {
      form.reset();
      setLocationConfirmed(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogTrigger asChild>
        <Button data-testid="admin-create-order-open"><Plus className="mr-2 h-4 w-4" /> New delivery order</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[92dvh] overflow-y-auto border-border bg-card sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="font-serif text-2xl">Create a delivery order</DialogTitle>
          <p className="text-sm text-muted-foreground">Email is optional. Without it, this is a phone-only delivery order and the admin will relay its delivery code at the door.</p>
        </DialogHeader>
        {(productsQuery.isLoading || timeslotsQuery.isLoading) ? (
          <div className="space-y-3 py-5" aria-label="Loading order options">
            {[1, 2, 3, 4].map((key) => <div key={key} className="h-10 animate-pulse rounded-md bg-secondary/70" />)}
          </div>
        ) : productsError || slotsError ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
            <p className="font-semibold">Order options are unavailable.</p>
            <p className="mt-1 text-muted-foreground">Retry the page before creating an order.</p>
            <Button variant="outline" className="mt-3" onClick={() => { void productsQuery.refetch(); void timeslotsQuery.refetch(); }} data-testid="admin-order-options-retry">Retry</Button>
          </div>
        ) : !inStockProducts.length || !timeslots.length ? (
          <div className="rounded-lg border border-border bg-secondary/20 p-5 text-sm">
            {!inStockProducts.length ? 'No in-stock products are currently available.' : 'No active delivery slots are available.'}
          </div>
        ) : (
          <Form {...form}>
            <form onSubmit={form.handleSubmit(submit)} className="space-y-5">
              <section className="grid gap-4 sm:grid-cols-2">
                <FormField control={form.control} name="customerName" render={({ field }) => (
                  <FormItem><FormLabel>Customer name</FormLabel><FormControl><Input data-testid="admin-order-customer-name" autoComplete="name" {...field} /></FormControl><FormMessage /></FormItem>
                )} />
                <FormField control={form.control} name="customerEmail" render={({ field }) => (
                  <FormItem><FormLabel>Customer email (optional)</FormLabel><FormControl><Input data-testid="admin-order-customer-email" type="email" autoComplete="email" {...field} /></FormControl><FormMessage /></FormItem>
                )} />
                <FormField control={form.control} name="mobileNumber" render={({ field }) => (
                  <FormItem><FormLabel>Mobile number</FormLabel><FormControl><Input data-testid="admin-order-mobile" type="tel" autoComplete="tel" placeholder="+91…" {...field} /></FormControl><FormMessage /></FormItem>
                )} />
                <FormField control={form.control} name="deliveryDate" render={({ field }) => (
                  <FormItem><FormLabel>Delivery date</FormLabel><FormControl><Input data-testid="admin-order-delivery-date" type="date" min={new Date().toISOString().slice(0, 10)} {...field} /></FormControl><FormMessage /></FormItem>
                )} />
                <FormField control={form.control} name="timeslotId" render={({ field }) => (
                  <FormItem><FormLabel>Delivery time slot</FormLabel>
                    <Select value={field.value ? String(field.value) : ''} onValueChange={(value) => field.onChange(Number(value))}>
                      <FormControl><SelectTrigger data-testid="admin-order-timeslot"><SelectValue placeholder="Select a slot" /></SelectTrigger></FormControl>
                      <SelectContent>{timeslots.map((slot) => <SelectItem key={slot.id} value={String(slot.id)}>{slot.label}</SelectItem>)}</SelectContent>
                    </Select><FormMessage />
                  </FormItem>
                )} />
                <FormField control={form.control} name="paymentMethod" render={({ field }) => (
                  <FormItem><FormLabel>Payment method</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl><SelectTrigger data-testid="admin-order-payment-method"><SelectValue /></SelectTrigger></FormControl>
                      <SelectContent><SelectItem value="cod">Cash on delivery</SelectItem><SelectItem value="online">Online payment</SelectItem></SelectContent>
                    </Select><FormMessage />
                  </FormItem>
                )} />
              </section>

              <section className="space-y-3">
                <div className="flex items-center gap-2"><MapPinned className="h-4 w-4 text-primary" /><h3 className="font-semibold">Delivery location</h3></div>
                <FormField control={form.control} name="deliveryAddress" render={({ field }) => (
                  <FormItem><FormLabel>Address</FormLabel><FormControl><Input data-testid="admin-order-address" placeholder="House, street, area, landmark" {...field} onChange={(event) => { field.onChange(event); setLocationConfirmed(false); }} /></FormControl><FormMessage /></FormItem>
                )} />
                <MapPicker lat={Number(watched.latitude ?? HUB_LAT)} lng={Number(watched.longitude ?? HUB_LNG)} onChange={handleLocationChange} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField control={form.control} name="latitude" render={({ field }) => (
                    <FormItem><FormLabel>Latitude</FormLabel><FormControl><Input data-testid="admin-order-latitude" type="number" step="any" value={field.value ?? HUB_LAT} onChange={(event) => { field.onChange(event.target.valueAsNumber); setLocationConfirmed(false); }} /></FormControl><FormMessage /></FormItem>
                  )} />
                  <FormField control={form.control} name="longitude" render={({ field }) => (
                    <FormItem><FormLabel>Longitude</FormLabel><FormControl><Input data-testid="admin-order-longitude" type="number" step="any" value={field.value ?? HUB_LNG} onChange={(event) => { field.onChange(event.target.valueAsNumber); setLocationConfirmed(false); }} /></FormControl><FormMessage /></FormItem>
                  )} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className={`text-sm ${locationConfirmed ? 'text-green-500' : 'text-muted-foreground'}`}>
                    {locationConfirmed ? 'Delivery pin confirmed' : 'Confirm the customer’s address pin before saving'}
                  </p>
                  <Button type="button" variant="outline" onClick={() => { setLocationConfirmed(true); form.clearErrors('deliveryAddress'); }} data-testid="admin-order-confirm-location">
                    <MapPinCheck className="mr-2 h-4 w-4" /> Confirm location
                  </Button>
                </div>
              </section>

              <section className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-semibold">Products</h3>
                  <Button type="button" variant="outline" size="sm" onClick={() => itemFields.append({ productId: 0, packOptionId: '', quantity: 1 })} data-testid="admin-order-add-item">
                    <Plus className="mr-2 h-4 w-4" /> Add product
                  </Button>
                </div>
                {itemFields.fields.map((row, index) => {
                  const selectedProduct = products.find((product) => product.id === Number(watchedItems[index]?.productId));
                  return (
                    <div key={row.id} className="grid gap-3 rounded-lg border border-border/60 p-3 sm:grid-cols-[1fr_1fr_110px_auto]">
                      <FormField control={form.control} name={`items.${index}.productId`} render={({ field }) => (
                        <FormItem><FormLabel>Product</FormLabel>
                          <Select value={field.value ? String(field.value) : ''} onValueChange={(value) => { field.onChange(Number(value)); form.setValue(`items.${index}.packOptionId`, ''); }}>
                            <FormControl><SelectTrigger data-testid={`admin-order-product-${index}`}><SelectValue placeholder="Select product" /></SelectTrigger></FormControl>
                            <SelectContent>{inStockProducts.map((product) => <SelectItem key={product.id} value={String(product.id)}>{product.name}</SelectItem>)}</SelectContent>
                          </Select><FormMessage />
                        </FormItem>
                      )} />
                      <FormField control={form.control} name={`items.${index}.packOptionId`} render={({ field }) => (
                        <FormItem><FormLabel>Pack</FormLabel>
                          <Select value={field.value} onValueChange={field.onChange} disabled={!selectedProduct}>
                            <FormControl><SelectTrigger data-testid={`admin-order-pack-${index}`}><SelectValue placeholder="Select pack" /></SelectTrigger></FormControl>
                            <SelectContent>{selectedProduct?.packOptions.map((pack) => <SelectItem key={pack.id} value={pack.id}>{pack.label} · ₹{pack.price}</SelectItem>)}</SelectContent>
                          </Select><FormMessage />
                        </FormItem>
                      )} />
                      <FormField control={form.control} name={`items.${index}.quantity`} render={({ field }) => (
                        <FormItem><FormLabel>Quantity</FormLabel><FormControl><Input data-testid={`admin-order-quantity-${index}`} type="number" min={1} max={500} {...field} /></FormControl><FormMessage /></FormItem>
                      )} />
                      <div className="flex items-end">
                        <Button type="button" variant="ghost" size="icon" aria-label={`Remove product line ${index + 1}`} onClick={() => itemFields.remove(index)} disabled={itemFields.fields.length === 1} data-testid={`admin-order-remove-item-${index}`}>
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </section>

              <FormField control={form.control} name="notes" render={({ field }) => (
                <FormItem><FormLabel>Order notes <span className="text-muted-foreground">(optional)</span></FormLabel><FormControl><Input data-testid="admin-order-notes" placeholder="Delivery instructions" {...field} /></FormControl><FormMessage /></FormItem>
              )} />

              <Card className="flex flex-col gap-2 bg-secondary/25 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div><span className="text-muted-foreground">Items preview: </span><strong>₹{subtotalPreview.toFixed(2)}</strong></div>
                <div><span className="text-muted-foreground">Delivery fee estimate: </span><strong>₹{deliveryPreview}</strong><span className="ml-1 text-xs text-muted-foreground">({distancePreview.toFixed(1)} km · preview only)</span></div>
                <p className="basis-full text-xs text-muted-foreground">The server calculates the final delivery charge and order total.</p>
              </Card>
              <div className="flex justify-end gap-3">
                <Button type="button" variant="outline" onClick={() => close(false)} data-testid="admin-order-cancel">Cancel</Button>
                <Button type="submit" disabled={createOrder.isPending} data-testid="admin-order-submit">
                  {createOrder.isPending ? 'Creating order…' : 'Create delivery order'}
                </Button>
              </div>
            </form>
          </Form>
        )}
      </DialogContent>
    </Dialog>
  );
}
