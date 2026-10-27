import { useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, Search } from 'lucide-react';
import { Input } from './ui/input';

type GoogleMaps = any;

const GOOGLE_MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
const VIJAYAWADA_SEARCH_BOUNDS = {
  north: 16.68,
  south: 16.34,
  east: 80.85,
  west: 80.43,
};
let googleMapsPromise: Promise<GoogleMaps> | null = null;
let authFailureHookInstalled = false;
let googleMapsAuthorizationFailed = false;
const authFailureListeners = new Set<() => void>();

function subscribeToGoogleMapsAuthFailure(listener: () => void) {
  authFailureListeners.add(listener);
  if (!authFailureHookInstalled && typeof window !== 'undefined') {
    const mapsWindow = window as Window & { gm_authFailure?: () => void };
    const existingHandler = mapsWindow.gm_authFailure;
    mapsWindow.gm_authFailure = () => {
      googleMapsAuthorizationFailed = true;
      for (const authFailureListener of [...authFailureListeners]) {
        authFailureListener();
      }
      existingHandler?.();
    };
    authFailureHookInstalled = true;
  }

  return () => authFailureListeners.delete(listener);
}

function loadGoogleMaps(): Promise<GoogleMaps> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Maps is only available in a browser'));
  }

  if (googleMapsAuthorizationFailed) {
    return Promise.reject(new Error('Google Maps authorization failed'));
  }

  const existingGoogle = (window as any).google;
  if (existingGoogle?.maps) return Promise.resolve(existingGoogle.maps);

  if (!GOOGLE_MAPS_API_KEY) {
    return Promise.reject(new Error('Google Maps API key is not configured'));
  }

  if (!googleMapsPromise) {
    googleMapsPromise = new Promise((resolve, reject) => {
      const existingScript = document.getElementById('google-maps-script') as HTMLScriptElement | null;
      if (existingScript) {
        existingScript.addEventListener('load', () => resolve((window as any).google.maps), { once: true });
        existingScript.addEventListener('error', () => reject(new Error('Google Maps could not be loaded')), { once: true });
        return;
      }

      const script = document.createElement('script');
      script.id = 'google-maps-script';
      script.async = true;
      script.defer = true;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GOOGLE_MAPS_API_KEY)}&libraries=places&v=weekly`;
      script.onload = () => resolve((window as any).google.maps);
      script.onerror = () => reject(new Error('Google Maps could not be loaded'));
      document.head.appendChild(script);
    });
  }

  return googleMapsPromise;
}

export async function geocodeAddress(
  address: string,
): Promise<{ lat: number; lng: number; formattedAddress: string } | null> {
  if (!address.trim()) return null;
  const maps = await loadGoogleMaps();
  const geocoder = new maps.Geocoder();
  const results = await new Promise<any[]>((resolve, reject) => {
    geocoder.geocode(
      { address: `${address}, Vijayawada, India` },
      (matches: any[], status: string) => {
        if (status === 'OK') resolve(matches);
        else reject(new Error(`Address lookup failed: ${status}`));
      },
    );
  });
  const location = results[0]?.geometry?.location;
  if (!location) return null;
  return {
    lat: location.lat(),
    lng: location.lng(),
    formattedAddress: results[0]?.formatted_address || address.trim(),
  };
}

export async function reverseGeocodeCoordinates(lat: number, lng: number): Promise<string | null> {
  const maps = await loadGoogleMaps();
  const geocoder = new maps.Geocoder();
  const results = await new Promise<any[]>((resolve, reject) => {
    geocoder.geocode(
      { location: { lat, lng } },
      (matches: any[], status: string) => {
        if (status === 'OK') resolve(matches);
        else reject(new Error(`Location lookup failed: ${status}`));
      },
    );
  });
  return results[0]?.formatted_address ?? null;
}

interface Props {
  lat: number;
  lng: number;
  onChange: (lat: number, lng: number, address?: string) => void;
  onSelectionPending?: () => void;
  onAvailabilityChange?: (unavailable: boolean) => void;
}

const markerIcon = (maps: GoogleMaps) => ({
  path: maps.SymbolPath.CIRCLE,
  fillColor: '#D4AF37',
  fillOpacity: 1,
  strokeColor: '#ffffff',
  strokeWeight: 3,
  scale: 9,
});

export function MapPicker({ lat, lng, onChange, onSelectionPending, onAvailabilityChange }: Props) {
  const mapElementRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<GoogleMaps>(null);
  const markerRef = useRef<GoogleMaps>(null);
  const autocompleteRef = useRef<GoogleMaps>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const onChangeRef = useRef(onChange);
  const onSelectionPendingRef = useRef(onSelectionPending);
  const reverseGeocodeSequenceRef = useRef(0);
  const [searching, setSearching] = useState(true);
  const [mapError, setMapError] = useState<string | null>(null);
  onChangeRef.current = onChange;
  onSelectionPendingRef.current = onSelectionPending;

  useEffect(() => {
    let cancelled = false;
    const handleAuthFailure = () => {
      if (cancelled) return;
      setSearching(false);
      setMapError('Google Maps authorization failed');
      onAvailabilityChange?.(true);
    };
    const unsubscribeFromAuthFailure =
      subscribeToGoogleMapsAuthFailure(handleAuthFailure);

    loadGoogleMaps()
      .then((maps) => {
        if (cancelled || !mapElementRef.current) return;
        if (googleMapsAuthorizationFailed) {
          handleAuthFailure();
          return;
        }

        const map = new maps.Map(mapElementRef.current, {
          center: { lat, lng },
          zoom: 15,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          clickableIcons: false,
          gestureHandling: 'greedy',
        });
        onAvailabilityChange?.(false);
        mapRef.current = map;

        const marker = new maps.Marker({
          map,
          position: { lat, lng },
          draggable: true,
          title: 'Delivery location',
          icon: markerIcon(maps),
        });
        markerRef.current = marker;

        const resolveMovedPin = async (nextLat: number, nextLng: number) => {
          const requestSequence = ++reverseGeocodeSequenceRef.current;
          onChangeRef.current(nextLat, nextLng);
          try {
            const address = await reverseGeocodeCoordinates(nextLat, nextLng);
            if (requestSequence !== reverseGeocodeSequenceRef.current) return;
            onChangeRef.current(nextLat, nextLng, address ?? undefined);
          } catch {
            // Keep the moved pin unconfirmed until its address can be resolved.
          }
        };

        map.addListener('click', async (event: any) => {
          const nextLat = event.latLng.lat();
          const nextLng = event.latLng.lng();
          marker.setPosition({ lat: nextLat, lng: nextLng });
          await resolveMovedPin(nextLat, nextLng);
        });

        marker.addListener('dragend', async () => {
          const position = marker.getPosition();
          if (!position) return;
          await resolveMovedPin(position.lat(), position.lng());
        });

        if (searchInputRef.current) {
          const autocomplete = new maps.places.Autocomplete(searchInputRef.current, {
            fields: ['formatted_address', 'geometry', 'name'],
            componentRestrictions: { country: 'in' },
            bounds: VIJAYAWADA_SEARCH_BOUNDS,
            strictBounds: false,
          });
          autocompleteRef.current = autocomplete;
          autocomplete.addListener('place_changed', () => {
            const place = autocomplete.getPlace();
            const location = place.geometry?.location;
            if (!location) return;
            reverseGeocodeSequenceRef.current += 1;
            const nextLat = location.lat();
            const nextLng = location.lng();
            map.panTo({ lat: nextLat, lng: nextLng });
            map.setZoom(17);
            marker.setPosition({ lat: nextLat, lng: nextLng });
            onChangeRef.current(nextLat, nextLng, place.formatted_address || place.name);
          });
        }

        setSearching(false);
      })
      .catch((error: Error) => {
        if (cancelled) return;
        setSearching(false);
        setMapError(error.message);
        onAvailabilityChange?.(true);
      });

    return () => {
      cancelled = true;
      unsubscribeFromAuthFailure();
      if (mapRef.current) mapsCleanup(mapRef.current);
      mapRef.current = null;
      markerRef.current = null;
      autocompleteRef.current = null;
    };
  }, [onAvailabilityChange]);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;
    const position = { lat, lng };
    marker.setPosition(position);
    map.panTo(position);
  }, [lat, lng]);

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={searchInputRef}
          placeholder="Search your address, area or landmark"
          className="h-12 bg-background pl-9"
          disabled={Boolean(mapError)}
          onChange={() => {
            reverseGeocodeSequenceRef.current += 1;
            onSelectionPendingRef.current?.();
          }}
        />
      </div>

      <div className="relative h-72 overflow-hidden rounded-xl border border-primary/25 bg-secondary/20 sm:h-80">
        <div
          ref={mapElementRef}
          className={mapError ? 'hidden' : 'h-full w-full'}
        />
        {searching && !mapError && (
          <div className="absolute inset-0 flex items-center justify-center bg-background/80 backdrop-blur-sm">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              Loading Google Maps…
            </div>
          </div>
        )}
        {mapError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/95 p-6 text-center">
            <MapPin className="h-8 w-8 text-primary" />
            <p className="font-medium">Map unavailable right now</p>
            <p className="max-w-sm text-xs text-muted-foreground">
              Checkout still needs confirmed delivery coordinates. Use your current location above or enter coordinates below.
            </p>
          </div>
        )}
      </div>

      <p className="text-center text-xs text-muted-foreground">
        Search for your address, then drag the gold pin to your building entrance.
      </p>
    </div>
  );
}

function mapsCleanup(map: GoogleMaps) {
  const maps = (window as any).google?.maps;
  maps?.event?.clearInstanceListeners(map);
}