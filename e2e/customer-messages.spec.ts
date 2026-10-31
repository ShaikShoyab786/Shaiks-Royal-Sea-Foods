import { expect, test, type Page, type Route } from '@playwright/test';
import {
  DEFAULT_CUSTOMER_MESSAGE_CATALOG,
  type CustomerMessageCatalog,
} from '../artifacts/shaiks-royal-seafoods/src/lib/customerMessages.ts';

const admin = {
  id: 9002,
  email: 'customer-messages-admin@example.test',
  name: 'Message Test Admin',
  role: 'admin',
};

const customer = {
  id: 9003,
  email: 'customer-messages-customer@example.test',
  name: 'Message Test Customer',
  phone: '919876543210',
  role: 'customer',
};

const address = {
  id: 1,
  label: 'Home',
  address: '22 Lake View Road, Vijayawada',
  latitude: 16.525,
  longitude: 80.635,
  isPrimary: true,
  version: 1,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
};

const cart = [{
  product: {
    id: 1,
    name: 'Frozen White Prawns',
    description: 'Frozen white prawns',
    imageUrl: null,
    pricePerKg: 450,
    weightKg: 1,
    inStock: true,
    packOptions: [{ id: 'default', label: '1 kg', weightGrams: 1000, price: 450 }],
  },
  pack: { id: 'default', label: '1 kg', weightGrams: 1000, price: 450 },
  quantity: 1,
  weightKg: 1,
}];

const trackingCopy: Record<string, string> = {
  pending: 'Custom message: your order is waiting.',
  confirmed: 'Custom message: your order is confirmed.',
  assigned: 'Custom message: your order is being prepared.',
  out_for_delivery: 'Custom message: your order is on its way.',
  delivered: 'Custom message: your order arrived.',
};

function catalogWith(overrides: Record<string, Partial<CustomerMessageCatalog['messages'][number]>>) {
  return {
    version: 1 as const,
    messages: DEFAULT_CUSTOMER_MESSAGE_CATALOG.messages.map((message) => ({
      ...message,
      ...overrides[message.id],
    })),
  };
}

function resolveMessage(
  catalog: CustomerMessageCatalog,
  id: string,
  replacements: Record<string, string | number> = {},
) {
  const fallback = DEFAULT_CUSTOMER_MESSAGE_CATALOG.messages.find((message) => message.id === id);
  const saved = catalog.messages.find((message) => message.id === id);
  const template = saved?.active && saved.content.trim() ? saved.content.trim() : fallback?.content ?? '';
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (placeholder, key: string) =>
    Object.hasOwn(replacements, key) ? String(replacements[key]) : placeholder,
  );
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

async function installMocks(
  page: Page,
  state: {
    catalog: CustomerMessageCatalog;
    orderStatus?: string;
    couponMessage?: string;
    orderRequests: number;
  },
  user = admin,
) {
  await page.addInitScript(({ initialUser, initialCart }) => {
    localStorage.setItem('auth_token', 'isolated-customer-messages-test-token');
    localStorage.setItem('auth_user', JSON.stringify(initialUser));
    if (initialCart) localStorage.setItem('cart_items', JSON.stringify(initialCart));
  }, { initialUser: user, initialCart: user.role === 'customer' ? cart : null });

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    if (path.endsWith('/content/customer_messages') && request.method() === 'GET') {
      await json(route, { key: 'customer_messages', value: state.catalog });
      return;
    }
    if (path.endsWith('/content/customer_messages') && request.method() === 'PUT') {
      state.catalog = (request.postDataJSON() as { value: CustomerMessageCatalog }).value;
      await json(route, { key: 'customer_messages', value: state.catalog });
      return;
    }
    if (path.includes('/content/')) {
      const key = path.split('/').pop() ?? '';
      await json(route, { key, value: {} });
      return;
    }
    if (path.endsWith('/auth/me')) {
      await json(route, user);
      return;
    }
    if (path.endsWith('/addresses')) {
      await json(route, user.role === 'customer' ? [address] : []);
      return;
    }
    if (path.endsWith('/timeslots')) {
      await json(route, [{ id: 1, label: 'Morning 7am – 11am', startHour: 7, endHour: 11, isActive: true }]);
      return;
    }
    if (path.endsWith('/products')) {
      await json(route, []);
      return;
    }
    if (path.endsWith('/delivery/quote')) {
      await json(route, { distanceKm: 1.5, deliveryCharge: 15 });
      return;
    }
    if (path.endsWith('/coupons/validate')) {
      await json(route, {
        valid: false,
        reason: 'minimum_subtotal',
        message: state.couponMessage ?? resolveMessage(state.catalog, 'coupon_minimum', {
          minimum: 500,
          remaining: 200,
        }),
        couponCode: null,
        discountType: null,
        discountValue: null,
        merchandiseSubtotal: 450,
        discountAmount: 0,
        merchandiseAfterCoupon: 450,
      });
      return;
    }
    if (path.endsWith('/orders/501/status-history')) {
      await json(route, []);
      return;
    }
    if (path.endsWith('/orders/501/delivery-code')) {
      await json(route, { code: '123456' });
      return;
    }
    if (path.endsWith('/orders/501')) {
      const status = state.orderStatus ?? 'pending';
      await json(route, {
        id: 501,
        customerId: customer.id,
        customerName: customer.name,
        customerPhone: customer.phone,
        timeslotId: 1,
        timeslotLabel: 'Morning 7am – 11am',
        deliveryDate: '2026-11-01',
        deliveryAddress: address.address,
        latitude: address.latitude,
        longitude: address.longitude,
        distanceKm: 1.5,
        deliveryCharge: 15,
        subtotal: 450,
        total: 465,
        paymentMethod: 'cod',
        paymentStatus: 'pending',
        status,
        executiveId: null,
        executiveName: null,
        executivePhone: null,
        cashCollected: false,
        couponCode: null,
        couponDiscount: 0,
        items: [{
          id: 1,
          productId: 1,
          productName: 'Frozen White Prawns',
          weightKg: 1,
          pricePerKg: 450,
          total: 450,
        }],
        notes: null,
        createdAt: '2026-10-30T00:00:00.000Z',
      });
      return;
    }
    if (path.endsWith('/orders') && request.method() === 'POST') {
      state.orderRequests++;
      await json(route, { id: 502 }, 201);
      return;
    }

    await json(route, []);
  });
}

test('admin previews, saves, and deactivates customer copy without touching stored data', async ({ page }) => {
  const state = {
    catalog: structuredClone(DEFAULT_CUSTOMER_MESSAGE_CATALOG),
    orderRequests: 0,
  };
  await installMocks(page, state);
  await page.goto('/admin/settings');
  await page.getByTestId('settings-card-messages').click();
  await page.getByRole('tab', { name: 'Coupons' }).click();

  const messagePanel = page.getByTestId('customer-message-coupon_minimum');
  const editedCopy = 'Spend ₹{{minimum}} and add ₹{{remaining}} more for this offer.';
  await messagePanel.getByTestId('input-customer-message-coupon_minimum').fill(editedCopy);
  await expect(messagePanel).toContainText('Spend ₹500 and add ₹200 more for this offer.');

  await page.getByTestId('button-save-customer-messages').click();
  await expect.poll(() => state.catalog.messages.find((message) => message.id === 'coupon_minimum')?.content)
    .toBe(editedCopy);

  const customerPage = await page.context().newPage();
  await installMocks(customerPage, state, customer);
  await customerPage.goto('/checkout');
  await customerPage.getByLabel('Coupon code').fill('MINIMUM');
  await customerPage.getByRole('button', { name: 'Apply' }).click();
  await expect(customerPage.getByText('Spend ₹500 and add ₹200 more for this offer.')).toBeVisible();

  await messagePanel.getByRole('switch', { name: 'Activate Minimum purchase not reached' }).click();
  await expect(messagePanel).toContainText('Using default');
  await page.getByTestId('button-save-customer-messages').click();
  await expect.poll(() => state.catalog.messages.find((message) => message.id === 'coupon_minimum')?.active)
    .toBe(false);
  await customerPage.reload();
  await customerPage.getByLabel('Coupon code').fill('MINIMUM');
  await customerPage.getByRole('button', { name: 'Apply' }).click();
  await expect(customerPage.getByText(
    'This offer requires a purchase of at least ₹500. Add ₹200 more to unlock it.',
  )).toBeVisible();
  expect(state.orderRequests).toBe(0);
});

test('checkout shows saved validation and coupon copy without placing an order', async ({ page }) => {
  const state = {
    catalog: catalogWith({
      mobile_invalid: { content: 'Use a valid delivery number from the saved message.' },
    }),
    couponMessage: 'Saved coupon copy: add ₹200 to reach ₹500.',
    orderRequests: 0,
  };
  await installMocks(page, state, customer);
  await page.goto('/checkout');
  await expect(page.getByRole('heading', { name: /checkout/i })).toBeVisible();
  await expect(page.getByText('Delivery is available: 1.5 km from our hub · fee ₹15.')).toBeVisible();

  await page.locator('input[type="tel"]').fill('123');
  await page.getByRole('combobox').first().click();
  await page.getByRole('option', { name: /Tomorrow/ }).click();
  await page.getByText('Morning 7am – 11am').click();
  await page.getByRole('button', { name: 'Review order' }).click();
  await expect(page.getByText('Use a valid delivery number from the saved message.')).toBeVisible();

  await page.getByLabel('Coupon code').locator('..').getByRole('textbox').fill('MINIMUM');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText(state.couponMessage)).toBeVisible();
  expect(state.orderRequests).toBe(0);
});

test('tracking uses saved copy for each status and falls back when inactive', async ({ page }) => {
  const state = {
    catalog: catalogWith(Object.fromEntries(
      Object.entries(trackingCopy).map(([status, content]) => [
        ({
          pending: 'order_received',
          confirmed: 'order_confirmation',
          assigned: 'order_processing',
          out_for_delivery: 'order_out_for_delivery',
          delivered: 'order_delivered',
        } as Record<string, string>)[status],
        { content },
      ]),
    )),
    orderStatus: 'pending',
    orderRequests: 0,
  };
  await installMocks(page, state, customer);
  await page.goto('/orders/501');

  for (const [status, content] of Object.entries(trackingCopy)) {
    state.orderStatus = status;
    await page.reload();
    await expect(page.getByText(content, { exact: true })).toBeVisible();
  }

  state.catalog = catalogWith({
    order_received: { active: false, content: 'Inactive saved text must not appear.' },
  });
  state.orderStatus = 'pending';
  await page.reload();
  await expect(page.getByText('Your order reached the store and is waiting for the admin to confirm it.')).toBeVisible();
  await expect(page.getByText('Inactive saved text must not appear.')).toHaveCount(0);
  expect(state.orderRequests).toBe(0);
});
