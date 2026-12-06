import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getListSavedAddressesQueryKey,
  useCreateSavedAddress,
  useDeleteSavedAddress,
  useListSavedAddresses,
  useSetPrimarySavedAddress,
  useUpdateSavedAddress,
  useGetContent,
  type SavedAddress,
  type SavedAddressInput,
  type SavedAddressInputLabel,
} from '@workspace/api-client-react';
import { toast } from 'sonner';
import { Check, Home, Loader2, MapPin, Navigation, Pencil, Plus, Star, Trash2, BriefcaseBusiness, MapPinned } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { MapPicker, reverseGeocodeCoordinates } from '@/components/MapPicker';
import { useAuthStore } from '@/store/useAuthStore';
import { HUB_LAT, HUB_LNG, normalizeDeliverySettings } from '@workspace/delivery';

type Props = {
  mode: 'manage' | 'select';
  selectedAddressId?: number | null;
  onSelect?: (address: SavedAddress) => void;
  onSaved?: (address: SavedAddress) => void;
};

type Coordinates = { lat: number; lng: number };

const labels: SavedAddressInputLabel[] = ['Home', 'Office', 'Other'];

function coordinatesFor(address?: SavedAddress | null): Coordinates | null {
  if (
    !address ||
    typeof address.latitude !== 'number' ||
    !Number.isFinite(address.latitude) ||
    address.latitude < -90 ||
    address.latitude > 90 ||
    typeof address.longitude !== 'number' ||
    !Number.isFinite(address.longitude) ||
    address.longitude < -180 ||
    address.longitude > 180
  ) return null;
  return { lat: address.latitude, lng: address.longitude };
}

function errorMessage(error: unknown, fallback: string) {
  const apiError = error as { data?: { error?: string }; message?: string };
  return apiError?.data?.error || apiError?.message || fallback;
}

function LabelIcon({ label }: { label: SavedAddressInputLabel }) {
  if (label === 'Office') return <BriefcaseBusiness className="h-4 w-4" />;
  if (label === 'Other') return <MapPinned className="h-4 w-4" />;
  return <Home className="h-4 w-4" />;
}

export function SavedAddressBook({ mode, selectedAddressId, onSelect, onSaved }: Props) {
  const token = useAuthStore((state) => state.token);
  const queryClient = useQueryClient();
  const addressesQuery = useListSavedAddresses({
    query: { enabled: Boolean(token), queryKey: getListSavedAddressesQueryKey() },
  });
  const createMutation = useCreateSavedAddress();
  const updateMutation = useUpdateSavedAddress();
  const deleteMutation = useDeleteSavedAddress();
  const primaryMutation = useSetPrimarySavedAddress();

  const addresses = addressesQuery.data ?? [];
  const { data: deliverySettingsData } = useGetContent<unknown>('delivery_settings');
  const deliverySettings = useMemo(
    () => (deliverySettingsData ? normalizeDeliverySettings(deliverySettingsData) : null),
    [deliverySettingsData],
  );
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingAddress, setEditingAddress] = useState<SavedAddress | null>(null);
  const [label, setLabel] = useState<SavedAddressInputLabel>('Home');
  const [address, setAddress] = useState('');
  const [coordinates, setCoordinates] = useState<Coordinates | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [makePrimary, setMakePrimary] = useState(false);
  const [mapsUnavailable, setMapsUnavailable] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const saving = createMutation.isPending || updateMutation.isPending;

  const defaultCenter = useMemo(
    () =>
      coordinates ?? {
        lat: deliverySettings?.hubLatitude ?? HUB_LAT,
        lng: deliverySettings?.hubLongitude ?? HUB_LNG,
      },
    [coordinates, deliverySettings],
  );

  useEffect(() => {
    if (!dialogOpen) return;
    const savedCoordinates = coordinatesFor(editingAddress);
    setLabel(editingAddress?.label ?? 'Home');
    setAddress(editingAddress?.address ?? '');
    setCoordinates(savedCoordinates);
    setConfirmed(Boolean(savedCoordinates));
    setMakePrimary(editingAddress?.isPrimary ?? addresses.length === 0);
    setMapsUnavailable(false);
  }, [dialogOpen, editingAddress, addresses.length]);

  const openNewAddress = () => {
    setEditingAddress(null);
    setDialogOpen(true);
  };

  const openEditAddress = (savedAddress: SavedAddress) => {
    setEditingAddress(savedAddress);
    setDialogOpen(true);
  };

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: getListSavedAddressesQueryKey() });
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      toast.error('Location access is not available in this browser.');
      return;
    }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(async ({ coords: position }) => {
      try {
        const formattedAddress = await reverseGeocodeCoordinates(position.latitude, position.longitude);
        if (!formattedAddress?.trim()) {
          throw new Error('Google Maps could not find an address for this location.');
        }
        setAddress(formattedAddress);
        setCoordinates({ lat: position.latitude, lng: position.longitude });
        setConfirmed(true);
        toast.success('Current location found. Check the pin and address before saving.');
      } catch (error) {
        setCoordinates(null);
        setConfirmed(false);
        toast.error(errorMessage(error, 'Could not confirm this location. Search for the address on the map.'));
      } finally {
        setIsLocating(false);
      }
    }, () => {
      setIsLocating(false);
      toast.error('Location permission was unavailable. Search for the address on the map.');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  };

  const saveAddress = () => {
    if (!confirmed || !coordinates || address.trim().length < 10) {
      toast.error('Select the address on Google Maps and confirm its matching pin before saving.');
      return;
    }
    const data: SavedAddressInput = {
      label,
      address: address.trim(),
      latitude: coordinates.lat,
      longitude: coordinates.lng,
      isPrimary: makePrimary,
    };
    const onSuccess = async (saved: SavedAddress) => {
      await invalidate();
      setDialogOpen(false);
      onSaved?.(saved);
      if (mode === 'manage') toast.success('Address saved');
    };
    const onError = (error: unknown) => toast.error(errorMessage(error, 'Could not save this address.'));

    if (editingAddress) {
      updateMutation.mutate({ id: editingAddress.id, data }, { onSuccess, onError });
    } else {
      createMutation.mutate({ data }, { onSuccess, onError });
    }
  };

  const setPrimary = (savedAddress: SavedAddress) => {
    primaryMutation.mutate({ id: savedAddress.id }, {
      onSuccess: async () => {
        await invalidate();
        toast.success(`${savedAddress.label} address is now primary`);
      },
      onError: (error) => toast.error(errorMessage(error, 'Could not change the primary address.')),
    });
  };

  const deleteAddress = (savedAddress: SavedAddress) => {
    if (!window.confirm(`Delete this ${savedAddress.label.toLowerCase()} address?`)) return;
    deleteMutation.mutate({ id: savedAddress.id }, {
      onSuccess: async () => {
        await invalidate();
        toast.success('Address deleted');
      },
      onError: (error) => toast.error(errorMessage(error, 'Could not delete this address.')),
    });
  };

  return (
    <>
      <Card className="border-border/50 bg-card">
        <CardHeader className="flex flex-row items-start justify-between gap-4 border-b border-border/50">
          <div>
            <CardTitle className="flex items-center gap-2 font-serif text-xl">
              <MapPin className="h-5 w-5 text-primary" />
              {mode === 'manage' ? 'Saved delivery addresses' : 'Choose a delivery address'}
            </CardTitle>
            <CardDescription className="mt-1">
              {mode === 'manage'
                ? 'Save Home, Office, or Other locations. Your primary address is preselected at checkout.'
                : 'Your primary address is selected by default. Choosing another address will not change it.'}
            </CardDescription>
          </div>
          <Button type="button" onClick={openNewAddress} className="shrink-0 gap-2">
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">Add address</span>
            <span className="sm:hidden">Add</span>
          </Button>
        </CardHeader>
        <CardContent className="space-y-3 p-4 sm:p-6">
          {addressesQuery.isLoading ? (
            <div className="flex items-center gap-2 py-5 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading saved addresses…
            </div>
          ) : addressesQuery.isError ? (
            <p className="py-3 text-sm text-destructive">Unable to load saved addresses. Refresh and try again.</p>
          ) : addresses.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center">
              <MapPin className="mx-auto h-7 w-7 text-primary" />
              <p className="mt-2 font-medium">No saved addresses yet</p>
              <p className="mt-1 text-sm text-muted-foreground">Add one and confirm its exact map pin.</p>
            </div>
          ) : (
            addresses.map((savedAddress) => {
              const isSelected = selectedAddressId === savedAddress.id;
              const locationReady = Boolean(coordinatesFor(savedAddress));
              return (
                <div
                  key={savedAddress.id}
                  className={`rounded-xl border p-4 transition-colors ${
                    isSelected ? 'border-primary bg-primary/5' : 'border-border/70 bg-background/40'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {mode === 'select' ? (
                      <button
                        type="button"
                        aria-label={`Select ${savedAddress.label} address`}
                        aria-pressed={isSelected}
                        onClick={() => onSelect?.(savedAddress)}
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                          isSelected ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/50'
                        }`}
                      >
                        {isSelected && <Check className="h-3 w-3" />}
                      </button>
                    ) : (
                      <div className="mt-0.5 rounded-lg bg-primary/10 p-2 text-primary">
                        <LabelIcon label={savedAddress.label} />
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelect?.(savedAddress)}
                      disabled={mode !== 'select'}
                      className="min-w-0 flex-1 text-left disabled:cursor-default"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{savedAddress.label}</span>
                        {savedAddress.isPrimary && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                            <Star className="h-3 w-3 fill-current" /> Primary
                          </span>
                        )}
                        {!locationReady && (
                          <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                            Confirm map pin
                          </span>
                        )}
                      </div>
                      <p className="mt-1 break-words text-sm leading-relaxed text-muted-foreground">{savedAddress.address}</p>
                      {locationReady && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          Map pin confirmed · {savedAddress.latitude!.toFixed(5)}, {savedAddress.longitude!.toFixed(5)}
                        </p>
                      )}
                    </button>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 pl-8">
                    <Button type="button" size="sm" variant="outline" onClick={() => openEditAddress(savedAddress)}>
                      <Pencil className="mr-1.5 h-3.5 w-3.5" />
                      {locationReady ? 'Edit' : 'Confirm pin'}
                    </Button>
                    {mode === 'manage' && !savedAddress.isPrimary && (
                      <Button type="button" size="sm" variant="outline" onClick={() => setPrimary(savedAddress)} disabled={primaryMutation.isPending}>
                        <Star className="mr-1.5 h-3.5 w-3.5" /> Make primary
                      </Button>
                    )}
                    {mode === 'manage' && (
                      <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => deleteAddress(savedAddress)} disabled={deleteMutation.isPending}>
                        <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete
                      </Button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent
          className="max-w-2xl"
          onInteractOutside={(event) => {
            const target = event.target;
            if (target instanceof Element && target.closest('.pac-container')) {
              event.preventDefault();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{editingAddress ? 'Edit saved address' : 'Add a delivery address'}</DialogTitle>
            <DialogDescription>
              Search for the place, use your current location, or move the pin. Save only after the address and pin are confirmed together.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
              <label className="space-y-1.5 text-sm font-medium">
                Address label
                <select
                  value={label}
                  onChange={(event) => setLabel(event.target.value as SavedAddressInputLabel)}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  {labels.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <div className="space-y-1.5 text-sm font-medium">
                Confirmed address
                <Input
                  value={address}
                  onChange={(event) => {
                    setAddress(event.target.value);
                    setCoordinates(null);
                    setConfirmed(false);
                  }}
                  placeholder="Search and select your place on the map"
                  aria-label="Confirmed delivery address"
                />
              </div>
            </div>
            <Button type="button" variant="outline" onClick={useCurrentLocation} disabled={isLocating} className="gap-2">
              {isLocating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Navigation className="h-4 w-4" />}
              {isLocating ? 'Finding location…' : 'Use current location'}
            </Button>
            <MapPicker
              lat={defaultCenter.lat}
              lng={defaultCenter.lng}
              onChange={(latitude, longitude, formattedAddress) => {
                if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
                setCoordinates({ lat: latitude, lng: longitude });
                if (!formattedAddress?.trim()) {
                  setConfirmed(false);
                  return;
                }
                setAddress(formattedAddress.trim());
                setConfirmed(true);
              }}
              onSelectionPending={() => {
                setCoordinates(null);
                setConfirmed(false);
              }}
              onAvailabilityChange={setMapsUnavailable}
            />
            <div className={`rounded-lg border p-3 text-sm ${
              confirmed && coordinates
                ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/5 text-amber-800 dark:text-amber-200'
            }`}>
              {confirmed && coordinates
                ? `Confirmed location: ${coordinates.lat.toFixed(5)}, ${coordinates.lng.toFixed(5)}`
                : mapsUnavailable
                  ? 'Google Maps is unavailable. This address cannot be saved until a map-confirmed location is available.'
                  : 'The pin is not confirmed yet. Select a Maps result, move the pin, or use current location.'}
            </div>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border/60 p-3 text-sm">
              <Checkbox checked={makePrimary} onCheckedChange={(checked) => setMakePrimary(checked === true)} className="mt-0.5" />
              <span>
                <span className="font-medium">Make this my primary address</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">It will be selected automatically at future checkouts.</span>
              </span>
            </label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
            <Button type="button" onClick={saveAddress} disabled={saving || !confirmed || !coordinates || address.trim().length < 10}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {editingAddress ? 'Save address' : 'Add address'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
