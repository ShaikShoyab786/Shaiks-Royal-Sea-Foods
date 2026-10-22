import { expect, test, type Page, type Route } from '@playwright/test';
import {
  calcDeliveryCharge,
  haversineKm,
  HUB_LAT,
  HUB_LNG,
} from '../lib/delivery/src/index.ts';

const profile = {
  id: 42,
  email: 'checkout-regression@example.com',
  phone: '919876543210',
  name: 'Test Customer',
  firstName: 'Test',
  lastName: 'Customer',
  defaultAddress: 'Flat 4B, Royal Apartments, MG Road, Vijayawada',
  defaultLatitude: 16.52,
  defaultLongitude: 80.63,
  role: 'customer',
  createdAt: '2026-09-08T00:00:00.000Z',
};

type CheckoutProfile = Omit<typeof profile, 'defaultLatitude' | 'defaultLongitude'> & {
  defaultLatitude: number | null;
  defaultLongitude: number | null;
};

const cart = [{
  product: {
    id: 1,
    name: 'Frozen White Prawns',
    description: 'Fresh frozen prawns',
    imageUrl: null,
    pricePerKg: 450,
    weightKg: 1,
    inStock: true,
  },
  weightKg: 1,
}];

const timeslots = [
  { id: 1, label: 'Morning 7am – 11am', startHour: 7, endHour: 11, isActive: true, maxOrders: 50, currentOrders: 0 },
  { id: 2, label: 'Afternoon 3pm – 6pm', startHour: 15, endHour: 18, isActive: true, maxOrders: 50, currentOrders: 0 },
];

type OrderPayload = {
  mobileNumber: string;
  deliveryAddress: string;
  latitude: number;
  longitude: number;
  items: Array<{ productId: number; weightKg: number }>;
};

type MockState = {
  orders: OrderPayload[];
  profileUpdates: Array<Record<string, unknown>>;
};

async function fulfillJson(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

async function installApiMocks(page: Page, state: MockState, customerProfile: CheckoutProfile = profile) {
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (request.method() === 'GET' && url.pathname.endsWith('/api/auth/me')) {
      await fulfillJson(route, customerProfile);
      return;
    }

    if (request.method() === 'GET' && url.pathname.endsWith('/api/timeslots')) {
      await fulfillJson(route, timeslots);
      return;
    }

    if (request.method() === 'PATCH' && url.pathname.endsWith('/api/auth/me')) {
      const body = request.postDataJSON() as Record<string, unknown>;
      state.profileUpdates.push(body);
      await fulfillJson(route, {
        token: 'mock-token-after-profile-update',
        user: {
          ...customerProfile,
          phone: String(body.phone).replace(/\D/g, ''),
          defaultAddress: body.defaultAddress,
          defaultLatitude: body.defaultLatitude,
          defaultLongitude: body.defaultLongitude,
        },
        needsProfile: false,
      });
      return;
    }

    if (request.method() === 'POST' && url.pathname.endsWith('/api/orders')) {
      state.orders.push(request.postDataJSON() as OrderPayload);
      await fulfillJson(route, { id: 501 }, 201);
      return;
    }

    if (request.method() === 'GET' && url.pathname.endsWith('/api/orders/501')) {
      await fulfillJson(route, {
        id: 501,
        customerId: customerProfile.id,
        customerName: customerProfile.name,
        customerPhone: '919123456789',
        timeslotId: 1,
        timeslotLabel: timeslots[0].label,
        deliveryDate: '2026-09-08',
        deliveryAddress: '22 Lake View Road, Vijayawada',
        latitude: 16.525,
        longitude: 80.635,
        distanceKm: 1.5,
        deliveryCharge: 0,
        subtotal: 450,
        total: 450,
        paymentMethod: 'cod',
        paymentStatus: 'pending',
        status: 'pending',
        executiveId: null,
        executiveName: null,
        cashCollected: false,
        items: [{
          id: 1,
          productId: 1,
          productName: cart[0].product.name,
          weightKg: 1,
          pricePerKg: 450,
          total: 450,
        }],
        notes: null,
        createdAt: '2026-09-08T00:00:00.000Z',
      });
      return;
    }

    await route.continue();
  });
}

async function installMapsMock(
  page: Page,
  mode: 'working' | 'error' = 'working',
  customerProfile: CheckoutProfile = profile,
) {
  await page.addInitScript(({ initialProfile, initialCart, mapsMode }) => {
    localStorage.setItem('auth_token', 'mock-token');
    localStorage.setItem('auth_user', JSON.stringify(initialProfile));
    localStorage.setItem('cart_items', JSON.stringify(initialCart));

    if (mapsMode === 'error') return;

    const listeners = (target: Record<string, (...args: any[]) => void>) => ({
      addListener(event: string, callback: (...args: any[]) => void) {
        target[event] = callback;
        return { remove: () => delete target[event] };
      },
    });

    class MockMap {
      private events: Record<string, (...args: any[]) => void> = {};
      constructor(private readonly element: HTMLElement) {
        (element as HTMLElement).dataset.mapReady = 'true';
      }
      addListener(event: string, callback: (...args: any[]) => void) {
        return listeners(this.events).addListener(event, callback);
      }
      panTo() {}
      setZoom() {}
    }

    class MockMarker {
      private events: Record<string, (...args: any[]) => void> = {};
      private position: { lat: number; lng: number };
      constructor(options: { position: { lat: number; lng: number } }) {
        this.position = options.position;
      }
      addListener(event: string, callback: (...args: any[]) => void) {
        return listeners(this.events).addListener(event, callback);
      }
      setPosition(position: { lat: number; lng: number }) {
        this.position = position;
      }
      getPosition() {
        return {
          lat: () => this.position.lat,
          lng: () => this.position.lng,
        };
      }
    }

    class MockGeocoder {
      geocode(request: any, callback: (results: any[], status: string) => void) {
        if (request.location) {
          callback([{ formatted_address: '22 Lake View Road, Vijayawada' }], 'OK');
          return;
        }
        callback([{
          formatted_address: '22 Lake View Road, Vijayawada',
          geometry: { location: { lat: () => 16.525, lng: () => 80.635 } },
        }], 'OK');
      }
    }

    class MockAutocomplete {
      private readonly events: Record<string, (...args: any[]) => void> = {};
      private place: any = {};
      constructor() {
        (window as any).__checkoutAutocomplete = this;
      }
      addListener(event: string, callback: (...args: any[]) => void) {
        return listeners(this.events).addListener(event, callback);
      }
      getPlace() {
        return this.place;
      }
      emitPlaceChanged() {
        this.place = {
          name: '22 Lake View Road',
          formatted_address: '22 Lake View Road, Vijayawada',
          geometry: { location: { lat: () => 16.525, lng: () => 80.635 } },
        };
        this.events.place_changed?.();
      }
    }

    (window as any).google = {
      maps: {
        Map: MockMap,
        Marker: MockMarker,
        Geocoder: MockGeocoder,
        SymbolPath: { CIRCLE: 0 },
        event: { clearInstanceListeners: () => {} },
        places: { Autocomplete: MockAutocomplete },
      },
    };
  }, { initialProfile: customerProfile, initialCart: cart, mapsMode: mode });

  if (mode === 'error') {
    await page.route('**/maps.googleapis.com/**', (route) => route.abort());
  }
}

async function openCheckout(
  page: Page,
  mapsMode: 'working' | 'error' = 'working',
  customerProfile: CheckoutProfile = profile,
) {
  await installMapsMock(page, mapsMode, customerProfile);
  await page.goto('/checkout');
  await expect(page.getByRole('heading', { name: 'Secure Checkout' })).toBeVisible();
  await expect(page.locator('input[type="tel"]')).toHaveValue('9876543210');
  await expect(page.locator('textarea')).toHaveValue(customerProfile.defaultAddress);
  if (mapsMode === 'working') {
    await expect.poll(() => page.evaluate(() => Boolean((window as any).__checkoutAutocomplete))).toBe(true);
  }
}

async function selectTomorrowAndTimeslot(page: Page) {
  await page.getByRole('combobox').first().click();
  await page.getByRole('option', { name: /Tomorrow/ }).click();
  await page.getByText('Morning 7am – 11am').click();
}

async function expectDeliveryEstimate(page: Page, latitude: number, longitude: number) {
  const distanceKm = haversineKm(HUB_LAT, HUB_LNG, latitude, longitude);
  const deliveryCharge = calcDeliveryCharge(distanceKm);

  await expect(page.getByText(
    `Distance from hub: ${distanceKm.toFixed(1)} km • Delivery fee: ₹${deliveryCharge}`,
  )).toBeVisible();
  await expect(page.getByText('Delivery Charge').locator('..')).toContainText(`₹${deliveryCharge}`);
}

test.describe('checkout location and contact contract', () => {
  test('uses edited order details without changing saved profile defaults', async ({ page }) => {
    const state: MockState = { orders: [], profileUpdates: [] };
    await installApiMocks(page, state);
    await openCheckout(page);

    await page.locator('input[type="tel"]').fill('9123456789');
    await page.locator('textarea').fill('22 Lake View Road, Vijayawada');
    await page.getByPlaceholder('Search your address, area or landmark').fill('22 Lake View Road');
    await page.evaluate(() => (window as any).__checkoutAutocomplete.emitPlaceChanged());
    await expect(page.getByText('Delivery location ready')).toBeVisible();
    await expectDeliveryEstimate(page, 16.525, 80.635);

    await selectTomorrowAndTimeslot(page);
    await page.getByRole('button', { name: 'Place Royal Order' }).click();
    await expect(page).toHaveURL(/\/orders\/501$/);

    expect(state.orders).toHaveLength(1);
    expect(state.orders[0]).toMatchObject({
      mobileNumber: '9123456789',
      deliveryAddress: '22 Lake View Road, Vijayawada',
      latitude: 16.525,
      longitude: 80.635,
    });
    expect(state.orders[0].items).toEqual([{
      productId: 1,
      weightKg: 1,
      packOptionId: 'default',
      quantity: 1,
    }]);
    expect(state.profileUpdates).toHaveLength(0);
  });

  test('updates profile defaults only when the save option is selected', async ({ page }) => {
    const state: MockState = { orders: [], profileUpdates: [] };
    await installApiMocks(page, state);
    await openCheckout(page);

    await page.locator('input[type="tel"]').fill('9123456789');
    await page.locator('textarea').fill('22 Lake View Road, Vijayawada');
    await page.evaluate(() => (window as any).__checkoutAutocomplete.emitPlaceChanged());
    await page.getByText('Save these details as my default').click();
    await selectTomorrowAndTimeslot(page);
    await page.getByRole('button', { name: 'Place Royal Order' }).click();
    await expect(page).toHaveURL(/\/orders\/501$/);

    expect(state.profileUpdates).toEqual([{
      firstName: 'Test',
      lastName: 'Customer',
      phone: '9123456789',
      defaultAddress: '22 Lake View Road, Vijayawada',
      defaultLatitude: 16.525,
      defaultLongitude: 80.635,
    }]);
    expect(state.orders[0]).toMatchObject({
      mobileNumber: '9123456789',
      latitude: 16.525,
      longitude: 80.635,
    });
  });

  test('keeps orders blocked after GPS is denied until manual coordinates are confirmed', async ({ page }) => {
    const state: MockState = { orders: [], profileUpdates: [] };
    const customerWithoutCoordinates: CheckoutProfile = {
      ...profile,
      defaultLatitude: null,
      defaultLongitude: null,
    };
    await installApiMocks(page, state, customerWithoutCoordinates);
    await openCheckout(page, 'error', customerWithoutCoordinates);

    await expect(page.getByText('Map unavailable right now')).toBeVisible();
    await expect(page.getByText('Confirm your location without the map')).toBeVisible();
    const placeOrder = page.getByRole('button', { name: 'Place Royal Order' });
    await expect(placeOrder).toBeDisabled();

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: { getCurrentPosition: (_success: unknown, error: (reason: unknown) => void) => error({ code: 1 }) },
      });
    });
    await page.getByRole('button', { name: 'Use Current Location' }).click();
    await expect(page.getByText('Location permission was unavailable. Search for your address or place the pin manually.')).toBeVisible();
    await expect(placeOrder).toBeDisabled();

    await selectTomorrowAndTimeslot(page);
    await page.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(page.getByText('Confirm a valid delivery location before placing the order.')).toBeVisible();
    expect(state.orders).toHaveLength(0);

    const address = page.locator('textarea');
    await address.fill('Manual address while Maps is unavailable');
    await expect(address).toHaveValue('Manual address while Maps is unavailable');

    await page.getByTestId('input-manual-delivery-latitude').fill('95');
    await page.getByTestId('input-manual-delivery-longitude').fill('80.648');
    await page.getByTestId('button-confirm-manual-location').click();
    await expect(placeOrder).toBeDisabled();

    await page.getByTestId('input-manual-delivery-latitude').fill('16.5062');
    await page.getByTestId('button-confirm-manual-location').click();
    await expect(page.getByText('Delivery location ready')).toBeVisible();
    await expectDeliveryEstimate(page, 16.5062, 80.648);
    await placeOrder.click();
    await expect(page).toHaveURL(/\/orders\/501$/);
    expect(state.orders).toHaveLength(1);
    expect(state.orders[0]).toMatchObject({
      latitude: 16.5062,
      longitude: 80.648,
      deliveryAddress: 'Manual address while Maps is unavailable',
    });
  });

  test('shows the manual-location fallback when the Maps script loads but authorization fails', async ({ page }) => {
    const state: MockState = { orders: [], profileUpdates: [] };
    const customerWithoutLocation: CheckoutProfile = {
      ...profile,
      defaultAddress: '',
      defaultLatitude: null,
      defaultLongitude: null,
    };
    await installApiMocks(page, state, customerWithoutLocation);
    await openCheckout(page, 'working', customerWithoutLocation);

    await page.evaluate(() => {
      (window as any).gm_authFailure?.();
    });
    await expect(page.getByText('Map unavailable right now')).toBeVisible();
    await expect(page.getByText('Confirm your location without the map')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Place Royal Order' })).toBeDisabled();

    await page.locator('textarea').fill('Manual address while Maps authorization is unavailable');
    await page.getByTestId('input-manual-delivery-latitude').fill('16.5062');
    await page.getByTestId('input-manual-delivery-longitude').fill('80.648');
    await page.getByTestId('button-confirm-manual-location').click();
    await expect(page.getByText('Delivery location ready')).toBeVisible();
    await expectDeliveryEstimate(page, 16.5062, 80.648);

    await selectTomorrowAndTimeslot(page);
    await page.getByRole('button', { name: 'Place Royal Order' }).click();
    await expect(page).toHaveURL(/\/orders\/501$/);
    expect(state.orders).toHaveLength(1);
    expect(state.orders[0]).toMatchObject({
      latitude: 16.5062,
      longitude: 80.648,
      deliveryAddress: 'Manual address while Maps authorization is unavailable',
    });
  });

  test('places orders with GPS coordinates when Maps is unavailable', async ({ page }) => {
    const state: MockState = { orders: [], profileUpdates: [] };
    const customerWithoutCoordinates: CheckoutProfile = {
      ...profile,
      defaultLatitude: null,
      defaultLongitude: null,
    };
    await installApiMocks(page, state, customerWithoutCoordinates);
    await openCheckout(page, 'error', customerWithoutCoordinates);

    await expect(page.getByText('Map unavailable right now')).toBeVisible();
    const placeOrder = page.getByRole('button', { name: 'Place Royal Order' });
    await expect(placeOrder).toBeDisabled();

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (success: (position: GeolocationPosition) => void) => {
            (window as any).__completeCheckoutGps = () => success({
              coords: {
                latitude: 16.5124,
                longitude: 80.6371,
              } as GeolocationCoordinates,
            } as GeolocationPosition);
          },
        },
      });
    });
    await page.getByRole('button', { name: 'Use Current Location' }).click();
    await expect(placeOrder).toBeDisabled();

    await page.evaluate(() => (window as any).__completeCheckoutGps());
    await expect(page.getByText('Delivery location ready')).toBeVisible();
    await expect(placeOrder).toBeEnabled();
    await expectDeliveryEstimate(page, 16.5124, 80.6371);

    await selectTomorrowAndTimeslot(page);
    await placeOrder.click();
    await expect(page).toHaveURL(/\/orders\/501$/);
    expect(state.orders).toHaveLength(1);
    expect(state.orders[0]).toMatchObject({
      latitude: 16.5124,
      longitude: 80.6371,
      deliveryAddress: profile.defaultAddress,
    });
  });
});