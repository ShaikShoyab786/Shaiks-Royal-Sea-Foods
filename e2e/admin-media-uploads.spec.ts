import { expect, test, type Page, type Route } from '@playwright/test';

const admin = {
  id: 9001,
  email: 'admin-media@example.test',
  name: 'Media Test Admin',
  role: 'admin',
  createdAt: '2026-10-22T00:00:00.000Z',
};

const mediaId = 'b19f112a-79cb-4f42-b07b-678c2c58b511';
const imageBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2l8AAAAASUVORK5CYII=',
  'base64',
);

type MediaUpload = {
  name: string;
  contentType: string;
  size: number;
  uploadedBytes?: Buffer;
};

async function installMediaMocks(page: Page) {
  const state = {
    uploads: [] as MediaUpload[],
    pageContent: {} as Record<string, unknown>,
    savedSound: null as Record<string, unknown> | null,
    retrievedMedia: [] as string[],
  };

  await page.addInitScript((user) => {
    localStorage.setItem('auth_token', 'admin-media-test-token');
    localStorage.setItem('auth_user', JSON.stringify(user));
  }, admin);

  await page.route('https://storage-upload.example.test/**', async (route) => {
    const request = route.request();
    const index = state.uploads.length - 1;
    if (request.method() !== 'PUT' || index < 0) {
      await route.fulfill({ status: 404 });
      return;
    }
    state.uploads[index].uploadedBytes = request.postDataBuffer() ?? Buffer.alloc(0);
    await route.fulfill({ status: 200 });
  });

  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.pathname.endsWith('/storage/uploads/request-url') && request.method() === 'POST') {
      const metadata = request.postDataJSON() as Omit<MediaUpload, 'uploadedBytes'>;
      state.uploads.push(metadata);
      const uploadIndex = state.uploads.length - 1;
      const id = `b19f112a-79cb-4f42-b07c-${String(uploadIndex + 1).padStart(12, '0')}`;
      await route.fulfill({
        json: {
          uploadURL: `https://storage-upload.example.test/signed/${id}`,
          objectPath: `/objects/uploads/${id}`,
          metadata,
        },
      });
      return;
    }

    if (url.pathname.endsWith('/content/page_content') && request.method() === 'GET') {
      await route.fulfill({ json: { key: 'page_content', value: state.pageContent } });
      return;
    }
    if (url.pathname.endsWith('/content/page_content') && request.method() === 'PUT') {
      const body = request.postDataJSON() as { value: Record<string, unknown> };
      state.pageContent = body.value;
      await route.fulfill({ json: { key: 'page_content', value: body.value } });
      return;
    }
    if (url.pathname.includes('/content/')) {
      const key = url.pathname.split('/').pop() ?? '';
      const values: Record<string, unknown> = {
        royal_standard: [],
        journey_steps: [],
        event_cta: { phone: '911234567890', backgroundImage: '' },
        products_hero: { backgroundImage: '' },
      };
      await route.fulfill({ json: { key, value: values[key] ?? {} } });
      return;
    }

    if (url.pathname.endsWith('/notification-sounds') && request.method() === 'GET') {
      await route.fulfill({
        json: [{
          role: 'admin',
          event: 'new_order',
          label: 'New order',
          audioUrl: state.savedSound?.audioUrl ?? '/audio/admin-new-order.mp3',
          enabled: true,
        }],
      });
      return;
    }
    if (url.pathname.endsWith('/notification-sounds/admin/new_order') && request.method() === 'PUT') {
      state.savedSound = request.postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        json: { role: 'admin', event: 'new_order', ...state.savedSound },
      });
      return;
    }
    if (url.pathname.includes('/storage/objects/uploads/')) {
      state.retrievedMedia.push(url.pathname);
      const isImage = state.uploads.some(
        (upload, index) => upload.contentType.startsWith('image/') &&
          url.pathname.endsWith(String(index + 1).padStart(12, '0')),
      );
      await route.fulfill({
        status: 200,
        contentType: isImage ? 'image/png' : 'audio/mpeg',
        body: isImage ? imageBytes : Buffer.from('ID3-media-regression'),
      });
      return;
    }

    if (url.pathname.includes('/notifications/')) {
      await route.fulfill({ json: [] });
      return;
    }
    await route.fulfill({ json: [] });
  });

  return state;
}

test('admin image and sound uploads use direct storage and retain the selected URLs', async ({ page }) => {
  const state = await installMediaMocks(page);
  await page.goto('/admin/settings');

  await expect(page.getByRole('heading', { name: 'Site Settings' })).toBeVisible();

  const imageChooserPromise = page.waitForEvent('filechooser');
  await page.getByTestId('button-upload-adminDashboardImage').click();
  const imageChooser = await imageChooserPromise;
  await imageChooser.setFiles({
    name: 'admin-dashboard.png',
    mimeType: 'image/png',
    buffer: imageBytes,
  });

  await expect.poll(() => state.uploads.length).toBe(1);
  await expect.poll(() => state.pageContent.adminDashboardImage).toBe(
    `/api/storage/objects/uploads/b19f112a-79cb-4f42-b07c-000000000001`,
  );
  expect(state.uploads[0]).toMatchObject({
    name: 'admin-dashboard.png',
    contentType: 'image/png',
    size: imageBytes.length,
  });
  expect(state.uploads[0].uploadedBytes).toEqual(imageBytes);
  await expect.poll(() => state.retrievedMedia.length).toBeGreaterThan(0);

  const soundChooserPromise = page.waitForEvent('filechooser');
  await page.getByTestId('button-upload-admin.new_order').click();
  const soundChooser = await soundChooserPromise;
  await soundChooser.setFiles({
    name: 'new-order.mp3',
    mimeType: 'audio/mpeg',
    buffer: Buffer.from('ID3-sound-regression'),
  });

  await expect.poll(() => state.uploads.length).toBe(2);
  const expectedSoundUrl = '/api/storage/objects/uploads/b19f112a-79cb-4f42-b07c-000000000002';
  await expect.poll(() => state.savedSound?.audioUrl).toBe(expectedSoundUrl);
  expect(state.uploads[1]).toMatchObject({
    name: 'new-order.mp3',
    contentType: 'audio/mpeg',
    size: Buffer.byteLength('ID3-sound-regression'),
  });
  expect(state.uploads[1].uploadedBytes).toEqual(Buffer.from('ID3-sound-regression'));
  expect(state.savedSound).toMatchObject({ audioUrl: expectedSoundUrl, enabled: true });
  await expect(page.getByTestId('row-sound-admin.new_order')).toContainText('Custom sound set');
});
