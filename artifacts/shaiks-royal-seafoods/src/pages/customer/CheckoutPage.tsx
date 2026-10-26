import { usePageContent } from '@/lib/pageContent';
import { PageImageBanner } from '@/components/PageImageBanner';
import React, { useState, useEffect, useCallback } from 'react';
import { Navbar } from '@/components/Navbar';
import { useCartStore } from '@/store/useCartStore';
import { playConfiguredSound, soundEnabledFromStorage } from '@/lib/sounds';
import { useRequireAuth } from '@/hooks/useAuthGuard';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  getGetMeQueryKey,
  useCreateOrder,
  useGetMe,
  useListTimeslots,
  useUpdateMyProfile,
  OrderInputPaymentMethod,
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocation } from 'wouter';
import { toast } from 'sonner';
import { format, addDays } from 'date-fns';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Loader2, MapPin, CheckCircle2, Navigation, AlertCircle, ShoppingBag, Check, ShieldCheck } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import { geocodeAddress, MapPicker, reverseGeocodeCoordinates } from '@/components/MapPicker';
import { calcDeliveryCharge, haversineKm, HUB_LAT, HUB_LNG } from '@workspace/delivery';

const checkoutSchema = z.object({
  deliveryAddress: z.string().min(10, 'Please provide a complete address'),
  mobileNumber: z
    .string()
    .regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number'),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timeslotId: z.coerce.number().min(1, 'Please select a delivery timeslot'),
  deliveryDate: z.string(),
  paymentMethod: z.enum([OrderInputPaymentMethod.cod, OrderInputPaymentMethod.online]),
  notes: z.string().optional(),
});

function hasValidCoordinates(latitude: number, longitude: number) {
  return (
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180
  );
}

// Returns true if the slot is still available for the given date
function isSlotAvailable(slot: { endHour: number }, selectedDate: string, todayStr: string) {
  if (selectedDate !== todayStr) return true;
  const now = new Date();
  return now.getHours() < slot.endHour;
}

export default function CheckoutPage() {
  const t = usePageContent();
  const { user: authUser, token } = useRequireAuth();
  const [, setLocation] = useLocation();
  const { items, getTotal, clearCart } = useCartStore();
  const { setAuth } = useAuthStore();
  const queryClient = useQueryClient();
  const [distanceKm, setDistanceKm] = useState<number>(0);
  const [isLocating, setIsLocating] = useState(false);
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [mapsUnavailable, setMapsUnavailable] = useState(false);
  const [manualLatitude, setManualLatitude] = useState('');
  const [manualLongitude, setManualLongitude] = useState('');
  const [saveAsDefault, setSaveAsDefault] = useState(false);

  const { data: timeslots, isLoading: loadingTimeslots } = useListTimeslots();
  const { data: profileData } = useGetMe({
    query: {
      enabled: Boolean(token),
      queryKey: getGetMeQueryKey(),
    },
  });
  const createOrderMutation = useCreateOrder();
  const updateProfileMutation = useUpdateMyProfile();
  const profile = profileData ?? authUser;

  const subtotal = getTotal();
  const deliveryCharge = calcDeliveryCharge(distanceKm);
  const total = subtotal + deliveryCharge;

  const today = format(new Date(), 'yyyy-MM-dd');
  const tomorrow = format(addDays(new Date(), 1), 'yyyy-MM-dd');

  const form = useForm<z.infer<typeof checkoutSchema>>({
    resolver: zodResolver(checkoutSchema),
    defaultValues: {
      deliveryAddress: '',
      mobileNumber: '',
      latitude: HUB_LAT,
      longitude: HUB_LNG,
      deliveryDate: today,
      paymentMethod: OrderInputPaymentMethod.cod,
      notes: '',
    },
  });

  const selectedDate = form.watch('deliveryDate');
  const lat = form.watch('latitude');
  const lng = form.watch('longitude');

  // Recalculate distance whenever lat/lng changes
  const recalcDistance = useCallback((latitude: number, longitude: number) => {
    const dist = haversineKm(HUB_LAT, HUB_LNG, latitude, longitude);
    setDistanceKm(dist);
  }, []);

  const handleMapChange = (newLat: number, newLng: number, address?: string) => {
    if (!hasValidCoordinates(newLat, newLng)) {
      setLocationConfirmed(false);
      return;
    }
    form.setValue('latitude', newLat, { shouldValidate: true, shouldDirty: true });
    form.setValue('longitude', newLng, { shouldValidate: true, shouldDirty: true });
    if (address?.trim()) {
      form.setValue('deliveryAddress', address.trim(), { shouldValidate: true, shouldDirty: true });
      setLocationConfirmed(true);
    } else {
      setLocationConfirmed(false);
    }
    recalcDistance(newLat, newLng);
  };

  const confirmManualCoordinates = () => {
    if (!manualLatitude.trim() || !manualLongitude.trim()) {
      toast.error('Enter both latitude and longitude to confirm your delivery location.');
      return;
    }
    const latitude = Number(manualLatitude);
    const longitude = Number(manualLongitude);
    if (!hasValidCoordinates(latitude, longitude)) {
      toast.error('Enter valid coordinates: latitude from -90 to 90 and longitude from -180 to 180.');
      return;
    }

    form.setValue('latitude', latitude, { shouldValidate: true, shouldDirty: true });
    form.setValue('longitude', longitude, { shouldValidate: true, shouldDirty: true });
    recalcDistance(latitude, longitude);
    setLocationConfirmed(true);
    toast.success('Delivery coordinates confirmed');
  };

  useEffect(() => {
    if (items.length === 0) setLocation('/cart');
  }, [items, setLocation]);

  useEffect(() => {
    if (!profile || form.formState.isDirty) return;

    const hasSavedCoordinates =
      profile.defaultLatitude != null &&
      profile.defaultLongitude != null &&
      hasValidCoordinates(profile.defaultLatitude, profile.defaultLongitude);
    const latitude = hasSavedCoordinates ? profile.defaultLatitude! : HUB_LAT;
    const longitude = hasSavedCoordinates ? profile.defaultLongitude! : HUB_LNG;
    form.reset({
      deliveryAddress: profile.defaultAddress ?? '',
      mobileNumber: profile.phone?.replace(/^91/, '') ?? '',
      latitude,
      longitude,
      deliveryDate: today,
      paymentMethod: OrderInputPaymentMethod.cod,
      notes: '',
    });
    recalcDistance(latitude, longitude);
    setLocationConfirmed(hasSavedCoordinates);

    const savedAddress = profile.defaultAddress;
    if (hasSavedCoordinates || !savedAddress) return;

    let stillCurrent = true;
    geocodeAddress(savedAddress)
      .then((coordinates) => {
        if (!stillCurrent || !coordinates || form.formState.isDirty) return;
        form.setValue('deliveryAddress', coordinates.formattedAddress || savedAddress, {
          shouldValidate: true,
        });
        form.setValue('latitude', coordinates.lat, { shouldValidate: true });
        form.setValue('longitude', coordinates.lng, { shouldValidate: true });
        recalcDistance(coordinates.lat, coordinates.lng);
        setLocationConfirmed(true);
      })
      .catch(() => {
        if (stillCurrent) {
          toast.info('Review and confirm your delivery pin on the map before placing the order.');
        }
      });

    return () => {
      stillCurrent = false;
    };
  }, [profile, form, form.formState.isDirty, recalcDistance, today]);

  const getLocation = async () => {
    setIsLocating(true);
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          const { latitude, longitude } = position.coords;
          let address: string | undefined;
          try {
            address = (await reverseGeocodeCoordinates(latitude, longitude)) ?? undefined;
          } catch {
            // Coordinates alone are not enough to confirm the delivery address.
          }
          handleMapChange(latitude, longitude, address);
          setIsLocating(false);
          if (address) {
            toast.success('Location found — review the pin before continuing');
          } else {
            toast.error('Could not verify the address. Search and select it on the map before continuing.');
          }
        },
        () => {
          setIsLocating(false);
          toast.error('Location permission was unavailable. Search for your address or place the pin manually.');
        }
      );
    } else {
      setIsLocating(false);
      toast.error('Geolocation is not supported by your browser');
    }
  };

  const createOrder = (values: z.infer<typeof checkoutSchema>) => {
    const orderData = {
      ...values,
      items: items.map(item => ({
        productId: item.product.id,
        weightKg: item.weightKg,
        packOptionId: item.pack.id,
         quantity: item.quantity,
      })),
    };

    createOrderMutation.mutate({ data: orderData }, {
      onSuccess: (res) => {
        clearCart();
        const auth = useAuthStore.getState();
        if (soundEnabledFromStorage()) void playConfiguredSound('order_placed', auth.token, auth.user?.role ?? null);
        toast.success('Order placed successfully!');
        setLocation(`/orders/${res.id}`);
      },
      onError: (err: any) => {
        toast.error(err?.error || 'Failed to place order');
      },
    });
  };

  const onSubmit = (values: z.infer<typeof checkoutSchema>) => {
    if (!locationConfirmed || !hasValidCoordinates(values.latitude, values.longitude)) {
      toast.error('Confirm a valid delivery location before placing the order.');
      return;
    }

    const placeOrder = () => createOrder(values);
    if (saveAsDefault && profile?.firstName && profile.lastName) {
      updateProfileMutation.mutate(
        {
          data: {
            firstName: profile.firstName,
            lastName: profile.lastName,
            phone: values.mobileNumber,
            defaultAddress: values.deliveryAddress,
            defaultLatitude: values.latitude,
            defaultLongitude: values.longitude,
          },
        },
        {
          onSuccess: (result) => {
            setAuth(result.token, result.user);
            queryClient.setQueryData(getGetMeQueryKey(), result.user);
            toast.success('Default delivery details saved');
            placeOrder();
          },
          onError: (error: any) => {
            toast.error(error?.data?.error || 'Unable to save your default delivery details');
          },
        },
      );
      return;
    }

    placeOrder();
  };

  if (items.length === 0) return null;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />

      <div className="container mx-auto px-4 py-12 flex-1">
        <div className="max-w-6xl mx-auto">
          <PageImageBanner src={t('checkoutImage')} label="Secure checkout" />
          <h1 className="font-serif text-3xl md:text-4xl font-bold mb-2">{t('checkoutTitle')}</h1>
          <p className="mb-8 text-muted-foreground">{t('checkoutSubtitle')}</p>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="grid grid-cols-1 lg:grid-cols-3 gap-8">

              {/* Left Column */}
              <div className="lg:col-span-2 space-y-8">

                {/* 1. Location & Address */}
                <Card className="bg-card border-primary/20">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 font-serif text-2xl">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/20 text-primary text-sm font-bold">1</span>
                      Delivery Location
                    </CardTitle>
                    <p className="text-sm text-muted-foreground">
                      Your saved contact and address are ready below. You can edit them for this order.
                    </p>
                  </CardHeader>
                  <CardContent className="space-y-5">
                    <div className="flex items-start gap-3 rounded-xl border border-primary/25 bg-primary/5 p-4">
                      <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                      <div className="min-w-0">
                        <p className="font-medium">Saved delivery details</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {profile?.defaultAddress
                            ? 'We prefilled your default profile details. Confirm the pin for the exact building entrance.'
                            : 'Add your delivery details and confirm the pin for the exact building entrance.'}
                        </p>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border/60 bg-background/40 p-4 text-sm">
                      <div className="flex items-center gap-2 font-medium text-primary">
                        <Check className={`h-4 w-4 ${locationConfirmed ? '' : 'opacity-40'}`} />
                        {locationConfirmed ? 'Delivery location ready' : 'Confirm your delivery location'}
                      </div>
                      <p className="mt-1 text-muted-foreground">
                        Search your address, select a result, or drag the gold pin to your entrance.
                      </p>
                    </div>

                    {/* GPS button */}
                    <Button
                      type="button"
                      variant="outline"
                      className="gap-2 border-primary/50 text-primary hover:bg-primary/10 transition-colors duration-200"
                      onClick={getLocation}
                      disabled={isLocating}
                    >
                      {isLocating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Navigation className="h-4 w-4" />}
                      {isLocating ? 'Locating…' : 'Use Current Location'}
                    </Button>

                     {/* Interactive map */}
                     <MapPicker
                       lat={lat}
                       lng={lng}
                       onChange={handleMapChange}
                       onSelectionPending={() => setLocationConfirmed(false)}
                       onAvailabilityChange={setMapsUnavailable}
                     />

                    {mapsUnavailable && (
                      <div className="space-y-4 rounded-xl border border-primary/30 bg-primary/5 p-4">
                        <div>
                          <p className="font-medium">Confirm your location without the map</p>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Orders need precise coordinates to calculate delivery fees. Use “Use Current Location” above, or enter latitude and longitude from another map app. Do not guess.
                          </p>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1.5">
                            <label htmlFor="manual-delivery-latitude" className="text-sm font-medium">Latitude</label>
                            <Input
                              id="manual-delivery-latitude"
                              data-testid="input-manual-delivery-latitude"
                              type="number"
                              inputMode="decimal"
                              step="any"
                              min="-90"
                              max="90"
                              placeholder="e.g. 16.5062"
                              value={manualLatitude}
                              onChange={(event) => {
                                setManualLatitude(event.target.value);
                                setLocationConfirmed(false);
                              }}
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label htmlFor="manual-delivery-longitude" className="text-sm font-medium">Longitude</label>
                            <Input
                              id="manual-delivery-longitude"
                              data-testid="input-manual-delivery-longitude"
                              type="number"
                              inputMode="decimal"
                              step="any"
                              min="-180"
                              max="180"
                              placeholder="e.g. 80.6480"
                              value={manualLongitude}
                              onChange={(event) => {
                                setManualLongitude(event.target.value);
                                setLocationConfirmed(false);
                              }}
                            />
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          data-testid="button-confirm-manual-location"
                          onClick={confirmManualCoordinates}
                          className="border-primary/50 text-primary"
                        >
                          Confirm Coordinates
                        </Button>
                      </div>
                    )}

                    {/* Distance info */}
                    <div className="flex items-center text-sm text-muted-foreground bg-secondary/30 px-4 py-2.5 rounded-lg border border-border">
                      <MapPin className="h-4 w-4 mr-2 text-primary shrink-0" />
                      {locationConfirmed
                        ? `Distance from hub: ${distanceKm.toFixed(1)} km • Delivery fee: ₹${deliveryCharge}`
                        : 'Move the pin to calculate your delivery fee'}
                    </div>

                    {/* Mobile number */}
                    <FormField
                      control={form.control}
                      name="mobileNumber"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            Mobile Number <span className="text-destructive">*</span>
                          </FormLabel>
                          <FormControl>
                            <div className="relative">
                              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium text-muted-foreground">+91</span>
                              <Input
                                type="tel"
                                placeholder="98765 43210"
                                maxLength={10}
                                className="pl-12 bg-background/50 focus-visible:ring-primary"
                                {...field}
                              />
                            </div>
                          </FormControl>
                          <p className="text-xs text-muted-foreground">Our field executive will call before delivery.</p>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Address */}
                    <FormField
                      control={form.control}
                      name="deliveryAddress"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Complete Address (House No, Building, Street, Area)</FormLabel>
                          <FormControl>
                              <Textarea
                               {...field}
                              placeholder="e.g. Flat 201, Royal Apartments, MG Road, Vijayawada"
                              className="resize-none h-24 bg-background/50 focus-visible:ring-primary"
                               onChange={(event) => {
                                 field.onChange(event);
                                 setLocationConfirmed(false);
                               }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border/50 bg-background/30 p-3">
                      <Checkbox
                        checked={saveAsDefault}
                        onCheckedChange={(checked) => setSaveAsDefault(checked === true)}
                        className="mt-0.5"
                      />
                      <span className="text-sm">
                        <span className="font-medium">Save these details as my default</span>
                        <span className="mt-1 block text-xs text-muted-foreground">
                          Your profile will use this address, mobile number, and pin next time.
                        </span>
                      </span>
                    </label>

                    {/* Notes */}
                    <FormField
                      control={form.control}
                      name="notes"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Delivery Notes (Optional)</FormLabel>
                          <FormControl>
                            <Input
                              placeholder="e.g. Call upon arrival, leave at security"
                              className="bg-background/50"
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </CardContent>
                </Card>

                {/* 2. Schedule */}
                <Card className="bg-card border-primary/20">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 font-serif text-2xl">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/20 text-primary text-sm font-bold">2</span>
                      Delivery Schedule
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <FormField
                      control={form.control}
                      name="deliveryDate"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Select Date</FormLabel>
                          <Select onValueChange={field.onChange} defaultValue={field.value}>
                            <FormControl>
                              <SelectTrigger className="bg-background/50 h-12">
                                <SelectValue placeholder="Select a date" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value={today}>Today ({format(new Date(), 'MMM dd')})</SelectItem>
                              <SelectItem value={tomorrow}>Tomorrow ({format(addDays(new Date(), 1), 'MMM dd')})</SelectItem>
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="timeslotId"
                      render={({ field }) => (
                        <FormItem className="space-y-3">
                          <FormLabel>Select Time Slot</FormLabel>
                          <FormControl>
                            <RadioGroup
                              onValueChange={(val) => {
                                const slot = timeslots?.find(t => t.id.toString() === val);
                                if (slot && !isSlotAvailable(slot, selectedDate, today)) {
                                  toast.error('This delivery slot has already passed. Please select another available time.');
                                  return;
                                }
                                field.onChange(parseInt(val));
                              }}
                              className="grid grid-cols-1 md:grid-cols-2 gap-4"
                            >
                              {loadingTimeslots ? (
                                <div className="col-span-2 py-4 flex justify-center">
                                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                                </div>
                              ) : (
                                timeslots?.filter(t => t.isActive).map((slot) => {
                                  const unavailable = !isSlotAvailable(slot, selectedDate, today);
                                  return (
                                    <FormItem key={slot.id} className="relative">
                                      <FormControl>
                                        <RadioGroupItem
                                          value={slot.id.toString()}
                                          className="peer sr-only"
                                          disabled={unavailable}
                                        />
                                      </FormControl>
                                      <FormLabel className={`flex flex-col items-center justify-between rounded-xl border-2 p-4 transition-all duration-200 ${
                                        unavailable
                                          ? 'border-border/30 bg-secondary/20 cursor-not-allowed opacity-50'
                                          : 'border-border/50 bg-background hover:bg-secondary/50 peer-data-[state=checked]:border-primary peer-data-[state=checked]:bg-primary/5 cursor-pointer'
                                      }`}>
                                        <span className="font-serif text-lg font-bold mb-1">{slot.label}</span>
                                        <span className="text-sm text-muted-foreground">{slot.startHour}:00 – {slot.endHour}:00</span>
                                        {unavailable ? (
                                          <span className="mt-2 text-[10px] font-semibold text-destructive/70 uppercase tracking-wider flex items-center gap-1">
                                            <AlertCircle className="h-3 w-3" /> Slot Passed
                                          </span>
                                        ) : (
                                          <CheckCircle2 className="absolute top-4 right-4 h-5 w-5 text-primary opacity-0 peer-data-[state=checked]:opacity-100 transition-opacity" />
                                        )}
                                      </FormLabel>
                                    </FormItem>
                                  );
                                })
                              )}
                            </RadioGroup>
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </CardContent>
                </Card>

                {/* 3. Payment */}
                <Card className="bg-card border-primary/20">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 font-serif text-2xl">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/20 text-primary text-sm font-bold">3</span>
                      Payment Method
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <FormField
                      control={form.control}
                      name="paymentMethod"
                      render={({ field }) => (
                        <FormItem className="space-y-3">
                          <FormControl>
                            <RadioGroup
                              onValueChange={field.onChange}
                              defaultValue={field.value}
                              className="flex flex-col space-y-3"
                            >
                              <FormItem className="flex items-center space-x-3 space-y-0 rounded-lg border border-border p-4 bg-background hover:bg-secondary/20 transition-colors duration-150 cursor-pointer">
                                <FormControl>
                                  <RadioGroupItem value={OrderInputPaymentMethod.cod} />
                                </FormControl>
                                <FormLabel className="flex-1 font-medium cursor-pointer">
                                  Cash on Delivery
                                  <p className="text-xs text-muted-foreground mt-1 font-normal">Pay when you receive your order</p>
                                </FormLabel>
                              </FormItem>

                              <FormItem className="flex items-center space-x-3 space-y-0 rounded-lg border border-border p-4 bg-background opacity-50 cursor-not-allowed">
                                <FormControl>
                                  <RadioGroupItem value={OrderInputPaymentMethod.online} disabled />
                                </FormControl>
                                <FormLabel className="flex-1 font-medium">
                                  Online Payment
                                  <span className="ml-2 inline-flex items-center rounded-full bg-primary/20 px-2 py-0.5 text-xs font-semibold text-primary">Coming Soon</span>
                                  <p className="text-xs text-muted-foreground mt-1 font-normal">UPI, Cards, Netbanking</p>
                                </FormLabel>
                              </FormItem>
                            </RadioGroup>
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </CardContent>
                </Card>

              </div>

              {/* Right Column - Summary */}
              <div className="lg:col-span-1">
                <Card className="bg-card/50 border-primary/20 sticky top-28">
                  <CardHeader>
                    <CardTitle className="font-serif text-2xl">Order Summary</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4 mb-6 max-h-60 overflow-y-auto pr-2">
                      {items.map((item) => (
                        <div key={`${item.product.id}:${item.pack.id}`} className="flex justify-between items-center text-sm">
                          <div className="flex gap-3 items-center">
                            <span className="font-mono bg-secondary/50 px-2 py-1 rounded text-xs">{item.quantity}×</span>
                            <span className="truncate max-w-[150px]">{item.product.name} <span className="text-muted-foreground">{item.pack.label}</span></span>
                          </div>
                          <span className="font-medium text-right min-w-[60px]">₹{item.pack.price * item.quantity}</span>
                        </div>
                      ))}
                    </div>

                    <Separator className="bg-border/50 my-4" />

                    <div className="space-y-3 text-sm mb-6">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Subtotal</span>
                        <span className="font-medium">₹{subtotal}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Delivery Charge</span>
                        <span className="font-medium">
                          {!locationConfirmed ? 'Pending' : `₹${deliveryCharge}`}
                        </span>
                      </div>
                    </div>

                    <Separator className="bg-border/50 my-4" />

                    <div className="flex justify-between items-center mb-8">
                      <span className="font-bold font-serif text-lg">Total</span>
                      <span className="font-bold font-serif text-primary text-3xl">
                        ₹{locationConfirmed ? total : subtotal}
                      </span>
                    </div>

                    <div className="flex flex-col gap-3">
                      <Button
                        type="submit"
                        size="lg"
                        className="w-full h-14 rounded-xl text-lg shadow-[0_0_20px_rgba(212,175,55,0.15)] hover:shadow-[0_0_30px_rgba(212,175,55,0.25)] hover:scale-[1.01] active:scale-[0.99] transition-all duration-200"
                         disabled={createOrderMutation.isPending || updateProfileMutation.isPending || !locationConfirmed}
                      >
                        {createOrderMutation.isPending && <Loader2 className="mr-2 h-5 w-5 animate-spin" />}
                        Place Royal Order
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="lg"
                        className="w-full h-12 rounded-xl border-border/60 text-muted-foreground hover:text-foreground hover:bg-secondary/50 transition-colors duration-200 gap-2"
                        onClick={() => setLocation('/products')}
                      >
                        <ShoppingBag className="h-4 w-4" />
                        Continue Shopping
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>

            </form>
          </Form>
        </div>
      </div>
    </div>
  );
}
