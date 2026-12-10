import React, { useState, useRef } from 'react';
import { usePageContent } from '@/lib/pageContent';
import { PageImageBanner } from '@/components/PageImageBanner';
import { AdminLayout } from '@/components/AdminLayout';
import { useRequireAuth } from '@/hooks/useAuthGuard';
import {
  UserRole,
  useListProducts,
  useUpdateProduct,
  useCreateProduct,
  useDeleteProduct,
  uploadAppImage,
  type PackOption,
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Plus, Edit2, Trash2, X, Package, IndianRupee, Upload, ImageIcon, Loader2, ArrowUp, ArrowDown } from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';
import { formatRupees, getPackPricing, roundCurrency } from '@/lib/productPricing';
import { LiveStockControlPanel } from '@/components/admin/LiveStockControlPanel';

const productSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  description: z.string().min(1, 'Description is required'),
  category: z.string().min(1, 'Category is required'),
  pricePerKg: z.coerce.number().optional().default(0),
  weightKg: z.coerce.number().min(0.1, 'Weight is required'),
  imageUrl: z.string().optional(),
  inStock: z.boolean().default(true),
  highlightsText: z.string().max(2000).default(''),
  quickViewEnabled: z.boolean().default(true),
});

export default function AdminProductsPage() {
  const t = usePageContent();
  useRequireAuth([UserRole.admin]);
  const { token } = useAuthStore();
  const queryClient = useQueryClient();
  const { data: products, isLoading } = useListProducts();
  const updateProduct = useUpdateProduct();
  const createProduct = useCreateProduct();
  const deleteProduct = useDeleteProduct();
  const [deleting, setDeleting] = useState<any>(null);
  const [packValidationAttempted, setPackValidationAttempted] = useState(false);
  const newPack = (label = '', weightGrams = 1000, price = 0): PackOption => ({
    id: `pk-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    label,
    weightGrams,
    price,
    regularPrice: price,
    offerPrice: price,
    discountEnabled: false,
    trackStock: false,
    advanceBookingEnabled: true,
    advanceMaxPerDay: null,
  });
  const [packs, setPacks] = useState<PackOption[]>([newPack('1 kg', 1000, 0)]);
  const patchPack = (id: string, patch: Partial<PackOption>) => setPacks(ps => ps.map(p => p.id === id ? { ...p, ...patch } : p));
  const confirmDelete = () => {
    if (!deleting) return;
    deleteProduct.mutate({ id: deleting.id }, {
      onSuccess: () => { toast.success(`${deleting.name} removed from catalog`); queryClient.invalidateQueries({ queryKey: ['/api/products'] }); setDeleting(null); },
      onError: () => toast.error('Failed to delete product'),
    });
  };

  const [editingProduct, setEditingProduct] = useState<any>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [additionalUploading, setAdditionalUploading] = useState(false);
  const [additionalImages, setAdditionalImages] = useState<string[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const additionalFileInputRef = useRef<HTMLInputElement>(null);

  const form = useForm<z.infer<typeof productSchema>>({
    resolver: zodResolver(productSchema),
    defaultValues: {
      name: '', description: '', category: 'Premium Catch',
      pricePerKg: 0, weightKg: 1, imageUrl: '', inStock: true,
      highlightsText: '', quickViewEnabled: true,
    },
  });

  const openEdit = (product: any) => {
    setEditingProduct(product);
    setPackValidationAttempted(false);
    setPreviewUrl(product.imageUrl || '');
    form.reset({
      name: product.name, description: product.description,
      category: product.category, pricePerKg: product.pricePerKg,
      weightKg: product.weightKg, imageUrl: product.imageUrl || '', inStock: product.inStock,
      highlightsText: (product.highlights ?? []).join('\n'),
      quickViewEnabled: product.quickViewEnabled ?? true,
    });
    setAdditionalImages(product.additionalImageUrls ?? []);
    setPacks(product.packOptions?.length
      ? product.packOptions.map((p: PackOption) => ({
          ...p,
          regularPrice: p.regularPrice ?? p.price,
          offerPrice: p.offerPrice ?? p.price,
          discountEnabled: p.discountEnabled ?? false,
          trackStock: p.trackStock ?? false,
          advanceBookingEnabled: p.advanceBookingEnabled ?? true,
          advanceMaxPerDay: p.advanceMaxPerDay ?? null,
        }))
      : [newPack('1 kg', 1000, product.pricePerKg)]);
    setIsDialogOpen(true);
  };

  const openCreate = () => {
    setEditingProduct(null);
    setPackValidationAttempted(false);
    setPreviewUrl('');
    form.reset({ name: '', description: '', category: 'Premium Catch', pricePerKg: 0, weightKg: 1, imageUrl: '', inStock: true, highlightsText: '', quickViewEnabled: true });
    setAdditionalImages([]);
    setPacks([newPack('1 kg', 1000, 0)]);
    setIsDialogOpen(true);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    try {
      const url = await uploadAppImage(file, token || '');
      form.setValue('imageUrl', url);
      setPreviewUrl(url);
      toast.success('Image uploaded');
    } catch (err: any) {
      toast.error(err.message || 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleAdditionalImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.currentTarget.value = '';
    if (!files.length) return;
    const remainingSlots = 10 - additionalImages.length;
    if (remainingSlots <= 0) {
      toast.error('A product can have up to 10 additional images.');
      return;
    }
    const selectedFiles = files.slice(0, remainingSlots);
    setAdditionalUploading(true);
    try {
      const urls = await Promise.all(selectedFiles.map((file) => uploadAppImage(file, token || '')));
      setAdditionalImages((current) => [...current, ...urls]);
      toast.success(`${urls.length} additional image${urls.length === 1 ? '' : 's'} uploaded`);
    } catch (error: any) {
      toast.error(error?.message || 'Additional image upload failed');
    } finally {
      setAdditionalUploading(false);
    }
  };

  const onSubmit = (raw: z.infer<typeof productSchema>) => {
    setPackValidationAttempted(true);
    const firstInvalidPack = packs.find((pack) => getPackValidationMessage(pack));
    if (packs.length === 0 || firstInvalidPack) {
      toast.error(firstInvalidPack
        ? `${firstInvalidPack.label.trim() || 'Pack'}: ${getPackValidationMessage(firstInvalidPack)}`
        : 'Add at least one pack option');
      return;
    }
    const clean = packs.map((p) => {
      const regularPrice = roundCurrency(Number(p.regularPrice ?? p.price));
      const offerPrice = roundCurrency(Number(p.offerPrice ?? p.price));
      const discountEnabled = p.discountEnabled ?? false;
      return {
        ...p,
        label: p.label.trim(),
        weightGrams: Math.round(Number(p.weightGrams)),
        regularPrice,
        offerPrice,
        discountEnabled,
        trackStock: p.trackStock ?? false,
        advanceBookingEnabled: p.advanceBookingEnabled ?? true,
        advanceMaxPerDay: p.advanceMaxPerDay ? Math.max(1, Math.trunc(Number(p.advanceMaxPerDay))) : null,
        price: discountEnabled ? offerPrice : regularPrice,
      };
    });
    const one = clean.find(p => p.weightGrams === 1000);
    const values = {
      ...raw,
      highlights: raw.highlightsText.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 20),
      additionalImageUrls: additionalImages,
      packOptions: clean,
      pricePerKg: one ? one.price : Math.round(clean[0].price / clean[0].weightGrams * 1000),
      weightKg: raw.weightKg,
    };
    if (editingProduct) {
      updateProduct.mutate(
        { id: editingProduct.id, data: values },
        {
          onSuccess: () => {
            toast.success('Product updated');
            queryClient.invalidateQueries({ queryKey: ['/api/products'] });
            setIsDialogOpen(false);
          },
          onError: () => toast.error('Failed to update product'),
        }
      );
    } else {
      createProduct.mutate(
        { data: values },
        {
          onSuccess: () => {
            toast.success('Product created');
            queryClient.invalidateQueries({ queryKey: ['/api/products'] });
            setIsDialogOpen(false);
          },
          onError: () => toast.error('Failed to create product'),
        }
      );
    }
  };

  const getPackValidationMessage = (pack: PackOption) => {
    const regularPrice = Number(pack.regularPrice ?? pack.price);
    const offerPrice = Number(pack.offerPrice ?? pack.price);
    const weightGrams = Number(pack.weightGrams);
    const isCurrencyAmount = (value: number) =>
      Number.isFinite(value) &&
      value >= 0 &&
      Math.abs(value * 100 - Math.round(value * 100)) < 1e-7;

    if (!pack.label.trim()) return 'enter a pack label';
    if (!Number.isInteger(weightGrams) || weightGrams < 1) return 'enter a whole-number weight greater than zero';
    if (!isCurrencyAmount(regularPrice) || regularPrice <= 0) return 'regular price must be greater than ₹0 with at most two decimals';
    if (!isCurrencyAmount(offerPrice)) return 'offer price must be non-negative with at most two decimals';
    if (pack.discountEnabled && (offerPrice <= 0 || offerPrice >= regularPrice)) {
      return 'enabled offer price must be greater than ₹0 and lower than the regular price';
    }
    return '';
  };

  const toggleStock = (id: number, currentStatus: boolean) => {
    updateProduct.mutate(
      { id, data: { inStock: !currentStatus } },
      {
        onSuccess: () => {
          toast.success(currentStatus ? 'Marked out of stock' : 'Marked in stock');
          queryClient.invalidateQueries({ queryKey: ['/api/products'] });
        },
      }
    );
  };

  return (
    <AdminLayout>
      <div className="p-8 flex flex-col h-full">
        <div className="flex items-center justify-between mb-8">
          <div>
            <PageImageBanner src={t('adminProductsImage')} label="Product inventory" />
            <h1 className="font-serif text-3xl font-bold mb-1">{t('adminProductsTitle')}</h1>
            <p className="text-muted-foreground">{t('adminProductsSubtitle')}</p>
          </div>
          <Button onClick={openCreate} className="gap-2">
            <Plus className="h-4 w-4" /> Add Product
          </Button>
        </div>

        {/* Product Dialog */}
        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="font-serif text-2xl">
                {editingProduct ? 'Edit Product' : 'Add New Product'}
              </DialogTitle>
            </DialogHeader>

            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">

                {/* Image upload */}
                <div className="space-y-2">
                  <label className="text-sm font-medium">Product Image</label>
                  <div
                    className="relative w-full aspect-[16/9] rounded-xl border-2 border-dashed border-border/50 bg-secondary/20 overflow-hidden cursor-pointer hover:border-primary/50 transition-colors group"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {previewUrl ? (
                      <img src={previewUrl} alt="Preview" className="w-full h-full object-cover" />
                    ) : (
                      <div className="flex flex-col items-center justify-center h-full gap-2 text-muted-foreground">
                        <ImageIcon className="h-10 w-10" />
                        <span className="text-sm">Click to upload image</span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      {uploading ? (
                        <Loader2 className="h-8 w-8 text-white animate-spin" />
                      ) : (
                        <div className="flex flex-col items-center gap-2 text-white">
                          <Upload className="h-7 w-7" />
                          <span className="text-sm font-medium">Upload from device</span>
                        </div>
                      )}
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/jpg,image/png,image/webp"
                      className="hidden"
                      onChange={handleImageUpload}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">JPG, PNG, or WebP. Max 10 MB.</p>
                </div>

                <section className="space-y-3 rounded-xl border border-border/60 bg-background/30 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium">Additional product images</p>
                      <p className="text-xs text-muted-foreground">Upload up to 10 images. Use arrows to set their gallery order.</p>
                    </div>
                    <Button type="button" variant="outline" size="sm" disabled={additionalUploading || additionalImages.length >= 10} onClick={() => additionalFileInputRef.current?.click()}>
                      {additionalUploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
                      Add images
                    </Button>
                    <input ref={additionalFileInputRef} type="file" multiple accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleAdditionalImageUpload} />
                  </div>
                  {additionalImages.length ? (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      {additionalImages.map((url, index) => (
                        <div key={`${url}-${index}`} className="space-y-2 rounded-lg border border-border/50 p-2">
                          <img src={url} alt={`Product gallery image ${index + 1}`} className="aspect-square w-full rounded-md object-cover" />
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs text-muted-foreground">Image {index + 1}</span>
                            <div className="flex">
                              <Button type="button" size="icon" variant="ghost" aria-label={`Move image ${index + 1} earlier`} disabled={index === 0} onClick={() => setAdditionalImages((current) => {
                                const next = [...current]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next;
                              })}><ArrowUp className="h-4 w-4" /></Button>
                              <Button type="button" size="icon" variant="ghost" aria-label={`Move image ${index + 1} later`} disabled={index === additionalImages.length - 1} onClick={() => setAdditionalImages((current) => {
                                const next = [...current]; [next[index + 1], next[index]] = [next[index], next[index + 1]]; return next;
                              })}><ArrowDown className="h-4 w-4" /></Button>
                              <Button type="button" size="icon" variant="ghost" aria-label={`Remove image ${index + 1}`} onClick={() => setAdditionalImages((current) => current.filter((_, itemIndex) => itemIndex !== index))}><X className="h-4 w-4 text-destructive" /></Button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-lg bg-secondary/30 p-3 text-sm text-muted-foreground">No additional images yet. The main product image will be used in quick view.</p>
                  )}
                </section>

                <FormField control={form.control} name="name" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Product Name</FormLabel>
                    <FormControl><Input placeholder="e.g. Frozen White Prawns" {...field} /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />

                <FormField control={form.control} name="description" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Description</FormLabel>
                    <FormControl><Textarea placeholder="Describe the product..." rows={3} {...field} /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />

                <FormField control={form.control} name="highlightsText" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Product highlights</FormLabel>
                    <FormControl><Textarea placeholder={"One highlight per line\nExample: Cleaned and ready to cook"} rows={4} {...field} /></FormControl>
                    <p className="text-xs text-muted-foreground">Each non-empty line is shown as a separate highlight in quick view.</p>
                    <FormMessage />
                  </FormItem>
                )} />

                <FormField control={form.control} name="quickViewEnabled" render={({ field }) => (
                  <FormItem className="flex items-center justify-between rounded-lg border border-border/50 p-4">
                    <div><FormLabel className="text-base">Show product quick view</FormLabel><p className="text-sm text-muted-foreground">Allow customers to open the detail gallery from the catalog.</p></div>
                    <FormControl><Switch checked={field.value} onCheckedChange={field.onChange} /></FormControl>
                  </FormItem>
                )} />

                <div className="grid grid-cols-2 gap-4">
                  <FormField control={form.control} name="category" render={({ field }) => (
                    <FormItem>
                      <FormLabel>Category</FormLabel>
                      <FormControl><Input placeholder="e.g. Prawns" {...field} /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />
                  <FormField control={form.control} name="weightKg" render={({ field }) => (
                    <FormItem>
                      <FormLabel>Weight (KG)</FormLabel>
                      <FormControl><Input type="number" step="0.1" {...field} /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-medium">Pack options</label>
                    <Button type="button" variant="outline" size="sm" className="border-primary/30 text-primary" data-testid="button-add-pack"
                      onClick={() => setPacks(ps => [...ps, newPack('', 500, 0)])}>
                      <Plus className="h-3.5 w-3.5 mr-1" /> Add pack
                    </Button>
                  </div>
                  {packs.map((p, idx) => (
                    <div key={p.id} className="space-y-3 rounded-xl border border-border/60 bg-background/40 p-3 animate-in fade-in slide-in-from-top-1 duration-200">
                      <div className="grid grid-cols-[minmax(0,1fr)_112px_36px] items-end gap-2">
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-muted-foreground">Pack label</label>
                          <Input value={p.label} placeholder="e.g. 750 g" data-testid={`input-pack-label-${idx}`} onChange={e => patchPack(p.id, { label: e.target.value })} />
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-muted-foreground">Weight (g)</label>
                          <Input type="number" min={1} step={1} value={p.weightGrams} data-testid={`input-pack-grams-${idx}`} onChange={e => patchPack(p.id, { weightGrams: e.target.value as any })} />
                        </div>
                        <Button type="button" variant="ghost" size="icon" className="h-9 w-9 text-destructive hover:bg-destructive/10" disabled={packs.length === 1}
                          aria-label={`Remove ${p.label || `pack ${idx + 1}`}`}
                          data-testid={`button-remove-pack-${idx}`} onClick={() => setPacks(ps => ps.filter(x => x.id !== p.id))}>
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-muted-foreground">Regular price (₹)</label>
                          <Input type="number" min={0} step="0.01" value={p.regularPrice ?? p.price} data-testid={`input-pack-regular-price-${idx}`} onChange={e => patchPack(p.id, { regularPrice: e.target.value as any })} />
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-muted-foreground">Offer price (₹)</label>
                          <Input type="number" min={0} step="0.01" value={p.offerPrice ?? p.price} data-testid={`input-pack-offer-price-${idx}`} onChange={e => patchPack(p.id, { offerPrice: e.target.value as any })} />
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-3 border-t border-border/50 pt-3">
                        <div>
                          <p className="text-sm font-medium">Enable discount</p>
                          <p className="text-xs text-muted-foreground">Offer price applies to this pack only</p>
                        </div>
                        <Switch
                          checked={p.discountEnabled ?? false}
                          onCheckedChange={(checked) => patchPack(p.id, { discountEnabled: checked })}
                          aria-label={`Enable discount for ${p.label || `pack ${idx + 1}`}`}
                        />
                      </div>
                      <div className="grid grid-cols-1 gap-2 border-t border-border/50 pt-3 sm:grid-cols-3 sm:items-center">
                        <label className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium">Track live stock</span>
                          <Switch
                            checked={p.trackStock ?? false}
                            onCheckedChange={(checked) => patchPack(p.id, { trackStock: checked })}
                          />
                        </label>
                        <label className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium">Advance booking</span>
                          <Switch
                            checked={p.advanceBookingEnabled ?? true}
                            disabled={!(p.trackStock ?? false)}
                            onCheckedChange={(checked) => patchPack(p.id, { advanceBookingEnabled: checked })}
                          />
                        </label>
                        <div className="space-y-1">
                          <Input
                            type="number"
                            min={1}
                            step={1}
                            disabled={!(p.trackStock ?? false) || !(p.advanceBookingEnabled ?? true)}
                            value={p.advanceMaxPerDay ?? ''}
                            placeholder="Adv cap / day (∞)"
                            onChange={(e) =>
                              patchPack(p.id, {
                                advanceMaxPerDay: e.target.value.trim() ? Number(e.target.value) : null,
                              })
                            }
                            className="h-8 text-xs"
                          />
                        </div>
                      </div>
                      {(() => {
                        const pricing = getPackPricing(p);
                        return pricing.discountEnabled ? (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-emerald-700 dark:text-emerald-300">
                            <span className="font-semibold">{pricing.discountPercent}% OFF</span>
                            <span>Save {formatRupees(pricing.savings)}</span>
                            <span>· Customer pays {formatRupees(pricing.sellingPrice)}</span>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Customer pays {formatRupees(pricing.sellingPrice)} while the discount is off.
                          </p>
                        );
                      })()}
                      {packValidationAttempted && getPackValidationMessage(p) && (
                        <p role="alert" className="text-xs font-medium text-destructive">
                          {getPackValidationMessage(p)}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                <FormField control={form.control} name="inStock" render={({ field }) => (
                  <FormItem className="flex items-center justify-between rounded-lg border border-border/50 p-4">
                    <div>
                      <FormLabel className="text-base">In Stock</FormLabel>
                      <p className="text-sm text-muted-foreground">Toggle product availability</p>
                    </div>
                    <FormControl>
                      <Switch checked={field.value} onCheckedChange={field.onChange} />
                    </FormControl>
                  </FormItem>
                )} />

                <div className="flex gap-3 pt-2">
                  <Button type="button" variant="outline" className="flex-1" onClick={() => setIsDialogOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" className="flex-1" disabled={updateProduct.isPending || createProduct.isPending || uploading}>
                    {(updateProduct.isPending || createProduct.isPending) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {editingProduct ? 'Save Changes' : 'Create Product'}
                  </Button>
                </div>
              </form>
            </Form>
          </DialogContent>
        </Dialog>

        {/* Live Stock & 7-Day Advance Booking Controls */}
        <LiveStockControlPanel products={products ?? []} />

        {/* Product grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 overflow-y-auto pb-8">
          {isLoading ? (
            <div className="col-span-full p-8 text-center text-muted-foreground">Loading inventory...</div>
          ) : (
            products?.map(product => (
              <Card key={product.id} className={`bg-card border-border/50 overflow-hidden flex flex-col ${!product.inStock ? 'opacity-70' : ''}`}>
                <div className="aspect-[4/3] bg-secondary/30 relative">
                  {product.imageUrl ? (
                    <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Package className="h-10 w-10 text-muted-foreground/30" />
                    </div>
                  )}
                  {!product.inStock && (
                    <div className="absolute inset-0 bg-background/50 flex items-center justify-center backdrop-blur-sm">
                      <Badge variant="destructive" className="uppercase tracking-widest text-xs">Out of Stock</Badge>
                    </div>
                  )}
                  <Badge className="absolute top-3 left-3 bg-background/80 text-foreground backdrop-blur border-border/50 uppercase text-[10px] tracking-wider font-semibold">
                    {product.category}
                  </Badge>
                </div>
                <CardContent className="p-5 flex-1 flex flex-col">
                  <h3 className="font-serif text-xl font-bold mb-1 line-clamp-1">{product.name}</h3>
                  <p className="text-xs text-muted-foreground mb-4 line-clamp-2">{product.description}</p>

                  <div className="mt-auto flex justify-between items-center border-t border-border/50 pt-4">
                    <div className="flex items-center gap-1 font-bold text-primary text-lg">
                      <IndianRupee className="h-4 w-4" />{product.packOptions?.length ? Math.min(...product.packOptions.map(p => p.price)) : product.pricePerKg}
                      <span className="text-xs font-normal text-muted-foreground ml-1">{product.packOptions?.length ? `from, ${product.packOptions.length} packs` : '/ KG'}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={product.inStock}
                        onCheckedChange={() => toggleStock(product.id, product.inStock)}
                        className="scale-75"
                      />
                      <Button variant="outline" size="sm" onClick={() => openEdit(product)} className="border-primary/30 text-primary hover:bg-primary/10">
                        <Edit2 className="h-3.5 w-3.5 mr-1.5" /> Edit
                      </Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:bg-destructive/10" data-testid={`button-delete-product-${product.id}`} onClick={() => setDeleting(product)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      </div>
      <AlertDialog open={!!deleting} onOpenChange={o => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-serif">Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>This removes the product from the active catalog. Existing orders keep their history.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction data-testid="button-confirm-delete" onClick={e => { e.preventDefault(); confirmDelete(); }}>
              {deleteProduct.isPending ? 'Deleting...' : 'Delete product'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}
