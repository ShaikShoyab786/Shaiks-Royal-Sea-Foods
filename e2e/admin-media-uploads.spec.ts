import { expect, test, type Page, type Route } from '@playwright/test';

const admin = {
  id: 9001,
  email: 'admin-media@example.test',
  name: 'Media Test Admin',
  role: 'admin',
  createdAt: '2026-10-22T00:00:00.000Z',
};

const mediaId = 'b19f112a-79cb-4f42-b07b-678c2c58b511';
const previousImageUrl = '/api/storage/objects/uploads/previous-admin-dashboard.png';
const previousSoundUrl = '/api/storage/objects/uploads/previous-admin-new-order.mp3';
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

type MediaFailure = 'signed-url' | 'direct-upload' | 'image-save' | 'sound-save';

async function installMediaMocks(page: Page, failure?: MediaFailure) {
  const state = {
    uploads: [] as MediaUpload[],
    pageContent: { adminDashboardImage: previousImageUrl } as Record<string, unknown>,
    savedSound: { audioUrl: previousSoundUrl, enabled: true } as Record<string, unknown> | null,
    savedSounds: {
      'admin.new_order': { role: 'admin', event: 'new_order', audioUrl: previousSoundUrl, enabled: true },
      'customer.order_placed': { role: 'customer', event: 'order_placed', audioUrl: '/audio/order-placed.mp3', enabled: true },
      'executive.assignment_offer': { role: 'executive', event: 'assignment_offer', audioUrl: '/audio/executive-offer.mp3', enabled: true },
    } as Record<string, Record<string, unknown>>,
    retrievedMedia: [] as string[],
    attemptedPageContent: null as Record<string, unknown> | null,
    attemptedSound: null as Record<string, unknown> | null,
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
    if (failure === 'direct-upload') {
      await route.fulfill({ status: 500, body: 'Storage upload failed' });
      return;
    }
    await route.fulfill({ status: 200 });
  });

  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.pathname.endsWith('/storage/uploads/request-url') && request.method() === 'POST') {
      const metadata = request.postDataJSON() as Omit<MediaUpload, 'uploadedBytes'>;
      state.uploads.push(metadata);
      if (failure === 'signed-url') {
        await route.fulfill({ status: 503, json: { error: 'Could not get a secure upload URL' } });
        return;
      }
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
      state.attemptedPageContent = body.value;
      if (failure === 'image-save') {
        await route.fulfill({ status: 500, json: { error: 'Could not save page content' } });
        return;
      }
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
      await route.fulfill({ json: Object.values(state.savedSounds) });
      return;
    }
    const soundSetting = url.pathname.match(/\/notification-sounds\/(admin|customer|executive)\/([^/]+)$/);
    if (soundSetting && request.method() === 'PUT') {
      const [, role, event] = soundSetting;
      state.attemptedSound = request.postDataJSON() as Record<string, unknown>;
      if (failure === 'sound-save') {
        await route.fulfill({ status: 500, json: { error: 'Could not save this sound setting' } });
        return;
      }
      state.savedSound = state.attemptedSound;
      state.savedSounds[`${role}.${event}`] = {
        role,
        event,
        ...state.attemptedSound,
      };
      await route.fulfill({
        json: { role, event, ...state.savedSound },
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

async function openAdminDashboardSettings(page: Page) {
  await page.getByTestId('settings-card-admin-directory').click();
  await page.getByTestId('settings-card-admin-Dashboard').click();
}

async function openNotificationSettings(page: Page) {
  const notificationCard = page.getByTestId('settings-card-notifications');
  if (!(await notificationCard.isVisible())) await page.getByTestId('link-settings-root').click();
  await page.getByTestId('settings-card-notifications').click();
}

test('admin image and sound uploads use direct storage and retain the selected URLs', async ({ page }) => {
  const state = await installMediaMocks(page);
  await page.goto('/admin/settings');

  await expect(page.getByRole('heading', { name: 'Site Settings' })).toBeVisible();
  await openAdminDashboardSettings(page);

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

  await openNotificationSettings(page);
  const roleSounds = [
    { role: 'admin', event: 'new_order', name: 'new-order.mp3' },
    { role: 'customer', event: 'order_placed', name: 'customer-order-placed.mp3' },
    { role: 'executive', event: 'assignment_offer', name: 'executive-assignment.mp3' },
  ];
  for (const [index, sound] of roleSounds.entries()) {
    const bytes = Buffer.from(`ID3-${sound.role}-${sound.event}`);
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByTestId(`button-upload-${sound.role}.${sound.event}`).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({ name: sound.name, mimeType: 'audio/mpeg', buffer: bytes });

    const uploadIndex = index + 1;
    await expect.poll(() => state.uploads.length).toBe(uploadIndex + 1);
    const expectedSoundUrl = `/api/storage/objects/uploads/b19f112a-79cb-4f42-b07c-${String(uploadIndex + 1).padStart(12, '0')}`;
    await expect.poll(() => state.savedSounds[`${sound.role}.${sound.event}`]?.audioUrl).toBe(expectedSoundUrl);
    expect(state.uploads[uploadIndex]).toMatchObject({
      name: sound.name,
      contentType: 'audio/mpeg',
      size: bytes.length,
    });
    expect(state.uploads[uploadIndex].uploadedBytes).toEqual(bytes);
    expect(state.savedSounds[`${sound.role}.${sound.event}`]).toMatchObject({
      role: sound.role,
      event: sound.event,
      audioUrl: expectedSoundUrl,
      enabled: true,
    });
    await expect(page.getByTestId(`row-sound-${sound.role}.${sound.event}`)).toContainText('Custom sound set');
  }
});

async function chooseImageReplacement(page: Page, name = 'replacement.png') {
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByTestId('button-upload-adminDashboardImage').click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name, mimeType: 'image/png', buffer: imageBytes });
}

async function chooseSoundReplacement(page: Page) {
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByTestId('button-upload-admin.new_order').click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: 'replacement.mp3',
    mimeType: 'audio/mpeg',
    buffer: Buffer.from('ID3-replacement-sound'),
  });
}

async function expectUploadFailure(page: Page) {
  await expect(page.locator('[data-sonner-toast][data-type="error"]').first()).toBeVisible();
  await expect(page.locator('[data-sonner-toast][data-type="success"]')).toHaveCount(0);
}

test('settings directory keeps home, admin, and executive content separated by page', async ({ page }) => {
  await installMediaMocks(page);
  await page.goto('/admin/settings');

  await expect(page.getByTestId('settings-directory')).toBeVisible();
  await expect(page.getByTestId('settings-card-home')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Hero Banner Image' })).toHaveCount(0);

  await page.getByTestId('settings-card-home').click();
  await expect(page.getByTestId('settings-section-home-hero')).toBeVisible();
  await expect(page.getByText('Home Hero', { exact: true })).toHaveCount(1);
  await expect(page.getByTestId('input-content-homeTitleLine1')).toBeVisible();
  await expect(page.getByTestId('button-upload-homeHeroImage')).toBeVisible();
  await expect(page.getByTestId('input-content-productsTitle')).toHaveCount(0);
  await expect(page.getByTestId('settings-section-royal-standard-section')).toBeVisible();
  await expect(page.getByTestId('settings-section-journey-to-your-table')).toBeVisible();
  await expect(page.getByText('Home Products', { exact: true })).toHaveCount(1);

  await page.getByTestId('link-settings-root').click();
  await page.getByTestId('settings-card-admin-directory').click();
  await page.getByTestId('settings-card-admin-Dashboard').click();
  await expect(page.getByTestId('input-content-adminDashboardTitle')).toBeVisible();
  await expect(page.getByTestId('input-content-executivePortalTitle')).toHaveCount(0);

  await page.getByTestId('link-settings-root').click();
  await page.getByTestId('settings-card-executive-directory').click();
  await page.getByTestId('settings-card-executive-Dashboard').click();
  await expect(page.getByTestId('input-content-executivePortalTitle')).toBeVisible();
  await expect(page.getByTestId('input-content-adminDashboardTitle')).toHaveCount(0);
});

test('failed signed-URL request keeps the saved page image selected', async ({ page }) => {
  const state = await installMediaMocks(page, 'signed-url');
  await page.goto('/admin/settings');
  await expect(page.getByRole('heading', { name: 'Site Settings' })).toBeVisible();
  await openAdminDashboardSettings(page);

  await chooseImageReplacement(page);

  await expectUploadFailure(page);
  await expect(page.getByTestId('preview-content-adminDashboardImage')).toHaveAttribute('src', previousImageUrl);
  expect(state.pageContent.adminDashboardImage).toBe(previousImageUrl);
  expect(state.attemptedPageContent).toBeNull();
});

test('failed direct storage upload keeps the saved sound selected', async ({ page }) => {
  const state = await installMediaMocks(page, 'direct-upload');
  await page.goto('/admin/settings');
  await expect(page.getByRole('heading', { name: 'Site Settings' })).toBeVisible();
  await openNotificationSettings(page);

  await chooseSoundReplacement(page);

  await expectUploadFailure(page);
  await expect(page.getByTestId('row-sound-admin.new_order')).toContainText('Custom sound set');
  await expect(page.getByTestId('button-play-admin.new_order')).toBeVisible();
  expect(state.savedSound?.audioUrl).toBe(previousSoundUrl);
  expect(state.attemptedSound).toBeNull();
});

test('failed image settings save keeps the previous image selected and persisted', async ({ page }) => {
  const state = await installMediaMocks(page, 'image-save');
  await page.goto('/admin/settings');
  await expect(page.getByRole('heading', { name: 'Site Settings' })).toBeVisible();
  await openAdminDashboardSettings(page);

  await chooseImageReplacement(page);

  await expectUploadFailure(page);
  await expect(page.getByTestId('preview-content-adminDashboardImage')).toHaveAttribute('src', previousImageUrl);
  expect(state.attemptedPageContent?.adminDashboardImage).toMatch(/^\/api\/storage\/objects\/uploads\//);
  expect(state.attemptedPageContent?.adminDashboardImage).not.toBe(previousImageUrl);
  expect(state.pageContent.adminDashboardImage).toBe(previousImageUrl);
});

test('failed sound settings save keeps the previous sound selected and persisted', async ({ page }) => {
  const state = await installMediaMocks(page, 'sound-save');
  await page.goto('/admin/settings');
  await expect(page.getByRole('heading', { name: 'Site Settings' })).toBeVisible();
  await openNotificationSettings(page);

  await chooseSoundReplacement(page);

  await expectUploadFailure(page);
  await expect(page.getByTestId('row-sound-admin.new_order')).toContainText('Custom sound set');
  await expect(page.getByTestId('button-play-admin.new_order')).toBeVisible();
  expect(state.attemptedSound?.audioUrl).toMatch(/^\/api\/storage\/objects\/uploads\//);
  expect(state.attemptedSound?.audioUrl).not.toBe(previousSoundUrl);
  expect(state.savedSound?.audioUrl).toBe(previousSoundUrl);
});
