import { expect, test, type Page, type Route } from '@playwright/test';

const customerProduct = {
  id: 701,
  name: 'Frozen White Prawns',
  description: 'Premium frozen prawns',
  category: 'Prawns',
  pricePerKg: 550,
  weightKg: 1,
  imageUrl: '/test-images/main.jpg',
  additionalImageUrls: ['/test-images/extra-1.jpg', '/test-images/extra-2.jpg'],
  inStock: true,
  highlights: ['Cleaned and ready to cook'],
  quickViewEnabled: true,
  packOptions: [
    {
      id: 'pack-500',
      label: '500 g',
      weightGrams: 500,
      price: 300,
      regularPrice: 300,
      offerPrice: 300,
      discountEnabled: false,
    },
    {
      id: 'pack-1000',
      label: '1 kg',
      weightGrams: 1000,
      price: 550,
      regularPrice: 550,
      offerPrice: 550,
      discountEnabled: false,
    },
  ],
  createdAt: '2026-10-30T00:00:00.000Z',
};

const admin = {
  id: 9001,
  email: 'product-gallery@example.test',
  name: 'Gallery Test Admin',
  role: 'admin',
  createdAt: '2026-10-30T00:00:00.000Z',
};

const imageBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2l8AAAAASUVORK5CYII=',
  'base64',
);

async function installProductMocks(page: Page, initialProduct = customerProduct) {
  const state = {
    products: [{ ...initialProduct }],
    uploads: [] as Array<{ name: string; contentType: string; size: number }>,
    orders: 0,
  };

  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.pathname.endsWith('/products') && request.method() === 'GET') {
      await route.fulfill({ json: state.products });
      return;
    }

    const productMatch = url.pathname.match(/\/products\/(\d+)$/);
    if (productMatch && request.method() === 'PATCH') {
      const productId = Number(productMatch[1]);
      const productIndex = state.products.findIndex((product) => product.id === productId);
      if (productIndex < 0) {
        await route.fulfill({ status: 404, json: { error: 'Product not found' } });
        return;
      }
      state.products[productIndex] = {
        ...state.products[productIndex],
        ...(request.postDataJSON() as Record<string, unknown>),
      };
      await route.fulfill({ json: state.products[productIndex] });
      return;
    }

    if (url.pathname.endsWith('/storage/uploads/request-url') && request.method() === 'POST') {
      const metadata = request.postDataJSON() as (typeof state.uploads)[number];
      state.uploads.push(metadata);
      const uploadId = `product-image-${state.uploads.length}.png`;
      await route.fulfill({
        json: {
          uploadURL: `https://product-gallery-upload.example.test/${uploadId}`,
          objectPath: `/objects/uploads/${uploadId}`,
          metadata,
        },
      });
      return;
    }

    if (url.pathname.endsWith('/orders') && request.method() === 'POST') {
      state.orders += 1;
      await route.fulfill({ status: 201, json: { id: 501 } });
      return;
    }

    if (url.pathname.includes('/content/')) {
      const key = url.pathname.split('/').pop() ?? '';
      await route.fulfill({ json: { key, value: {} } });
      return;
    }

    if (url.pathname.includes('/notifications/')) {
      await route.fulfill({ json: [] });
      return;
    }

    await route.fulfill({ json: [] });
  });

  await page.route('https://product-gallery-upload.example.test/**', async (route) => {
    await route.fulfill({ status: 200 });
  });

  return state;
}

test('mobile quick view gallery, pack, quantity, and cart work without placing an order', async ({ page }) => {
  const state = await installProductMocks(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('cart_items', '[]'));
  await page.goto('/products');

  await page.getByRole('button', { name: 'Quick view Frozen White Prawns' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  const thumbnails = dialog.locator('[aria-label="Product image gallery"] button');
  await expect(thumbnails).toHaveCount(3);
  await expect(thumbnails.nth(0).locator('img')).toHaveAttribute('src', '/test-images/main.jpg');
  await expect(thumbnails.nth(1).locator('img')).toHaveAttribute('src', '/test-images/extra-1.jpg');
  await expect(thumbnails.nth(2).locator('img')).toHaveAttribute('src', '/test-images/extra-2.jpg');

  const mainImage = dialog.locator('img[alt="Frozen White Prawns"]').first();
  await dialog.getByRole('button', { name: 'Next product image' }).click();
  await expect(mainImage).toHaveAttribute('src', '/test-images/extra-1.jpg');
  await dialog.getByRole('button', { name: 'Previous product image' }).click();
  await expect(mainImage).toHaveAttribute('src', '/test-images/main.jpg');
  await thumbnails.nth(2).click();
  await expect(thumbnails.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(mainImage).toHaveAttribute('src', '/test-images/extra-2.jpg');

  await dialog.getByRole('button', { name: /1 kg/ }).click();
  await dialog.getByRole('button', { name: 'Increase quantity' }).click();
  await dialog.getByRole('button', { name: 'Increase quantity' }).click();
  await expect(dialog.locator('[aria-live="polite"]')).toHaveText('3');
  await expect(dialog.getByRole('button', { name: /Add to Cart/ })).toContainText('₹1,650');
  await dialog.getByRole('button', { name: /Add to Cart/ }).click();
  await expect(dialog).toHaveCount(0);

  const savedCart = await page.evaluate(() => JSON.parse(localStorage.getItem('cart_items') || '[]'));
  expect(savedCart).toHaveLength(1);
  expect(savedCart[0]).toMatchObject({
    product: { id: customerProduct.id },
    pack: { id: 'pack-1000', label: '1 kg' },
    quantity: 3,
    weightKg: 3,
  });

  await page.locator('a[href="/cart"]').last().click();
  await expect(page.getByRole('heading', { name: customerProduct.name })).toBeVisible();
  await expect(page.getByText('3', { exact: true }).last()).toBeVisible();
  await expect(page.getByText('₹1650', { exact: true }).last()).toBeVisible();
  expect(state.orders).toBe(0);
});

test('mobile admin can upload and arrange gallery images, set the main image, and disable quick view', async ({ page }) => {
  const state = await installProductMocks(page, {
    ...customerProduct,
    additionalImageUrls: [],
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((user) => {
    localStorage.setItem('auth_token', 'product-gallery-test-token');
    localStorage.setItem('auth_user', JSON.stringify(user));
  }, admin);
  await page.goto('/admin/products');

  await page.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Edit Product' })).toBeVisible();

  const fileInputs = dialog.locator('input[type="file"]');
  await fileInputs.nth(0).setInputFiles({
    name: 'replacement-main.png',
    mimeType: 'image/png',
    buffer: imageBytes,
  });
  await expect.poll(() => state.uploads.length).toBe(1);
  await expect(dialog.getByAltText('Preview')).toHaveAttribute(
    'src',
    '/api/storage/objects/uploads/product-image-1.png',
  );

  await dialog.getByRole('button', { name: 'Add images' }).click();
  await fileInputs.nth(1).setInputFiles([
    { name: 'extra-one.png', mimeType: 'image/png', buffer: imageBytes },
    { name: 'extra-two.png', mimeType: 'image/png', buffer: imageBytes },
  ]);
  await expect.poll(() => state.uploads.length).toBe(3);
  await expect(dialog.getByAltText('Product gallery image 1')).toHaveCount(1);
  await expect(dialog.getByAltText('Product gallery image 2')).toHaveCount(1);

  await dialog.getByRole('button', { name: 'Move image 1 later' }).click();
  await expect(dialog.getByAltText('Product gallery image 1')).toHaveAttribute(
    'src',
    '/api/storage/objects/uploads/product-image-3.png',
  );
  await dialog.getByRole('button', { name: 'Remove image 2' }).click();
  await expect(dialog.getByAltText('Product gallery image 2')).toHaveCount(0);
  await expect(dialog.getByAltText('Product gallery image 1')).toHaveAttribute(
    'src',
    '/api/storage/objects/uploads/product-image-3.png',
  );

  await dialog.getByRole('switch', { name: 'Show product quick view' }).click();
  await dialog.getByRole('button', { name: 'Save Changes' }).click();

  await expect(dialog).toHaveCount(0);
  expect(state.products[0]).toMatchObject({
    imageUrl: '/api/storage/objects/uploads/product-image-1.png',
    additionalImageUrls: ['/api/storage/objects/uploads/product-image-3.png'],
    quickViewEnabled: false,
  });

  await page.goto('/products');
  await expect(page.getByRole('heading', { name: customerProduct.name })).toBeVisible();
  await expect(page.getByRole('button', { name: `Quick view ${customerProduct.name}` })).toHaveCount(0);
  expect(state.orders).toBe(0);
});
