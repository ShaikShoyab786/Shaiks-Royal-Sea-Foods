import { usePageContent } from '@/lib/pageContent';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetMeQueryKey,
  useGetMe,
  useUpdateMyProfile,
} from '@workspace/api-client-react';
import { UserRole } from '@workspace/api-client-react';
import { useAuthStore } from '@/store/useAuthStore';
import { useRequireAuth } from '@/hooks/useAuthGuard';
import { Navbar } from '@/components/Navbar';
import { PageImageBanner } from '@/components/PageImageBanner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { MapPicker } from '@/components/MapPicker';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from 'sonner';
import {
  ArrowRight,
  Check,
  Edit3,
  Home,
  Loader2,
  LockKeyhole,
  Mail,
  MapPin,
  Phone,
  UserRound,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { HUB_LAT, HUB_LNG } from '@workspace/delivery';

const profileSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(80),
  lastName: z.string().trim().min(1, 'Last name is required').max(80),
  phone: z.string().regex(/^\+?[1-9]\d{9,14}$/, 'Enter a valid mobile number'),
  defaultAddress: z.string().trim().min(5, 'Enter your complete delivery address').max(500),
});

type ProfileFormValues = z.infer<typeof profileSchema>;
type Coordinates = { lat: number; lng: number };

function getValidCoordinates(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): Coordinates | null {
  if (
    typeof latitude !== 'number' ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    typeof longitude !== 'number' ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }
  return { lat: latitude, lng: longitude };
}

function formatPhone(phone: string | null | undefined) {
  if (!phone) return 'Not added yet';
  return phone.startsWith('91') ? `+${phone}` : phone;
}

function DetailValue({
  testId,
  children,
  muted = false,
}: {
  testId: string;
  children: React.ReactNode;
  muted?: boolean;
}) {
  return (
    <p data-testid={testId} className={`text-sm leading-relaxed ${muted ? 'text-muted-foreground' : 'text-foreground'}`}>
      {children}
    </p>
  );
}

export default function AccountPage() {
  const t = usePageContent();
  useRequireAuth([UserRole.customer]);
  const { token, user: storedUser, setAuth } = useAuthStore();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [addressCoordinates, setAddressCoordinates] = useState<Coordinates | null>(null);
  const [addressLocationConfirmed, setAddressLocationConfirmed] = useState(false);
  const [mapsUnavailable, setMapsUnavailable] = useState(false);

  const profileQuery = useGetMe({
    query: {
      enabled: Boolean(token),
      queryKey: getGetMeQueryKey(),
    },
  });
  const updateProfileMutation = useUpdateMyProfile();
  const profile = profileQuery.data ?? storedUser;

  const form = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      firstName: '',
      lastName: '',
      phone: '',
      defaultAddress: '',
    },
  });

  useEffect(() => {
    if (profile && !editing && !form.formState.isDirty) {
      form.reset({
        firstName: profile.firstName ?? '',
        lastName: profile.lastName ?? '',
        phone: formatPhone(profile.phone).replace(/^\+/, ''),
        defaultAddress: profile.defaultAddress ?? '',
      });
      const coordinates = getValidCoordinates(profile.defaultLatitude, profile.defaultLongitude);
      setAddressCoordinates(coordinates);
      setAddressLocationConfirmed(Boolean(coordinates && profile.defaultAddress));
    }
  }, [profile, editing, form, form.formState.isDirty]);

  const startEditing = () => {
    if (profile) {
      form.reset({
        firstName: profile.firstName ?? '',
        lastName: profile.lastName ?? '',
        phone: formatPhone(profile.phone).replace(/^\+/, ''),
        defaultAddress: profile.defaultAddress ?? '',
      });
      const coordinates = getValidCoordinates(profile.defaultLatitude, profile.defaultLongitude);
      setAddressCoordinates(coordinates);
      setAddressLocationConfirmed(Boolean(coordinates && profile.defaultAddress));
    }
    setEditing(true);
  };

  const cancelEditing = () => {
    form.reset();
    const coordinates = getValidCoordinates(profile?.defaultLatitude, profile?.defaultLongitude);
    setAddressCoordinates(coordinates);
    setAddressLocationConfirmed(Boolean(coordinates && profile?.defaultAddress));
    setEditing(false);
  };

  const onSubmit = (values: ProfileFormValues) => {
    const savedAddress = profile?.defaultAddress?.trim() ?? '';
    const addressChanged = values.defaultAddress.trim() !== savedAddress;
    const savedCoordinates = getValidCoordinates(profile?.defaultLatitude, profile?.defaultLongitude);
    const coordinatesChanged =
      addressCoordinates?.lat !== savedCoordinates?.lat ||
      addressCoordinates?.lng !== savedCoordinates?.lng;

    if (
      (addressChanged || coordinatesChanged) &&
      (!addressLocationConfirmed || !addressCoordinates)
    ) {
      toast.error('Select or confirm the updated delivery location on the map before saving.');
      return;
    }

    updateProfileMutation.mutate(
      {
        data: {
          ...values,
          defaultAddress: values.defaultAddress.trim(),
          defaultLatitude: addressCoordinates?.lat ?? null,
          defaultLongitude: addressCoordinates?.lng ?? null,
        },
      },
      {
        onSuccess: (result) => {
          setAuth(result.token, result.user);
          queryClient.setQueryData(getGetMeQueryKey(), result.user);
          setEditing(false);
          toast.success('Profile updated successfully');
        },
        onError: (error: any) => {
          toast.error(error?.data?.error || 'Unable to update your profile');
        },
      },
    );
  };

  const isLoading = profileQuery.isLoading && !profile;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />

      <main className="container mx-auto w-full max-w-5xl flex-1 px-4 py-8 md:py-12">
        <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <PageImageBanner src={t('accountImage')} label="Your account" />
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-primary">Your account</p>
            <h1 data-testid="heading-my-account" className="font-serif text-3xl font-bold md:text-4xl">
              {t('accountTitle')}
            </h1>
            <p className="mt-2 text-muted-foreground">
              {t('accountSubtitle')}
            </p>
          </div>
          {!editing && (
            <Button data-testid="button-edit-profile" variant="outline" onClick={startEditing} disabled={isLoading}>
              <Edit3 className="h-4 w-4" />
              Edit profile
            </Button>
          )}
        </div>

        {isLoading ? (
          <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
            <Card className="border-border/50 bg-card">
              <CardContent className="space-y-5 p-6">
                <Skeleton className="h-7 w-48" />
                <Skeleton className="h-11 w-full" />
                <Skeleton className="h-11 w-full" />
                <Skeleton className="h-11 w-full" />
              </CardContent>
            </Card>
            <Card className="border-border/50 bg-card">
              <CardContent className="space-y-5 p-6">
                <Skeleton className="h-7 w-52" />
                <Skeleton className="h-28 w-full" />
              </CardContent>
            </Card>
          </div>
        ) : profile ? (
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
              <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
                <Card className="border-border/50 bg-card">
                  <CardHeader className="border-b border-border/50">
                    <CardTitle className="flex items-center gap-2 font-serif text-xl">
                      <UserRound className="h-5 w-5 text-primary" />
                      Personal information
                    </CardTitle>
                    <CardDescription>Your verified identity and delivery contact details.</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-5 p-6">
                    {editing ? (
                      <div className="grid gap-5 sm:grid-cols-2">
                        <FormField
                          control={form.control}
                          name="firstName"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>First name</FormLabel>
                              <FormControl><Input data-testid="input-profile-first-name" {...field} /></FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name="lastName"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Last name</FormLabel>
                              <FormControl><Input data-testid="input-profile-last-name" {...field} /></FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name="phone"
                          render={({ field }) => (
                            <FormItem className="sm:col-span-2">
                              <FormLabel>Mobile number for delivery</FormLabel>
                              <FormControl>
                                <Input data-testid="input-profile-phone" type="tel" inputMode="tel" placeholder="+919999999999" {...field} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                    ) : (
                      <div className="grid gap-5 sm:grid-cols-2">
                        <div className="space-y-1">
                          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Full name</p>
                          <DetailValue testId="text-profile-name">{profile.name || `${profile.firstName ?? ''} ${profile.lastName ?? ''}`.trim() || 'Not added yet'}</DetailValue>
                        </div>
                        <div className="space-y-1">
                          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Mobile number</p>
                          <DetailValue testId="text-profile-phone" muted={!profile.phone}>{formatPhone(profile.phone)}</DetailValue>
                        </div>
                      </div>
                    )}

                    <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
                      <div className="flex items-start gap-3">
                        <Mail className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                        <div className="min-w-0">
                          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Email address</p>
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            <DetailValue testId="text-profile-email">{profile.email || 'Not available'}</DetailValue>
                            <Badge data-testid="status-email-verified" className="gap-1 bg-green-500/15 text-green-600 hover:bg-green-500/15 dark:text-green-400">
                              <Check className="h-3 w-3" />
                              Verified
                            </Badge>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">Your email is used to sign in and cannot be edited here.</p>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card className="border-border/50 bg-card">
                  <CardHeader className="border-b border-border/50">
                    <CardTitle className="flex items-center gap-2 font-serif text-xl">
                      <MapPin className="h-5 w-5 text-primary" />
                      Delivery address
                    </CardTitle>
                    <CardDescription>Used automatically when you place an order.</CardDescription>
                  </CardHeader>
                  <CardContent className="p-6">
                    {editing ? (
                      <FormField
                        control={form.control}
                        name="defaultAddress"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Default delivery address</FormLabel>
                            <FormControl>
                              <Textarea
                                data-testid="input-profile-address"
                                rows={7}
                                className="resize-none"
                                placeholder="House number, street, area, city, and PIN code"
                                {...field}
                                onChange={(event) => {
                                  field.onChange(event);
                                  const savedAddress = profile?.defaultAddress?.trim() ?? '';
                                  if (event.target.value.trim() === savedAddress) {
                                    const coordinates = getValidCoordinates(
                                      profile?.defaultLatitude,
                                      profile?.defaultLongitude,
                                    );
                                    setAddressCoordinates(coordinates);
                                    setAddressLocationConfirmed(Boolean(coordinates));
                                  } else {
                                    setAddressCoordinates(null);
                                    setAddressLocationConfirmed(false);
                                  }
                                }}
                              />
                            </FormControl>
                            <FormMessage />
                          <p className="text-xs text-muted-foreground">
                            If you change this text, confirm the matching pin below before saving.
                          </p>
                          <div className="space-y-3 pt-2">
                            <p className={`text-sm ${addressLocationConfirmed ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground'}`}>
                              {addressLocationConfirmed
                                ? 'Delivery address and map pin are confirmed together.'
                                : mapsUnavailable
                                  ? 'Google Maps is unavailable. Your saved address will remain unchanged until it can be confirmed.'
                                  : 'Search for the address or move the pin to confirm its location.'}
                            </p>
                            <MapPicker
                              lat={addressCoordinates?.lat ?? HUB_LAT}
                              lng={addressCoordinates?.lng ?? HUB_LNG}
                              onChange={(latitude, longitude, formattedAddress) => {
                                const coordinates = getValidCoordinates(latitude, longitude);
                                if (!coordinates) {
                                  setAddressCoordinates(null);
                                  setAddressLocationConfirmed(false);
                                  return;
                                }
                                setAddressCoordinates(coordinates);
                                if (!formattedAddress?.trim()) {
                                  setAddressLocationConfirmed(false);
                                  return;
                                }
                                form.setValue('defaultAddress', formattedAddress.trim(), {
                                  shouldValidate: true,
                                  shouldDirty: true,
                                });
                                setAddressLocationConfirmed(true);
                              }}
                              onSelectionPending={() => setAddressLocationConfirmed(false)}
                              onAvailabilityChange={setMapsUnavailable}
                            />
                          </div>
                          </FormItem>
                        )}
                      />
                    ) : (
                      <div className="rounded-xl bg-secondary/20 p-4">
                        <div className="flex items-start gap-3">
                          <Home className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                          <DetailValue testId="text-profile-address" muted={!profile.defaultAddress}>
                            {profile.defaultAddress || 'No delivery address added yet'}
                          </DetailValue>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              {editing && (
                <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                  <Button data-testid="button-cancel-profile" type="button" variant="outline" onClick={cancelEditing}>
                    Cancel
                  </Button>
                  <Button
                    data-testid="button-save-profile"
                    type="submit"
                    disabled={
                      updateProfileMutation.isPending ||
                      ((form.watch('defaultAddress').trim() !== (profile?.defaultAddress?.trim() ?? '') ||
                        addressCoordinates?.lat !== getValidCoordinates(profile?.defaultLatitude, profile?.defaultLongitude)?.lat ||
                        addressCoordinates?.lng !== getValidCoordinates(profile?.defaultLatitude, profile?.defaultLongitude)?.lng) &&
                        (!addressLocationConfirmed || !addressCoordinates))
                    }
                  >
                    {updateProfileMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                    Save changes
                  </Button>
                </div>
              )}
            </form>
          </Form>
        ) : (
          <Card className="border-border/50 bg-card">
            <CardContent className="flex flex-col items-center gap-4 p-10 text-center">
              <LockKeyhole className="h-10 w-10 text-muted-foreground" />
              <div>
                <h2 className="font-serif text-xl font-bold">Your profile is unavailable</h2>
                <p className="mt-1 text-sm text-muted-foreground">Please sign in again to view your account details.</p>
              </div>
              <Link href="/login">
                <Button data-testid="link-profile-login">Sign in</Button>
              </Link>
            </CardContent>
          </Card>
        )}

        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          <Link href="/orders" data-testid="link-account-orders" className="group">
            <Card className="h-full border-border/50 bg-card transition-colors group-hover:border-primary/40">
              <CardContent className="flex items-center justify-between p-5">
                <div className="flex items-center gap-3">
                  <div className="rounded-lg bg-primary/10 p-2 text-primary"><Phone className="h-4 w-4" /></div>
                  <div>
                    <p className="font-medium">My orders</p>
                    <p className="text-xs text-muted-foreground">Track your seafood deliveries</p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-1" />
              </CardContent>
            </Card>
          </Link>
          <div className="rounded-xl border border-border/50 bg-card p-5">
            <div className="flex items-center gap-3">
              <div className="rounded-lg bg-primary/10 p-2 text-primary"><LockKeyhole className="h-4 w-4" /></div>
              <div>
                <p className="font-medium">Secure sign-in</p>
                <p className="text-xs text-muted-foreground">You sign in securely with an email OTP.</p>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}