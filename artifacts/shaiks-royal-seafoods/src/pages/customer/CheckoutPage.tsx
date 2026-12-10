import { usePageContent } from '@/lib/pageContent';
import { PageImageBanner } from '@/components/PageImageBanner';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Navbar } from '@/components/Navbar';
import { useCartStore } from '@/store/useCartStore';
import { playConfiguredSound, soundEnabledFromStorage } from '@/lib/sounds';
import { useRequireAuth } from '@/hooks/useAuthGuard';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  getGetMeQueryKey,
  getGetPublicLiveStockQueryKey,
  getListSavedAddressesQueryKey,
  useCreateOrder,
  useCreateRazorpayOrder,
  useGetRazorpayConfig,
  useQuoteDelivery,
  useReconcileRazorpayOrder,
  useRecordRazorpayFailure,
  useValidateCoupon,
  useVerifyRazorpayPayment,
  useGetMe,
  useListSavedAddresses,
  useListProducts,
  useListTimeslots,
  useSetPrimarySavedAddress,
  useGetPublicLiveStock,
  type SavedAddress,
  type CouponValidation,
  type OrderPricingReview,
  OrderInputPaymentMethod,
  useGetContent,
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
import { Loader2, MapPin, CheckCircle2, AlertCircle, ShoppingBag, Check, UserRound, UsersRound, ExternalLink, TicketPercent, X, Smartphone } from 'lucide-react';
import { SavedAddressBook } from '@/components/customer/SavedAddressBook';
import { openRazorpayUpiCheckout } from '@/lib/razorpay';
import {
  HUB_LAT,
  HUB_LNG,
  MAX_DELIVERY_DISTANCE_KM,
  normalizeDeliverySettings,
} from '@workspace/delivery';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatRupees } from '@/lib/productPricing';
import { resolveCustomerMessage, type CustomerMessageCatalog } from '@/lib/customerMessages';
import { findPackSnapshot, formatAdvanceCouponSummary } from '@/lib/liveStockUi';
import { CalendarClock, Sparkles } from 'lucide-react';

function createCheckoutSchema(message: (id: string) => string) {
return z.object({
  deliveryAddress: z.string().min(10, message('delivery_address_invalid')),
  mobileNumber: z
    .string()
    .min(1, message('mobile_required'))
    .regex(/^[6-9]\d{9}$/, message('mobile_invalid')),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  savedAddressId: z.number().int().positive(message('delivery_location_required')),
  savedAddressVersion: z.number().int().positive(),
  recipientType: z.enum(['self', 'other']),
  recipientName: z.string().optional(),
  timeslotId: z.coerce.number().min(1, message('timeslot_required')),
  deliveryDate: z.string(),
  paymentMethod: z.enum([OrderInputPaymentMethod.cod, OrderInputPaymentMethod.online]),
  notes: z.string().optional(),
}).superRefine((values, context) => {
  if (values.recipientType === 'other' && (values.recipientName?.trim().length ?? 0) < 2) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['recipientName'],
      message: message('recipient_required'),
    });
  }
});
}

const checkoutSchema = createCheckoutSchema((id) => resolveCustomerMessage(undefined, id));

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

function quoteCoordinatesKey(latitude: number, longitude: number) {
  return `${latitude},${longitude}`;
}

function coordinatesMatchForm(
  address: SavedAddress,
  values: Pick<z.infer<typeof checkoutSchema>, 'deliveryAddress' | 'latitude' | 'longitude' | 'savedAddressVersion'>,
) {
  return (
    address.version === values.savedAddressVersion &&
    address.latitude != null &&
    address.longitude != null &&
    address.address === values.deliveryAddress.trim() &&
    address.latitude === values.latitude &&
    address.longitude === values.longitude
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
  const { items, getTotal, clearCart, syncCatalog, preferredDeliveryDate } = useCartStore();
  const queryClient = useQueryClient();
  const [distanceKm, setDistanceKm] = useState<number>(0);
  const [deliveryQuote, setDeliveryQuote] = useState<{ distanceKm: number; deliveryCharge: number } | null>(null);
  const [routeQuoteStatus, setRouteQuoteStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [routeQuoteError, setRouteQuoteError] = useState('');
  const [routeQuoteUnavailable, setRouteQuoteUnavailable] = useState(false);
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [selectedAddressId, setSelectedAddressId] = useState<number | null>(null);
  const [makeSelectedPrimary, setMakeSelectedPrimary] = useState(false);
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [pendingOrder, setPendingOrder] = useState<z.infer<typeof checkoutSchema> | null>(null);
  const [couponCodeInput, setCouponCodeInput] = useState('');
  const [couponError, setCouponError] = useState<string | null>(null);
  const [appliedCoupon, setAppliedCoupon] = useState<CouponValidation | null>(null);
  const [pricingReview, setPricingReview] = useState<OrderPricingReview | null>(null);
  const [verifyingUpiPayment, setVerifyingUpiPayment] = useState(false);
  const submissionKeyRef = useRef<string | null>(null);
  const routeQuoteRequestRef = useRef(0);
  const quotedCoordinatesRef = useRef<string | null>(null);
  const locationSectionRef = useRef<HTMLDivElement>(null);
  const scheduleSectionRef = useRef<HTMLDivElement>(null);

  const { data: timeslots, isLoading: loadingTimeslots } = useListTimeslots();
  const { data: catalog } = useListProducts();
  const { data: liveStock } = useGetPublicLiveStock({
    query: {
      queryKey: getGetPublicLiveStockQueryKey(),
      refetchInterval: 10_000,
    },
  });
  useEffect(() => {
    if (catalog) syncCatalog(catalog);
  }, [catalog, syncCatalog]);
  const { data: profileData } = useGetMe({
    query: {
      enabled: Boolean(token),
      queryKey: getGetMeQueryKey(),
    },
  });
  const addressesQuery = useListSavedAddresses({
    query: {
      enabled: Boolean(token),
      queryKey: getListSavedAddressesQueryKey(),
    },
  });
  const createOrderMutation = useCreateOrder();
  const createRazorpayOrderMutation = useCreateRazorpayOrder();
  const verifyRazorpayPaymentMutation = useVerifyRazorpayPayment();
  const reconcileRazorpayOrderMutation = useReconcileRazorpayOrder();
  const recordRazorpayFailureMutation = useRecordRazorpayFailure();
  const { data: razorpayConfig } = useGetRazorpayConfig();
  const quoteDeliveryMutation = useQuoteDelivery();
  const validateCouponMutation = useValidateCoupon();
  const setPrimaryAddressMutation = useSetPrimarySavedAddress();
  const profile = profileData ?? authUser;
  const { data: customerMessages } = useGetContent<CustomerMessageCatalog>('customer_messages');
  const { data: deliverySettingsData } = useGetContent<unknown>('delivery_settings');
  const deliverySettings = useMemo(
    () => (deliverySettingsData ? normalizeDeliverySettings(deliverySettingsData) : null),
    [deliverySettingsData],
  );
  const activeHubLat = deliverySettings?.hubLatitude ?? HUB_LAT;
  const activeHubLng = deliverySettings?.hubLongitude ?? HUB_LNG;
  const activeMaxDistanceKm = deliverySettings?.maxDistanceKm ?? MAX_DELIVERY_DISTANCE_KM;
  const checkoutValidationSchema = useMemo(
    () => createCheckoutSchema((id) => resolveCustomerMessage(customerMessages, id)),
    [customerMessages],
  );
  const message = (id: string, values: Record<string, string | number> = {}) =>
    resolveCustomerMessage(customerMessages, id, values);
  const addresses = addressesQuery.data ?? [];
  const selectedAddress = addresses.find((address) => address.id === selectedAddressId) ?? null;

  const subtotal = getTotal();
  const deliveryCharge = deliveryQuote?.deliveryCharge ?? 0;
  const routeQuoteReady = routeQuoteStatus === 'ready' && deliveryQuote !== null;
  const displayedSubtotal = pricingReview?.merchandiseSubtotal ?? appliedCoupon?.merchandiseSubtotal ?? subtotal;
  const couponDiscount = pricingReview?.couponDiscount ?? appliedCoupon?.discountAmount ?? 0;
  const displayedDeliveryCharge = pricingReview?.deliveryCharge ?? deliveryCharge;
  const total = pricingReview?.total ?? Math.max(0, displayedSubtotal - couponDiscount) + (routeQuoteReady ? displayedDeliveryCharge : 0);

  const today = liveStock?.todayDate ?? format(new Date(), 'yyyy-MM-dd');
  const tomorrow = liveStock?.advanceDates[0]?.date ?? format(addDays(new Date(), 1), 'yyyy-MM-dd');

  const dateOptions = useMemo(() => {
    if (liveStock?.settings.enabled && liveStock.settings.advanceBookingEnabled) {
      return [
        { date: liveStock.todayDate, label: `Today (${format(new Date(`${liveStock.todayDate}T00:00:00`), 'MMM dd')})`, isAdvance: false },
        ...liveStock.advanceDates.map((d) => ({ date: d.date, label: d.label, isAdvance: true })),
      ];
    }
    return [
      { date: today, label: `Today (${format(new Date(), 'MMM dd')})`, isAdvance: false },
      { date: tomorrow, label: `Tomorrow (${format(addDays(new Date(), 1), 'MMM dd')})`, isAdvance: true },
    ];
  }, [liveStock, today, tomorrow]);

  const dateEligibility = useMemo(() => {
    const qtyByPackKey = new Map<string, { qty: number; label: string }>();
    for (const item of items) {
      const k = `${item.product.id}:${item.pack.id}`;
      const existing = qtyByPackKey.get(k);
      qtyByPackKey.set(k, {
        qty: (existing?.qty ?? 0) + item.quantity,
        label: `${item.product.name} (${item.pack.label})`,
      });
    }

    const byDate = new Map<string, { eligible: boolean; reasons: string[] }>();
    for (const opt of dateOptions) {
      const reasons: string[] = [];
      if (liveStock?.settings.enabled) {
        for (const [k, reqItem] of qtyByPackKey.entries()) {
          const [pidStr, packId] = k.split(':');
          const snap = findPackSnapshot(liveStock, Number(pidStr), packId);
          if (!snap || !snap.trackStock) continue;
          if (!opt.isAdvance) {
            const rem = snap.todayRemaining ?? 0;
            if (reqItem.qty > rem) {
              reasons.push(`${reqItem.label}: only ${rem} left today (you requested ${reqItem.qty})`);
            }
          } else {
            if (!liveStock.settings.advanceBookingEnabled || !snap.advanceBookingEnabled) {
              reasons.push(`${reqItem.label} is not available for advance booking`);
            } else {
              const fut = snap.futureByDate?.[opt.date];
              if (fut && fut.remaining !== null && reqItem.qty > fut.remaining) {
                reasons.push(`${reqItem.label}: only ${fut.remaining} left for ${opt.label}`);
              }
            }
          }
        }
      }
      byDate.set(opt.date, { eligible: reasons.length === 0, reasons });
    }
    return byDate;
  }, [dateOptions, items, liveStock]);

  const todayCheck = dateEligibility.get(today) ?? { eligible: true, reasons: [] };
  const firstEligibleAdvanceDate = useMemo(
    () => dateOptions.find((opt) => opt.isAdvance && (dateEligibility.get(opt.date)?.eligible ?? true))?.date ?? tomorrow,
    [dateOptions, dateEligibility, tomorrow],
  );

  const form = useForm<z.infer<typeof checkoutSchema>>({
    resolver: zodResolver(checkoutValidationSchema),
    defaultValues: {
      deliveryAddress: '',
      mobileNumber: '',
      latitude: activeHubLat,
      longitude: activeHubLng,
      savedAddressId: 0,
      savedAddressVersion: 0,
      recipientType: 'self',
      recipientName: '',
      deliveryDate: preferredDeliveryDate && preferredDeliveryDate > today ? preferredDeliveryDate : today,
      paymentMethod: OrderInputPaymentMethod.cod,
      notes: '',
    },
  });

  const manualDateChangedRef = useRef(false);
  const selectedDate = form.watch('deliveryDate');
  const recipientType = form.watch('recipientType');

  useEffect(() => {
    if (manualDateChangedRef.current || !preferredDeliveryDate || !liveStock?.settings.enabled) return;
    if (preferredDeliveryDate <= today) return;
    const isEligible =
      dateOptions.some((opt) => opt.date === preferredDeliveryDate) &&
      (dateEligibility.get(preferredDeliveryDate)?.eligible ?? true);
    if (isEligible && selectedDate !== preferredDeliveryDate) {
      form.setValue('deliveryDate', preferredDeliveryDate, { shouldValidate: true });
    }
  }, [preferredDeliveryDate, liveStock, today, dateOptions, dateEligibility, selectedDate, form]);

  useEffect(() => {
    if (!todayCheck.eligible && selectedDate === today) {
      form.setValue('deliveryDate', firstEligibleAdvanceDate, { shouldValidate: true });
    }
  }, [todayCheck.eligible, selectedDate, today, firstEligibleAdvanceDate, form]);

  useEffect(() => {
    setCouponError(null);
    if (!appliedCoupon || items.length === 0) return;
    let cancelled = false;
    void validateCouponMutation
      .mutateAsync({
        data: {
          code: appliedCoupon.couponCode ?? couponCodeInput.trim(),
          deliveryDate: selectedDate,
          items: couponItems(),
        },
      })
      .then((result) => {
        if (cancelled) return;
        if (!result.valid) {
          setAppliedCoupon(null);
          setCouponError(result.message);
          setPricingReview((prev) => ({
            error: result.message,
            reason: 'coupon_unavailable',
            couponMessage: result.message,
            couponCode: null,
            merchandiseSubtotal: prev?.merchandiseSubtotal ?? result.merchandiseSubtotal,
            couponDiscount: 0,
            deliveryCharge: prev?.deliveryCharge ?? deliveryCharge,
            total: (prev?.merchandiseSubtotal ?? result.merchandiseSubtotal) + (prev?.deliveryCharge ?? deliveryCharge),
          }));
        } else {
          setCouponError(null);
          setAppliedCoupon(result);
        }
      })
      .catch(() => {
        // Ignore silent background revalidation error
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDate]);

  const recalcDistance = useCallback((latitude: number, longitude: number, confirmed: boolean) => {
    const requestId = ++routeQuoteRequestRef.current;
    setDeliveryQuote(null);
    setDistanceKm(0);
    setRouteQuoteError('');
    setRouteQuoteUnavailable(false);
    quotedCoordinatesRef.current = null;

    if (!confirmed || !hasValidCoordinates(latitude, longitude)) {
      setRouteQuoteStatus('idle');
      return;
    }

    const coordinatesKey = quoteCoordinatesKey(latitude, longitude);
    setRouteQuoteStatus('loading');
    quoteDeliveryMutation.mutate({ data: { latitude, longitude } }, {
      onSuccess: (quote) => {
        if (routeQuoteRequestRef.current !== requestId) return;
        setDeliveryQuote(quote);
        setDistanceKm(quote.distanceKm);
        quotedCoordinatesRef.current = coordinatesKey;
        setRouteQuoteStatus('ready');
      },
      onError: (error: any) => {
        if (routeQuoteRequestRef.current !== requestId) return;
        setRouteQuoteError(error?.data?.error || 'Road distance could not be calculated. Please retry.');
        setRouteQuoteUnavailable(error?.status === 422 || error?.statusCode === 422);
        setRouteQuoteStatus('error');
      },
    });
  }, [quoteDeliveryMutation.mutate]);

  useEffect(() => {
    if (!token) return;
    const pendingRzpOrderId =
      typeof window !== 'undefined'
        ? sessionStorage.getItem('sr_pending_rzp_order')
        : null;
    if (!pendingRzpOrderId) return;

    let cancelled = false;
    setVerifyingUpiPayment(true);
    void reconcileRazorpayOrderMutation
      .mutateAsync({ data: { razorpayOrderId: pendingRzpOrderId } })
      .then((res) => {
        if (cancelled) return;
        sessionStorage.removeItem('sr_pending_rzp_order');
        if (res.paid && res.order) {
          clearCart();
          submissionKeyRef.current = null;
          toast.success(message('order_placed'));
          setLocation(`/orders/${res.order.id}`);
        }
      })
      .catch(() => {
        if (!cancelled) sessionStorage.removeItem('sr_pending_rzp_order');
      })
      .finally(() => {
        if (!cancelled) setVerifyingUpiPayment(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (items.length === 0 && !verifyingUpiPayment) setLocation('/cart');
  }, [items, setLocation, verifyingUpiPayment]);

  useEffect(() => {
    if (!addressesQuery.data || form.formState.isDirty) return;
    const primaryAddress = addresses.find((address) => address.isPrimary) ?? addresses[0];
    if (!primaryAddress) return;
    const hasSavedCoordinates =
      primaryAddress.latitude != null &&
      primaryAddress.longitude != null &&
      hasValidCoordinates(primaryAddress.latitude, primaryAddress.longitude);
    const latitude = hasSavedCoordinates ? primaryAddress.latitude! : activeHubLat;
    const longitude = hasSavedCoordinates ? primaryAddress.longitude! : activeHubLng;
    const currentDeliveryDate = form.getValues('deliveryDate');
    const preservedDeliveryDate =
      currentDeliveryDate && currentDeliveryDate > today
        ? currentDeliveryDate
        : preferredDeliveryDate && preferredDeliveryDate > today
          ? preferredDeliveryDate
          : today;
    setSelectedAddressId(primaryAddress.id);
    form.reset({
      deliveryAddress: primaryAddress.address,
      mobileNumber: profile?.phone?.replace(/^91/, '') ?? '',
      latitude,
      longitude,
      savedAddressId: primaryAddress.id,
      savedAddressVersion: primaryAddress.version,
      recipientType: 'self',
      recipientName: '',
      deliveryDate: preservedDeliveryDate,
      paymentMethod: OrderInputPaymentMethod.cod,
      notes: '',
    });
    recalcDistance(latitude, longitude, hasSavedCoordinates);
    setLocationConfirmed(hasSavedCoordinates);
  }, [addressesQuery.data, addresses, profile, form, form.formState.isDirty, recalcDistance, today]);

  const selectAddress = (address: SavedAddress) => {
    const hasCoordinates =
      address.latitude != null &&
      address.longitude != null &&
      hasValidCoordinates(address.latitude, address.longitude);
    const latitude = hasCoordinates ? address.latitude! : activeHubLat;
    const longitude = hasCoordinates ? address.longitude! : activeHubLng;
    setSelectedAddressId(address.id);
    setMakeSelectedPrimary(false);
    form.setValue('savedAddressId', address.id, { shouldValidate: true, shouldDirty: true });
    form.setValue('savedAddressVersion', address.version, { shouldValidate: true, shouldDirty: true });
    form.setValue('deliveryAddress', address.address, { shouldValidate: true, shouldDirty: true });
    form.setValue('latitude', latitude, { shouldValidate: true, shouldDirty: true });
    form.setValue('longitude', longitude, { shouldValidate: true, shouldDirty: true });
    recalcDistance(latitude, longitude, hasCoordinates);
    setLocationConfirmed(hasCoordinates);
  };

  const couponItems = () => items.map(item => ({
    productId: item.product.id,
    weightKg: item.weightKg,
    packOptionId: item.pack.id,
    quantity: item.quantity,
  }));

  const applyCoupon = async (overrideCode?: string) => {
    const code = (overrideCode ?? couponCodeInput).trim();
    if (overrideCode !== undefined) {
      setCouponCodeInput(overrideCode);
    }
    setCouponError(null);
    if (!code) {
      const msg = message('coupon_code_required');
      setCouponError(msg);
      toast.error(msg);
      return;
    }
    if (items.length === 0) {
      const msg = message('coupon_cart_empty');
      setCouponError(msg);
      toast.error(msg);
      return;
    }
    try {
      const result = await validateCouponMutation.mutateAsync({
        data: { code, deliveryDate: selectedDate, items: couponItems() },
      });
      if (!result.valid) {
        setAppliedCoupon(null);
        setPricingReview(null);
        setCouponError(result.message);
        toast.error(result.message);
        return;
      }
      setAppliedCoupon(result);
      setPricingReview(null);
      setCouponError(null);
      setCouponCodeInput(result.couponCode ?? code);
      toast.success(result.message);
    } catch (error: any) {
      const msg = error?.data?.error || message('coupon_service_failure');
      setCouponError(msg);
      toast.error(msg);
    }
  };

  const removeCoupon = () => {
    setAppliedCoupon(null);
    setPricingReview(null);
    setCouponError(null);
    setCouponCodeInput('');
  };

  const handleOrderPricingError = (err: any) => {
    const updatedQuote = err?.data as OrderPricingReview | undefined;
    if (updatedQuote && typeof updatedQuote.total === 'number') {
      setConfirmationOpen(false);
      setPendingOrder(null);
      submissionKeyRef.current = null;
      setPricingReview(updatedQuote);
      if (!updatedQuote.couponCode) {
        setAppliedCoupon(null);
      } else {
        setAppliedCoupon(current => current ? {
          ...current,
          couponCode: updatedQuote.couponCode,
          merchandiseSubtotal: updatedQuote.merchandiseSubtotal,
          discountAmount: updatedQuote.couponDiscount,
          merchandiseAfterCoupon: updatedQuote.merchandiseSubtotal - updatedQuote.couponDiscount,
        } : current);
      }
      void queryClient.invalidateQueries({ queryKey: ['/api/products'] });
      void queryClient.invalidateQueries({ queryKey: getGetPublicLiveStockQueryKey() });
      toast.error(updatedQuote.couponMessage || updatedQuote.error);
      return;
    }
    void queryClient.invalidateQueries({ queryKey: getGetPublicLiveStockQueryKey() });
    toast.error(err?.data?.error || message('order_failed'));
  };

  const completeSuccessfulOrder = (orderId: number) => {
    clearCart();
    void queryClient.invalidateQueries({ queryKey: getGetPublicLiveStockQueryKey() });
    submissionKeyRef.current = null;
    setConfirmationOpen(false);
    setPendingOrder(null);
    const auth = useAuthStore.getState();
    if (soundEnabledFromStorage()) void playConfiguredSound('order_placed', auth.token, auth.user?.role ?? null);
    toast.success(message('order_placed'));
    setLocation(`/orders/${orderId}`);
  };

  const placeOrder = async (values: z.infer<typeof checkoutSchema>) => {
    if (!selectedAddress || !locationConfirmed || !hasValidCoordinates(values.latitude, values.longitude)) {
      form.setError('deliveryAddress', { message: message(selectedAddress ? 'delivery_pin_unconfirmed' : 'delivery_location_required') });
      locationSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!routeQuoteReady || quotedCoordinatesRef.current !== quoteCoordinatesKey(values.latitude, values.longitude)) {
      form.setError('deliveryAddress', { message: routeQuoteError || message('delivery_failure') });
      locationSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const submissionKey = submissionKeyRef.current ?? crypto.randomUUID();
    submissionKeyRef.current = submissionKey;
    const orderData = {
      ...values,
      recipientName: values.recipientType === 'other' ? values.recipientName?.trim() : undefined,
      submissionKey,
      couponCode: appliedCoupon?.couponCode ?? undefined,
      expectedTotal: Number(total.toFixed(2)),
      items: couponItems(),
    };

    if (values.paymentMethod === OrderInputPaymentMethod.online) {
      let session;
      try {
        session = await createRazorpayOrderMutation.mutateAsync({ data: orderData });
      } catch (err: any) {
        handleOrderPricingError(err);
        return;
      }

      // Close Radix confirmation dialog before opening Razorpay Checkout so its focus trap never blocks UPI inputs.
      setConfirmationOpen(false);
      setPendingOrder(null);
      try {
        sessionStorage.setItem('sr_pending_rzp_order', session.razorpayOrderId);
      } catch {
        // Ignore storage restriction errors in private browsing.
      }

      try {
        await openRazorpayUpiCheckout({
          keyId: session.keyId,
          razorpayOrderId: session.razorpayOrderId,
          amountPaise: session.amountPaise,
          currency: session.currency,
          businessName: session.businessName,
          prefill: session.customerPrefill,
          onSuccess: async (paymentResponse) => {
            setVerifyingUpiPayment(true);
            try {
              const verifiedOrder = await verifyRazorpayPaymentMutation.mutateAsync({
                data: {
                  razorpayOrderId: paymentResponse.razorpay_order_id,
                  razorpayPaymentId: paymentResponse.razorpay_payment_id,
                  razorpaySignature: paymentResponse.razorpay_signature,
                },
              });
              try { sessionStorage.removeItem('sr_pending_rzp_order'); } catch {}
              completeSuccessfulOrder(verifiedOrder.id);
            } catch (verifyErr: any) {
              try {
                const recovered = await reconcileRazorpayOrderMutation.mutateAsync({
                  data: { razorpayOrderId: session.razorpayOrderId },
                });
                if (recovered.paid && recovered.order) {
                  try { sessionStorage.removeItem('sr_pending_rzp_order'); } catch {}
                  completeSuccessfulOrder(recovered.order.id);
                  return;
                }
              } catch {
                // Fall through to showing error toast.
              }
              toast.error(
                verifyErr?.data?.error ||
                  'Payment verification failed. Contact support if any amount was deducted.',
              );
            } finally {
              setVerifyingUpiPayment(false);
            }
          },
          onDismiss: async () => {
            setVerifyingUpiPayment(true);
            try {
              const reconciled = await reconcileRazorpayOrderMutation.mutateAsync({
                data: { razorpayOrderId: session.razorpayOrderId },
              });
              if (reconciled.paid && reconciled.order) {
                try { sessionStorage.removeItem('sr_pending_rzp_order'); } catch {}
                completeSuccessfulOrder(reconciled.order.id);
                return;
              }
            } catch {
              // Fall back to treating as cancelled.
            } finally {
              setVerifyingUpiPayment(false);
            }
            try { sessionStorage.removeItem('sr_pending_rzp_order'); } catch {}
            submissionKeyRef.current = null;
            recordRazorpayFailureMutation.mutate({
              data: {
                razorpayOrderId: session.razorpayOrderId,
                reason: 'Cancelled by customer',
              },
            });
            toast.info('UPI payment cancelled — no amount was charged.');
          },
          onFailure: (reason) => {
            recordRazorpayFailureMutation.mutate({
              data: {
                razorpayOrderId: session.razorpayOrderId,
                reason,
              },
            });
            toast.error(reason);
          },
        });
      } catch (loadErr: any) {
        try { sessionStorage.removeItem('sr_pending_rzp_order'); } catch {}
        submissionKeyRef.current = null;
        toast.error(loadErr?.message || 'Could not open UPI checkout. Please try again.');
      }
      return;
    }

    createOrderMutation.mutate({ data: orderData }, {
      onSuccess: (res) => completeSuccessfulOrder(res.id),
      onError: handleOrderPricingError,
    });
  };

  const onSubmit = (values: z.infer<typeof checkoutSchema>) => {
    const address = addresses.find((candidate) => candidate.id === values.savedAddressId);
    if (!address || !locationConfirmed || !coordinatesMatchForm(address, values)) {
      form.setError('deliveryAddress', { message: message(address ? 'delivery_pin_unconfirmed' : 'delivery_location_required') });
      locationSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!routeQuoteReady || quotedCoordinatesRef.current !== quoteCoordinatesKey(values.latitude, values.longitude)) {
      form.setError('deliveryAddress', { message: routeQuoteError || message('delivery_failure') });
      locationSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setPendingOrder(values);
    setConfirmationOpen(true);
  };

  const handleInvalidSubmit = (errors: Record<string, unknown>) => {
    const invalid = Object.keys(errors);
    if (invalid.some((field) => ['deliveryAddress', 'savedAddressId', 'latitude', 'longitude'].includes(field))) {
      locationSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      locationSectionRef.current?.focus();
    } else if (invalid.includes('timeslotId')) {
      scheduleSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      scheduleSectionRef.current?.focus();
    } else if (invalid.includes('mobileNumber')) {
      form.setFocus('mobileNumber');
    } else if (invalid.includes('recipientName')) {
      form.setFocus('recipientName');
    } else {
      form.setFocus('mobileNumber');
    }
  };

  const confirmPlaceOrder = async () => {
    if (!pendingOrder || !selectedAddress) return;
    if (!routeQuoteReady || quotedCoordinatesRef.current !== quoteCoordinatesKey(pendingOrder.latitude, pendingOrder.longitude)) {
      toast.error(routeQuoteError || 'Road distance must be available before placing the order.');
      return;
    }
    if (
      pendingOrder.savedAddressId !== selectedAddress.id ||
      !coordinatesMatchForm(selectedAddress, pendingOrder)
    ) {
      setLocationConfirmed(false);
      toast.error('The selected address changed after review. Confirm it again before ordering.');
      setConfirmationOpen(false);
      setPendingOrder(null);
      submissionKeyRef.current = null;
      return;
    }
    if (makeSelectedPrimary && !selectedAddress.isPrimary) {
      try {
        await setPrimaryAddressMutation.mutateAsync({ id: selectedAddress.id });
        await queryClient.invalidateQueries({ queryKey: getListSavedAddressesQueryKey() });
      } catch (error) {
        toast.error((error as any)?.data?.error || 'Could not set this as your primary address.');
        return;
      }
    }
    await placeOrder(pendingOrder);
  };

  const isPlacingOrPaying =
    createOrderMutation.isPending ||
    createRazorpayOrderMutation.isPending ||
    setPrimaryAddressMutation.isPending ||
    verifyingUpiPayment;

  const closeConfirmation = () => {
    if (isPlacingOrPaying) return;
    setConfirmationOpen(false);
    setPendingOrder(null);
    submissionKeyRef.current = null;
  };

  const changeRecipient = (recipientType: 'self' | 'other') => {
    form.setValue('recipientType', recipientType, { shouldValidate: true, shouldDirty: true });
    form.setValue('recipientName', '', { shouldValidate: recipientType === 'other', shouldDirty: true });
    form.setValue(
      'mobileNumber',
      recipientType === 'self' ? profile?.phone?.replace(/^91/, '') ?? '' : '',
      { shouldValidate: true, shouldDirty: true },
    );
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
            <form onSubmit={form.handleSubmit(onSubmit, handleInvalidSubmit)} className="grid grid-cols-1 lg:grid-cols-3 gap-8">

              {/* Left Column */}
              <div className="lg:col-span-2 space-y-8">

                {/* 1. Delivery address and recipient */}
                <div className="space-y-4">
                  <div>
                    <h2 className="flex items-center gap-2 font-serif text-2xl font-bold">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/20 text-sm text-primary">1</span>
                      Delivery details
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">Select a saved address or add another. Your primary address changes only when you choose that option.</p>
                  </div>
                  <SavedAddressBook
                    mode="select"
                    selectedAddressId={selectedAddressId}
                    onSelect={selectAddress}
                    onSaved={selectAddress}
                  />
                  <Card ref={locationSectionRef} tabIndex={-1} className="bg-card border-primary/20 outline-none">
                    <CardContent className="space-y-5 p-4 sm:p-6">
                      {selectedAddress ? (
                        <div className="rounded-xl border border-border/60 bg-background/40 p-4">
                          <div className="flex items-center gap-2 font-medium">
                            <Check className={`h-4 w-4 ${locationConfirmed ? 'text-emerald-600' : 'text-amber-600'}`} />
                            {locationConfirmed ? `${selectedAddress.label} address confirmed` : 'This address needs map confirmation'}
                          </div>
                          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{selectedAddress.address}</p>
                          {locationConfirmed && selectedAddress.latitude != null && selectedAddress.longitude != null && (
                            <p className="mt-2 text-xs text-muted-foreground">
                              Pin: {selectedAddress.latitude.toFixed(5)}, {selectedAddress.longitude.toFixed(5)}
                            </p>
                          )}
                          <div className="mt-3 flex items-center rounded-lg border border-border bg-secondary/30 px-3 py-2.5 text-sm text-muted-foreground">
                            <MapPin className="mr-2 h-4 w-4 shrink-0 text-primary" />
                            {locationConfirmed
                              ? routeQuoteStatus === 'ready'
                                ? message('delivery_available', { distance: distanceKm.toFixed(1), fee: deliveryCharge })
                                : routeQuoteStatus === 'loading'
                                  ? 'Calculating driving distance from the delivery hub…'
                                  : routeQuoteStatus === 'error'
                                    ? routeQuoteUnavailable ? message('delivery_unavailable', { maxDistance: activeMaxDistanceKm }) : message('delivery_failure')
                                    : 'Road distance is waiting to be calculated'
                              : message(selectedAddress ? 'delivery_pin_unconfirmed' : 'delivery_location_required')}
                          </div>
                          <FormField control={form.control} name="deliveryAddress" render={() => (
                            <FormItem><FormMessage /></FormItem>
                          )} />
                          {locationConfirmed && routeQuoteStatus === 'error' && (
                            <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
                              <span>{routeQuoteError || message(routeQuoteUnavailable ? 'delivery_unavailable' : 'delivery_failure', { maxDistance: activeMaxDistanceKm })}</span>
                              {!routeQuoteUnavailable && <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => recalcDistance(form.getValues('latitude'), form.getValues('longitude'), true)}
                              >
                                Retry distance
                              </Button>}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
                          <p className="font-medium">Add a delivery address to continue</p>
                          <p className="mt-1 text-muted-foreground">Choose a saved address, or add one and confirm its Google Maps pin.</p>
                        </div>
                      )}

                      {selectedAddress && !selectedAddress.isPrimary && (
                        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border/50 bg-background/30 p-3">
                          <Checkbox
                            checked={makeSelectedPrimary}
                            onCheckedChange={(checked) => setMakeSelectedPrimary(checked === true)}
                            className="mt-0.5"
                          />
                          <span className="text-sm">
                            <span className="font-medium">Make this my primary address for future orders</span>
                            <span className="mt-1 block text-xs text-muted-foreground">This updates your default only because you selected this option.</span>
                          </span>
                        </label>
                      )}

                      <div className="space-y-3">
                        <p className="font-medium">Who should receive this order?</p>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <button
                            type="button"
                            onClick={() => changeRecipient('self')}
                            className={`flex items-center gap-3 rounded-xl border p-4 text-left ${
                              recipientType === 'self' ? 'border-primary bg-primary/5' : 'border-border'
                            }`}
                          >
                            <UserRound className="h-5 w-5 text-primary" />
                            <span><span className="block font-medium">Deliver to me</span><span className="text-xs text-muted-foreground">{profile?.name || 'My account details'}</span></span>
                          </button>
                          <button
                            type="button"
                            onClick={() => changeRecipient('other')}
                            className={`flex items-center gap-3 rounded-xl border p-4 text-left ${
                              recipientType === 'other' ? 'border-primary bg-primary/5' : 'border-border'
                            }`}
                          >
                            <UsersRound className="h-5 w-5 text-primary" />
                            <span><span className="block font-medium">Order for someone else</span><span className="text-xs text-muted-foreground">Enter their name and delivery phone</span></span>
                          </button>
                        </div>
                      </div>

                      {recipientType === 'other' && (
                        <FormField
                          control={form.control}
                          name="recipientName"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Recipient name <span className="text-destructive">*</span></FormLabel>
                              <FormControl><Input placeholder="Name of the person receiving the order" {...field} /></FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      )}

                      <FormField
                        control={form.control}
                        name="mobileNumber"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{recipientType === 'other' ? 'Recipient mobile number' : 'Mobile number for this delivery'} <span className="text-destructive">*</span></FormLabel>
                            <FormControl>
                              <div className="relative">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium text-muted-foreground">+91</span>
                                <Input type="tel" inputMode="numeric" placeholder="98765 43210" maxLength={10} className="pl-12 bg-background/50" {...field} />
                              </div>
                            </FormControl>
                            <p className="text-xs text-muted-foreground">The field executive will call this number before delivery. It will not change your account phone.</p>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </CardContent>
                  </Card>

                  <Card className="bg-card border-primary/20">
                    <CardContent className="p-4 sm:p-6">
                      <FormField
                        control={form.control}
                        name="notes"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Delivery Notes (Optional)</FormLabel>
                            <FormControl><Input placeholder="e.g. Call upon arrival, leave at security" className="bg-background/50" {...field} /></FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </CardContent>
                  </Card>
                </div>

                {/* 2. Schedule */}
                <Card ref={scheduleSectionRef} tabIndex={-1} className="bg-card border-primary/20 outline-none">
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
                          {!todayCheck.eligible && (
                            <div
                              className="mb-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-950 dark:text-amber-100"
                              data-testid="checkout-today-unavailable-banner"
                            >
                              <p className="flex items-center gap-1.5 font-semibold">
                                <CalendarClock className="h-4 w-4 shrink-0" />
                                Today&apos;s batch cannot fulfill all items — Advance Booking selected
                              </p>
                              <ul className="mt-1 list-disc pl-4 space-y-0.5">
                                {todayCheck.reasons.map((r) => (
                                  <li key={r}>{r}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                          <Select
                            value={field.value}
                            onValueChange={(val) => {
                              manualDateChangedRef.current = true;
                              field.onChange(val);
                            }}
                          >
                            <FormControl>
                              <SelectTrigger className="bg-background/50 h-12" data-testid="select-delivery-date">
                                <SelectValue placeholder="Select a date" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {dateOptions.map((opt) => {
                                const check = dateEligibility.get(opt.date);
                                const disabled = check ? !check.eligible : false;
                                return (
                                  <SelectItem key={opt.date} value={opt.date} disabled={disabled}>
                                    {opt.label}{disabled ? ' (Unavailable for cart)' : ''}
                                  </SelectItem>
                                );
                              })}
                            </SelectContent>
                          </Select>
                          {selectedDate > today && (
                            <p className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300">
                              <Sparkles className="h-3.5 w-3.5 shrink-0" />
                              Advance booking confirmed for {dateOptions.find((d) => d.date === selectedDate)?.label ?? selectedDate}.
                            </p>
                          )}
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

                              {(() => {
                                const onlineEnabled = razorpayConfig?.enabled ?? false;
                                return (
                                  <FormItem
                                    className={`flex items-center space-x-3 space-y-0 rounded-lg border border-border p-4 bg-background transition-colors duration-150 ${
                                      onlineEnabled
                                        ? 'hover:bg-secondary/20 cursor-pointer'
                                        : 'opacity-50 cursor-not-allowed'
                                    }`}
                                  >
                                    <FormControl>
                                      <RadioGroupItem
                                        value={OrderInputPaymentMethod.online}
                                        disabled={!onlineEnabled}
                                        data-testid="radio-payment-online-upi"
                                      />
                                    </FormControl>
                                    <FormLabel
                                      className={`flex-1 font-medium ${
                                        onlineEnabled ? 'cursor-pointer' : 'cursor-not-allowed'
                                      }`}
                                    >
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="inline-flex items-center gap-1.5">
                                          <Smartphone className="h-4 w-4 text-primary" />
                                          Online Payment (UPI)
                                        </span>
                                        <span className="inline-flex items-center rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary">
                                          {onlineEnabled ? 'GPay · PhonePe · Paytm · QR' : 'Unavailable'}
                                        </span>
                                      </div>
                                      <p className="text-xs text-muted-foreground mt-1 font-normal">
                                        {onlineEnabled
                                          ? 'Fast, secure UPI payment via Razorpay — instant confirmation'
                                          : 'Online UPI payment is currently unavailable. Please use Cash on Delivery.'}
                                      </p>
                                    </FormLabel>
                                  </FormItem>
                                );
                              })()}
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
                          <span className="font-medium text-right min-w-[60px]">{formatRupees(item.pack.price * item.quantity)}</span>
                        </div>
                      ))}
                    </div>

                    <div className="mb-5 rounded-xl border border-border/70 bg-background/40 p-3">
                      <label htmlFor="checkout-coupon-code" className="mb-2 flex items-center gap-2 text-sm font-medium">
                        <TicketPercent className="h-4 w-4 text-primary" />
                        Coupon code
                      </label>
                      {liveStock?.settings.enabled && selectedDate <= today && (liveStock.instantCoupons?.length ?? 0) > 0 && (
                        <div className="mb-2.5 flex flex-wrap items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-2 text-xs">
                          <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                            Instant delivery offer:
                          </span>
                          {liveStock.instantCoupons.map((coupon) => (
                            <button
                              key={coupon.code}
                              type="button"
                              disabled={validateCouponMutation.isPending}
                              onClick={() => void applyCoupon(coupon.code)}
                              className="inline-flex items-center gap-1 rounded-full border border-emerald-600/40 bg-card px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-700 hover:bg-emerald-600 hover:text-white cursor-pointer transition dark:text-emerald-300"
                            >
                              {coupon.code} · {formatAdvanceCouponSummary(coupon)}
                            </button>
                          ))}
                        </div>
                      )}
                      {liveStock?.settings.enabled && liveStock.advanceCoupons.length > 0 && (
                        <div className="mb-2.5 flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-xs">
                          <span className="font-semibold text-amber-900 dark:text-amber-200">
                            {selectedDate > today ? 'Advance offer unlocked:' : 'Advance booking offer:'}
                          </span>
                          {liveStock.advanceCoupons.map((coupon) => (
                            <button
                              key={coupon.code}
                              type="button"
                              disabled={selectedDate <= today || validateCouponMutation.isPending}
                              onClick={() => void applyCoupon(coupon.code)}
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-bold transition ${
                                selectedDate > today
                                  ? 'border-amber-600/40 bg-card text-primary hover:bg-primary hover:text-primary-foreground cursor-pointer'
                                  : 'border-border bg-background/60 text-muted-foreground opacity-80 cursor-not-allowed'
                              }`}
                            >
                              {coupon.code} · {formatAdvanceCouponSummary(coupon)}
                            </button>
                          ))}
                          {selectedDate <= today && (
                            <span className="text-[11px] text-muted-foreground">
                              Select Tomorrow or later to apply
                            </span>
                          )}
                        </div>
                      )}
                      <div className="flex gap-2">
                        <Input
                          id="checkout-coupon-code"
                          value={couponCodeInput}
                          maxLength={32}
                          autoComplete="off"
                          placeholder="Enter code"
                          onChange={(event) => {
                            const nextCode = event.target.value;
                            setCouponCodeInput(nextCode);
                            setCouponError(null);
                            if (appliedCoupon && nextCode.trim().toUpperCase() !== appliedCoupon.couponCode) {
                              setAppliedCoupon(null);
                              setPricingReview(null);
                            }
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              void applyCoupon();
                            }
                          }}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => void applyCoupon()}
                          disabled={validateCouponMutation.isPending || items.length === 0}
                        >
                          {validateCouponMutation.isPending
                            ? <Loader2 className="h-4 w-4 animate-spin" />
                            : 'Apply'}
                        </Button>
                      </div>
                      {appliedCoupon && (
                        <div className="mt-2 flex items-start justify-between gap-2 text-sm text-success">
                          <p>{appliedCoupon.message}</p>
                          <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label="Remove coupon" onClick={removeCoupon}>
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                      )}
                      {couponError && !appliedCoupon && (
                        <div role="alert" className="mt-2 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs font-medium text-destructive" data-testid="text-coupon-error">
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>{couponError}</span>
                        </div>
                      )}
                      {pricingReview?.couponMessage && !appliedCoupon && !couponError && (
                        <p role="alert" className="mt-2 text-sm text-destructive">{pricingReview.couponMessage}</p>
                      )}
                      {pricingReview?.reason === 'pricing_changed' && (
                        <p role="status" className="mt-2 text-sm text-amber-700">
                          Prices were updated. Review the new total before placing your order.
                        </p>
                      )}
                    </div>

                    <Separator className="bg-border/50 my-4" />

                    <div className="space-y-3 text-sm mb-6">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Subtotal</span>
                        <span className="font-medium">{formatRupees(displayedSubtotal)}</span>
                      </div>
                      {couponDiscount > 0 && (
                        <div className="flex justify-between text-success">
                          <span>Coupon {appliedCoupon?.couponCode ?? pricingReview?.couponCode}</span>
                          <span>−{formatRupees(couponDiscount)}</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Delivery Charge</span>
                        <span className="font-medium">
                          {!routeQuoteReady ? routeQuoteStatus === 'error' ? 'Unavailable' : 'Pending' : formatRupees(displayedDeliveryCharge)}
                        </span>
                      </div>
                    </div>

                    <Separator className="bg-border/50 my-4" />

                    <div className="flex justify-between items-center mb-8">
                      <span className="font-bold font-serif text-lg">Total</span>
                      <span className="font-bold font-serif text-primary text-3xl">
                        {routeQuoteReady
                          ? formatRupees(total)
                          : routeQuoteStatus === 'error'
                            ? 'Pending'
                            : formatRupees(Math.max(0, displayedSubtotal - couponDiscount))}
                      </span>
                    </div>

                    <div className="flex flex-col gap-3">
                      <Button
                        type="submit"
                        size="lg"
                        className="w-full h-14 rounded-xl text-lg shadow-[0_0_20px_rgba(212,175,55,0.15)] hover:shadow-[0_0_30px_rgba(212,175,55,0.25)] hover:scale-[1.01] active:scale-[0.99] transition-all duration-200"
                        disabled={isPlacingOrPaying || !locationConfirmed || !selectedAddress || !routeQuoteReady}
                      >
                        Review order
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
      <Dialog
        open={confirmationOpen}
        onOpenChange={(open) => {
          if (isPlacingOrPaying) return;
          setConfirmationOpen(open);
          if (!open) {
            setPendingOrder(null);
            submissionKeyRef.current = null;
          }
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="font-serif text-2xl">Confirm your delivery details</DialogTitle>
            <DialogDescription>Review the exact address, recipient, and payable amount before placing your order.</DialogDescription>
          </DialogHeader>
          {pendingOrder && selectedAddress && (
            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-secondary/20 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 font-semibold">
                    <MapPin className="h-4 w-4 text-primary" />
                    {selectedAddress.label}{selectedAddress.isPrimary ? ' · Primary' : ''}
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                    <Check className="h-3.5 w-3.5" /> Map pin confirmed
                  </span>
                </div>
                <p className="mt-2 break-words text-sm leading-relaxed">{selectedAddress.address}</p>
                {selectedAddress.latitude != null && selectedAddress.longitude != null && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>Coordinates {selectedAddress.latitude.toFixed(5)}, {selectedAddress.longitude.toFixed(5)}</span>
                    <a
                      href={`https://maps.google.com/?q=${selectedAddress.latitude},${selectedAddress.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                    >
                      Open map <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-border p-4">
                <p className="font-medium">
                  {pendingOrder.recipientType === 'other' ? pendingOrder.recipientName : profile?.name || 'You'}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">+91 {pendingOrder.mobileNumber}</p>
                {pendingOrder.recipientType === 'other' && (
                  <p className="mt-2 text-xs text-muted-foreground">This recipient information is saved only with this order.</p>
                )}
              </div>
              <div className="space-y-2 rounded-xl border border-border p-4 text-sm">
                <div className="flex justify-between"><span className="text-muted-foreground">Items subtotal</span><span>{formatRupees(displayedSubtotal)}</span></div>
                {couponDiscount > 0 && (
                  <div className="flex justify-between text-success">
                    <span>Coupon {appliedCoupon?.couponCode ?? pricingReview?.couponCode}</span>
                    <span>−{formatRupees(couponDiscount)}</span>
                  </div>
                )}
                <div className="flex justify-between"><span className="text-muted-foreground">Delivery distance from hub</span><span>{distanceKm.toFixed(1)} km</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Delivery fee</span><span>{formatRupees(displayedDeliveryCharge)}</span></div>
                <Separator className="my-2" />
                <div className="flex justify-between text-base font-bold"><span>Total payable</span><span className="text-primary">{formatRupees(total)}</span></div>
              </div>
              {makeSelectedPrimary && !selectedAddress.isPrimary && (
                <p className="text-sm text-muted-foreground">This address will become your primary address for future orders.</p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={closeConfirmation}
              disabled={isPlacingOrPaying}
            >
              Change details
            </Button>
            <Button
              type="button"
              onClick={() => void confirmPlaceOrder()}
              disabled={isPlacingOrPaying || !pendingOrder || !selectedAddress}
              data-testid="button-confirm-place-order"
            >
              {isPlacingOrPaying && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {pendingOrder?.paymentMethod === OrderInputPaymentMethod.online
                ? 'Pay via UPI & Place Order'
                : 'Confirm & place order'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {verifyingUpiPayment && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
        >
          <div className="max-w-sm rounded-2xl border border-primary/30 bg-card p-6 text-center shadow-xl space-y-3">
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />
            <h3 className="font-serif text-lg font-bold">Verifying UPI payment</h3>
            <p className="text-sm text-muted-foreground">
              Please wait a moment while we confirm your payment and create your order.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
