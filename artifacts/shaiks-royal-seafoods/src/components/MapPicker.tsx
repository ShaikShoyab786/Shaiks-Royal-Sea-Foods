import { useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, Search } from 'lucide-react';
import { Input } from './ui/input';

type GoogleMaps = any;

interface PlaceSuggestionItem {
  id: string;
  mainText: string;
  secondaryText: string;
  prediction: any;
}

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
  const placesLibRef = useRef<any>(null);
  const sessionTokenRef = useRef<any>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onChange);
  const onSelectionPendingRef = useRef(onSelectionPending);
  const reverseGeocodeSequenceRef = useRef(0);
  const searchSequenceRef = useRef(0);
  const skipNextSearchRef = useRef(false);

  const [searching, setSearching] = useState(true);
  const [mapError, setMapError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestionItem[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [selectingSuggestion, setSelectingSuggestion] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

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
      .then(async (maps) => {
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

        if (typeof maps.importLibrary === 'function') {
          try {
            const placesLib = await maps.importLibrary('places');
            if (!cancelled) {
              placesLibRef.current = placesLib;
              if (placesLib?.AutocompleteSessionToken) {
                sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
              }
            }
          } catch {
            // Places library load failure will surface when user searches.
          }
        }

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
      placesLibRef.current = null;
      sessionTokenRef.current = null;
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

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return;
    }
    const trimmed = searchQuery.trim();
    if (mapError || trimmed.length < 2) {
      setSuggestions([]);
      setSuggestionsOpen(false);
      setLoadingSuggestions(false);
      setSearchError(null);
      return;
    }

    const requestSequence = ++searchSequenceRef.current;
    setLoadingSuggestions(true);
    setSearchError(null);

    const timer = window.setTimeout(async () => {
      try {
        let placesLib = placesLibRef.current;
        if (!placesLib) {
          const maps = await loadGoogleMaps();
          if (typeof maps.importLibrary === 'function') {
            placesLib = await maps.importLibrary('places');
            placesLibRef.current = placesLib;
          }
        }

        const AutocompleteSuggestion = placesLib?.AutocompleteSuggestion;
        if (!AutocompleteSuggestion?.fetchAutocompleteSuggestions) {
          throw new Error('Places search is unavailable.');
        }

        if (!sessionTokenRef.current && placesLib?.AutocompleteSessionToken) {
          sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
        }

        const { suggestions: rawSuggestions } =
          await AutocompleteSuggestion.fetchAutocompleteSuggestions({
            input: trimmed,
            sessionToken: sessionTokenRef.current ?? undefined,
            includedRegionCodes: ['in'],
            locationBias: VIJAYAWADA_SEARCH_BOUNDS,
          });

        if (requestSequence !== searchSequenceRef.current) return;

        const mapped: PlaceSuggestionItem[] = (rawSuggestions ?? [])
          .filter((item: any) => item?.placePrediction)
          .map((item: any, idx: number) => {
            const pred = item.placePrediction;
            return {
              id: pred.placeId || `${trimmed}-${idx}`,
              mainText: pred.mainText?.text || pred.text?.text || trimmed,
              secondaryText: pred.secondaryText?.text || '',
              prediction: pred,
            };
          });

        setSuggestions(mapped);
        setSuggestionsOpen(true);
      } catch {
        if (requestSequence !== searchSequenceRef.current) return;
        setSuggestions([]);
        setSuggestionsOpen(false);
        setSearchError(
          'Address search is unavailable right now. Ensure "Places API (New)" is enabled on your Google Maps key, or use current location / drag the pin.',
        );
      } finally {
        if (requestSequence === searchSequenceRef.current) {
          setLoadingSuggestions(false);
        }
      }
    }, 250);

    return () => window.clearTimeout(timer);
  }, [searchQuery, mapError]);

  const handleSelectSuggestion = async (item: PlaceSuggestionItem) => {
    setSelectingSuggestion(true);
    setSuggestionsOpen(false);
    setSearchError(null);
    const label = item.secondaryText
      ? `${item.mainText}, ${item.secondaryText}`
      : item.mainText;
    skipNextSearchRef.current = true;
    setSearchQuery(label);

    try {
      const place = item.prediction.toPlace();
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location'],
      });
      const location = place.location;
      if (!location) {
        throw new Error('Selected place has no coordinates.');
      }
      reverseGeocodeSequenceRef.current += 1;
      const nextLat = typeof location.lat === 'function' ? location.lat() : location.lat;
      const nextLng = typeof location.lng === 'function' ? location.lng() : location.lng;
      const formattedAddress = place.formattedAddress || place.displayName || label;

      if (mapRef.current) {
        mapRef.current.panTo({ lat: nextLat, lng: nextLng });
        mapRef.current.setZoom(17);
      }
      if (markerRef.current) {
        markerRef.current.setPosition({ lat: nextLat, lng: nextLng });
      }
      skipNextSearchRef.current = true;
      setSearchQuery(formattedAddress);
      setSuggestions([]);
      onChangeRef.current(nextLat, nextLng, formattedAddress);

      if (placesLibRef.current?.AutocompleteSessionToken) {
        sessionTokenRef.current = new placesLibRef.current.AutocompleteSessionToken();
      }
    } catch {
      setSearchError('Could not load details for that place. Try another result or drag the pin.');
    } finally {
      setSelectingSuggestion(false);
    }
  };

  return (
    <div className="space-y-3">
      <div ref={searchContainerRef} className="relative">
        <Search className="absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        {(loadingSuggestions || selectingSuggestion) && (
          <Loader2 className="absolute right-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
        <Input
          value={searchQuery}
          placeholder="Search your address, area or landmark"
          className="h-12 bg-background pl-9 pr-9"
          disabled={Boolean(mapError)}
          onFocus={() => {
            if (suggestions.length > 0) setSuggestionsOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setSuggestionsOpen(false);
          }}
          onChange={(event) => {
            reverseGeocodeSequenceRef.current += 1;
            setSearchQuery(event.target.value);
            onSelectionPendingRef.current?.();
          }}
        />
        {suggestionsOpen && suggestions.length > 0 && (
          <ul
            role="listbox"
            className="absolute left-0 right-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-border bg-background shadow-lg"
          >
            {suggestions.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void handleSelectSuggestion(item)}
                  className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left text-sm transition-colors hover:bg-secondary/60"
                >
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-foreground">
                      {item.mainText}
                    </span>
                    {item.secondaryText && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.secondaryText}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {searchError && (
        <p className="text-xs text-amber-700">{searchError}</p>
      )}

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
