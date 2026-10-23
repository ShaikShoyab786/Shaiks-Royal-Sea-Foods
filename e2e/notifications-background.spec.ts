import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, test, type Page, type Route } from '@playwright/test';

type Role = 'customer' | 'admin' | 'executive';

const initialPreferences = {
  notificationsEnabled: true,
  soundEnabled: true,
  vibrationEnabled: true,
};

function makeUser(role: Role) {
  return {
    id: role === 'customer' ? 51 : role === 'admin' ? 52 : 53,
    email: `${role}@notifications.example.test`,
    name: `Test ${role}`,
    role,
    createdAt: '2026-10-22T00:00:00.000Z',
  };
}

async function installNotificationMocks(
  page: Page,
  role: Role,
  soundSettings: Array<{ role: Role; event: string; audioUrl: string; enabled?: boolean }> = [],
) {
  const state = {
    preferences: { ...initialPreferences },
    savedSubscriptions: [] as Array<Record<string, unknown>>,
    deletedSubscriptions: [] as Array<Record<string, unknown>>,
    notificationRows: [] as Array<Record<string, unknown>>,
    notificationListReads: 0,
    soundSettingsReads: 0,
    permissionRequests: 0,
    registeredPaths: [] as string[],
    unsubscribed: 0,
  };

  await page.addInitScript((user) => {
    localStorage.setItem('auth_token', 'notification-test-token');
    localStorage.setItem('auth_user', JSON.stringify(user));

    const testState = {
      permissionRequests: 0,
      registeredPaths: [] as string[],
      unsubscribed: 0,
      registration: null as null | { pushManager: typeof pushManager },
    };
    const alertState = { oscillatorStarts: 0, vibrations: [] as number[][], audioSources: [] as string[] };
    class MockAudioContext {
      currentTime = 0;
      state = 'running';
      destination = {};
      createOscillator() {
        return {
          type: '',
          frequency: { value: 0 },
          connect: () => {},
          start: () => { alertState.oscillatorStarts += 1; },
          stop: () => {},
          onended: null as null | (() => void),
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          connect: () => {},
        };
      }
      close() { return Promise.resolve(); }
      resume() { return Promise.resolve(); }
    }
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      value: MockAudioContext,
    });
    class MockAudio {
      src: string;
      volume = 1;
      constructor(src: string) { this.src = src; }
      play() {
        alertState.audioSources.push(this.src);
        return Promise.resolve();
      }
    }
    Object.defineProperty(window, 'Audio', {
      configurable: true,
      value: MockAudio,
    });
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: (pattern: number[]) => {
        alertState.vibrations.push(pattern);
        return true;
      },
    });
    (window as any).__alertTestState = alertState;
    const subscription = {
      endpoint: 'https://push.example.test/subscription/abc',
      toJSON: () => ({
        keys: { p256dh: 'test-p256dh', auth: 'test-auth' },
      }),
      unsubscribe: async () => {
        testState.unsubscribed += 1;
        activeSubscription = null;
        return true;
      },
    };
    let activeSubscription: typeof subscription | null = null;
    const pushManager = {
      getSubscription: async () => activeSubscription,
      subscribe: async (options: PushSubscriptionOptionsInit) => {
        (window as any).__subscribeOptions = {
          userVisibleOnly: options.userVisibleOnly,
          hasApplicationServerKey: Boolean(options.applicationServerKey),
        };
        activeSubscription = subscription;
        return subscription;
      },
    };
    const registration = { pushManager };
    (window as any).__notificationBrowserState = testState;

    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: async () => testState.registration,
        register: async (path: string) => {
          testState.registeredPaths.push(path);
          testState.registration = registration;
          return registration;
        },
      },
    });
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: {
        permission: 'default',
        requestPermission: async () => {
          testState.permissionRequests += 1;
          return 'granted';
        },
      },
    });
  }, makeUser(role));

  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.pathname.endsWith('/notifications/preferences/me')) {
      if (request.method() === 'GET') {
        await route.fulfill({ json: state.preferences });
        return;
      }
      if (request.method() === 'PUT') {
        state.preferences = request.postDataJSON() as typeof state.preferences;
        await route.fulfill({ json: state.preferences });
        return;
      }
    }

    if (url.pathname.endsWith('/notifications/push/config')) {
      await route.fulfill({ json: { enabled: true, publicKey: 'AQID' } });
      return;
    }

    if (url.pathname.endsWith('/notifications/me')) {
      state.notificationListReads += 1;
      await route.fulfill({ json: state.notificationRows });
      return;
    }

    if (request.method() === 'GET' && url.pathname.endsWith('/api/products')) {
      await route.fulfill({
        json: [{
          id: 1,
          name: 'Frozen White Prawns',
          description: 'Fresh frozen prawns',
          imageUrl: null,
          pricePerKg: 450,
          weightKg: 1,
          packOptions: [{ id: '1kg', label: '1 kg', weightGrams: 1000, price: 450 }],
          inStock: true,
          category: 'Prawns',
          createdAt: '2026-10-22T00:00:00.000Z',
        }],
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname.endsWith('/api/content/products_hero')) {
      await route.fulfill({ json: { value: { backgroundImage: '' } } });
      return;
    }

    if (url.pathname.endsWith('/notification-sounds/me')) {
      state.soundSettingsReads += 1;
      await route.fulfill({ json: soundSettings });
      return;
    }

    if (url.pathname.endsWith('/notifications/push/subscriptions')) {
      const body = request.postDataJSON() as Record<string, unknown>;
      if (request.method() === 'POST') state.savedSubscriptions.push(body);
      if (request.method() === 'DELETE') state.deletedSubscriptions.push(body);
      await route.fulfill({ status: 204 });
      return;
    }

    await route.continue();
  });

  return state;
}

for (const role of ['customer', 'admin', 'executive'] as const) {
  test(`${role} account can open notification preferences`, async ({ page }) => {
    await installNotificationMocks(page, role);
    await page.goto('/notifications');

    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Notifications' })).toBeChecked();
    await expect(page.getByRole('switch', { name: 'Sound' })).toBeChecked();
    await expect(page.getByRole('switch', { name: 'Vibration' })).toBeChecked();
    await expect(page.getByRole('button', { name: 'Enable on this browser' })).toBeVisible();
  });
}

test('browser push setup registers, saves, and removes this browser subscription', async ({ page }) => {
  const state = await installNotificationMocks(page, 'customer');
  await page.goto('/notifications');

  const notificationsSwitch = page.getByRole('switch', { name: 'Notifications' });
  await notificationsSwitch.click();
  await expect(notificationsSwitch).not.toBeChecked();
  await expect.poll(() => state.preferences.notificationsEnabled).toBe(false);
  await expect(page.getByRole('button', { name: 'Enable on this browser' })).toBeDisabled();
  await notificationsSwitch.click();
  await expect(notificationsSwitch).toBeChecked();
  await expect.poll(() => state.preferences.notificationsEnabled).toBe(true);

  await page.getByRole('switch', { name: 'Sound' }).click();
  await page.getByRole('switch', { name: 'Vibration' }).click();
  await expect.poll(() => state.preferences).toMatchObject({
    notificationsEnabled: true,
    soundEnabled: false,
    vibrationEnabled: false,
  });

  await page.getByRole('button', { name: 'Enable on this browser' }).click();
  await expect(page.getByRole('button', { name: 'Disable on this browser' })).toBeVisible();

  expect(state.savedSubscriptions).toEqual([{
    endpoint: 'https://push.example.test/subscription/abc',
    keys: { p256dh: 'test-p256dh', auth: 'test-auth' },
  }]);
  expect(await page.evaluate(() => (window as any).__notificationBrowserState)).toMatchObject({
    permissionRequests: 1,
    registeredPaths: ['/service-worker.js'],
  });
  expect(await page.evaluate(() => (window as any).__subscribeOptions)).toEqual({
    userVisibleOnly: true,
    hasApplicationServerKey: true,
  });

  await page.getByRole('button', { name: 'Disable on this browser' }).click();
  await expect(page.getByRole('button', { name: 'Enable on this browser' })).toBeVisible();
  expect(state.deletedSubscriptions).toEqual([{
    endpoint: 'https://push.example.test/subscription/abc',
  }]);
  expect(await page.evaluate(() => (window as any).__notificationBrowserState.unsubscribed)).toBe(1);
});

test('in-app alerts respect sound, vibration, and notification preferences', async ({ page }) => {
  test.setTimeout(70_000);
  const state = await installNotificationMocks(page, 'customer');
  await page.goto('/notifications');
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  await expect.poll(() => state.notificationListReads).toBeGreaterThan(0);
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerdown')));

  const notification = (id: number) => ({
    id,
    orderId: 501,
    type: 'order_update',
    title: 'Order update',
    body: 'Your order status changed.',
    url: '/orders/501',
    data: {},
    readAt: null,
    createdAt: new Date().toISOString(),
  });
  const waitForListRefresh = async () => {
    const previousReads = state.notificationListReads;
    await expect.poll(() => state.notificationListReads, { timeout: 18_000 })
      .toBeGreaterThan(previousReads);
  };
  const waitForPreferenceSave = async (
    key: keyof typeof initialPreferences,
    value: boolean,
    previousReads: number,
  ) => {
    await expect.poll(() => state.preferences[key]).toBe(value);
    await expect.poll(() => state.notificationListReads).toBeGreaterThan(previousReads);
  };
  const getAlertState = () => page.evaluate(() => (window as any).__alertTestState);

  await expect(page.getByText('No notifications yet.')).toBeVisible();
  state.notificationRows = [notification(1)];
  await waitForListRefresh();
  await expect.poll(async () => (await getAlertState()).oscillatorStarts).toBe(1);
  await expect.poll(async () => (await getAlertState()).vibrations.length).toBe(1);

  let readsBeforeSave = state.notificationListReads;
  await page.getByRole('switch', { name: 'Sound' }).click();
  await waitForPreferenceSave('soundEnabled', false, readsBeforeSave);
  state.notificationRows.push(notification(2));
  await waitForListRefresh();
  await expect.poll(async () => (await getAlertState()).vibrations.length).toBe(2);
  expect((await getAlertState()).oscillatorStarts).toBe(1);

  readsBeforeSave = state.notificationListReads;
  await page.getByRole('switch', { name: 'Vibration' }).click();
  await waitForPreferenceSave('vibrationEnabled', false, readsBeforeSave);
  const alertStateBeforeMutedItem = await getAlertState();
  state.notificationRows.push(notification(3));
  await waitForListRefresh();
  expect(await getAlertState()).toEqual(alertStateBeforeMutedItem);

  readsBeforeSave = state.notificationListReads;
  await page.getByRole('switch', { name: 'Notifications' }).click();
  await waitForPreferenceSave('notificationsEnabled', false, readsBeforeSave);
  const alertStateBeforeDisabledItem = await getAlertState();
  state.notificationRows.push(notification(4));
  await waitForListRefresh();
  expect(await getAlertState()).toEqual(alertStateBeforeDisabledItem);
});

const roleSoundCases: Array<{ role: Role; event: string; type: string; url: string }> = [
  { role: 'admin', event: 'new_order', type: 'order_placed', url: '/custom/admin-new-order.mp3' },
  { role: 'customer', event: 'order_placed', type: 'order_placed', url: '/custom/customer-order-placed.mp3' },
  { role: 'customer', event: 'order_update', type: 'order_packed', url: '/custom/customer-order-update.mp3' },
  { role: 'executive', event: 'assignment_offer', type: 'assignment_offer', url: '/custom/executive-assignment-offer.mp3' },
];

for (const { role, event, type, url } of roleSoundCases) {
  test(`${role} ${event} alerts play that role's assigned sound`, async ({ page }) => {
    test.setTimeout(70_000);
    const state = await installNotificationMocks(page, role, [{ role, event, audioUrl: url, enabled: true }]);
    await page.goto('/notifications');
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
    await expect.poll(() => state.notificationListReads).toBeGreaterThan(0);
    await expect.poll(() => state.soundSettingsReads).toBeGreaterThan(0);
    await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerdown')));

    const previousReads = state.notificationListReads;
    state.notificationRows = [{
      id: 1,
      orderId: 501,
      type,
      title: 'Order alert',
      body: 'A test order alert.',
      url: '/orders/501',
      data: {},
      readAt: null,
      createdAt: new Date().toISOString(),
    }];
    await expect.poll(() => state.notificationListReads, { timeout: 18_000 })
      .toBeGreaterThan(previousReads);
    await expect.poll(() => page.evaluate(() => (window as any).__alertTestState.audioSources))
      .toEqual([url]);
  });
}

const unavailableSoundCases: Array<{
  name: string;
  settings: Array<{ role: Role; event: string; audioUrl: string; enabled?: boolean }>;
}> = [
  {
    name: 'a disabled same-role assignment',
    settings: [{ role: 'customer', event: 'order_update', audioUrl: '/custom/customer-disabled.mp3', enabled: false }],
  },
  {
    name: 'an assignment belonging to another role',
    settings: [{ role: 'admin', event: 'order_update', audioUrl: '/custom/admin-only.mp3', enabled: true }],
  },
];

for (const { name, settings } of unavailableSoundCases) {
  test(`customer alerts never play ${name}`, async ({ page }) => {
    test.setTimeout(70_000);
    const state = await installNotificationMocks(page, 'customer', settings);
    await page.goto('/notifications');
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
    await expect.poll(() => state.notificationListReads).toBeGreaterThan(0);
    await expect.poll(() => state.soundSettingsReads).toBeGreaterThan(0);
    await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerdown')));

    const previousReads = state.notificationListReads;
    state.notificationRows = [{
      id: 1,
      orderId: 501,
      type: 'order_packed',
      title: 'Order packed',
      body: 'A test order status update.',
      url: '/orders/501',
      data: {},
      readAt: null,
      createdAt: new Date().toISOString(),
    }];
    await expect.poll(() => state.notificationListReads, { timeout: 18_000 })
      .toBeGreaterThan(previousReads);
    await expect.poll(() => page.evaluate(() => (window as any).__alertTestState.oscillatorStarts))
      .toBe(1);
    expect(await page.evaluate(() => (window as any).__alertTestState.audioSources)).toEqual([]);
  });
}

test('adding a product plays the customer account’s assigned cart-added sound', async ({ page }) => {
  const customerSound = '/custom/customer-cart-added.mp3';
  const state = await installNotificationMocks(page, 'customer', [
    { role: 'customer', event: 'cart_added', audioUrl: customerSound, enabled: true },
    { role: 'admin', event: 'cart_added', audioUrl: '/custom/admin-cart-added.mp3', enabled: true },
  ]);
  await page.goto('/products');

  await page.getByRole('button', { name: 'Add to Cart' }).click();
  await expect.poll(() => state.soundSettingsReads).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => (window as any).__alertTestState.audioSources))
    .toEqual([customerSound]);
});

const unavailableCartSoundCases: Array<{
  name: string;
  settings: Array<{ role: Role; event: string; audioUrl: string; enabled?: boolean }>;
}> = [
  {
    name: 'the customer assignment is missing',
    settings: [{ role: 'admin', event: 'cart_added', audioUrl: '/custom/admin-cart-added.mp3', enabled: true }],
  },
  {
    name: 'the customer assignment is disabled',
    settings: [
      { role: 'customer', event: 'cart_added', audioUrl: '/custom/customer-disabled-cart-added.mp3', enabled: false },
      { role: 'executive', event: 'cart_added', audioUrl: '/custom/executive-cart-added.mp3', enabled: true },
    ],
  },
];

for (const { name, settings } of unavailableCartSoundCases) {
  test(`adding a product does not play another role’s sound when ${name}`, async ({ page }) => {
    const state = await installNotificationMocks(page, 'customer', settings);
    await page.goto('/products');

    await page.getByRole('button', { name: 'Add to Cart' }).click();
    await expect.poll(() => state.soundSettingsReads).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => (window as any).__alertTestState.audioSources))
      .toEqual([]);
  });
}

test('service worker displays push payload and opens the linked order on click', async () => {
  const source = readFileSync(
    resolve(process.cwd(), 'artifacts/shaiks-royal-seafoods/public/service-worker.js'),
    'utf8',
  );
  const handlers: Record<string, (event: any) => void> = {};
  let shown: { title: string; options: Record<string, unknown> } | undefined;
  let openedUrl: string | undefined;
  const context = {
    self: {
      location: { origin: 'https://seafood.example.test' },
      registration: {
        showNotification: async (title: string, options: Record<string, unknown>) => {
          shown = { title, options };
        },
      },
      clients: {
        matchAll: async () => [],
        openWindow: async (url: string) => {
          openedUrl = url;
        },
      },
      addEventListener: (type: string, listener: (event: any) => void) => {
        handlers[type] = listener;
      },
    },
    URL,
  };
  runInNewContext(source, context);

  let pushWork: Promise<void> | undefined;
  handlers.push({
    data: { json: () => ({
      notificationId: 99,
      title: 'Order update',
      body: 'Your order is on its way.',
      url: '/orders/501',
    }) },
    waitUntil: (promise: Promise<void>) => { pushWork = promise; },
  });
  await pushWork;
  expect(shown).toEqual({
    title: 'Order update',
    options: {
      body: 'Your order is on its way.',
      icon: '/images/logo.png',
      badge: '/favicon.svg',
      tag: 'order-alert-99',
      data: { url: '/orders/501' },
    },
  });

  let clickWork: Promise<void> | undefined;
  let closed = false;
  handlers.notificationclick({
    notification: {
      data: { url: '/orders/501' },
      close: () => { closed = true; },
    },
    waitUntil: (promise: Promise<void>) => { clickWork = promise; },
  });
  await clickWork;
  expect(closed).toBe(true);
  expect(openedUrl).toBe('https://seafood.example.test/orders/501');
});
