const { test, expect } = require('@playwright/test');

test('landing exposes consistent search and sharing metadata in the initial HTML', async ({ request, page }) => {
  const response = await request.get('/project/');
  expect(response.status()).toBe(200);
  const html = await response.text();
  const metadata = await page.evaluate(source => {
    const doc = new DOMParser().parseFromString(source, 'text/html');
    const content = selector => doc.querySelector(selector)?.getAttribute('content');
    return {
      canonicals: [...doc.querySelectorAll('link[rel="canonical"]')].map(link => link.getAttribute('href')),
      title: doc.title,
      description: content('meta[name="description"]'),
      socialTitle: content('meta[property="og:title"]'),
      socialDescription: content('meta[property="og:description"]'),
      socialUrl: content('meta[property="og:url"]'),
      socialImage: content('meta[property="og:image"]'),
      card: content('meta[name="twitter:card"]')
    };
  }, html);
  expect(metadata.canonicals).toHaveLength(1);
  const url = metadata.canonicals[0];
  expect(new URL(url).protocol).toBe('https:');
  expect(metadata.title).toMatch(/Kanbaya.*Kanban/i);
  expect(metadata.description).toMatch(/Kanban/i);
  expect(metadata.socialTitle).toBe(metadata.title);
  expect(metadata.socialDescription).toBe(metadata.description);
  expect(metadata.socialUrl).toBe(url);
  expect(metadata.card).toBe('summary_large_image');
  const image = new URL(metadata.socialImage);
  expect(image.origin).toBe(new URL(url).origin);
  expect(image.pathname.startsWith(new URL(url).pathname)).toBe(true);
  expect((await request.get(`/project/${image.pathname.slice(new URL(url).pathname.length)}`)).status()).toBe(200);
});

for (const width of [1280, 390, 320]) {
  test(`product page works at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/project/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Less noise.More progress.');
    await expect(page.getByRole('link', { name: /Get started with Kanbaya/ })).toHaveAttribute('href', 'app/');
    for (const image of await page.locator('main img').all()) {
      await image.scrollIntoViewIfNeeded();
      await expect.poll(() => image.evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);
      const ratioError = await image.evaluate(el => Math.abs(el.clientWidth / el.clientHeight - el.naturalWidth / el.naturalHeight));
      expect(ratioError).toBeLessThan(0.03);
    }

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.getByRole('link', { name: /Get started with Kanbaya/ }).click();
    await expect(page).toHaveURL(/\/project\/app\/$/);
    await expect(page.getByRole('heading', { name: 'Your boards' })).toBeVisible();
  });
}

test('mobile navigation remains visible and links to the page sections', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/project/');
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  for (const [name, id] of [['Features', 'funciones'], ['How it works', 'como-funciona'], ['Your data', 'tus-datos']]) {
    const link = navigation.getByRole('link', { name });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', `#${id}`);
  }
  await navigation.getByRole('link', { name: 'Your data' }).click();
  await expect(page).toHaveURL(/#tus-datos$/);
  await expect(page.locator('#tus-datos')).toBeInViewport();
});

test('secondary landing labels remain legible against their surfaces', async ({ page }) => {
  await page.goto('/project/');
  for (const [label, surface] of [['.product-caption', '.product-frame'], ['.feature-index', '.feature-card']]) {
    const contrast = await page.locator(label).first().evaluate((element, surfaceSelector) => {
      const luminance = color => {
        const channels = color.match(/\d+/g).slice(0, 3).map(Number).map(value => {
          value /= 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
      };
      const text = luminance(getComputedStyle(element).color);
      const background = luminance(getComputedStyle(element.closest(surfaceSelector)).backgroundColor);
      return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
    }, surface);
    expect(contrast, label).toBeGreaterThanOrEqual(4.5);
  }
});

for (const width of [1280, 390]) {
  test(`full screenshots open and close at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/project/');
    const links = page.locator('[data-screenshot]');
    await expect(links).toHaveCount(7);
    await expect(links.locator('img[src="assets/board_timeline.png"]')).toHaveCount(1);
    await expect(links.locator('img[src="assets/board_menu.png"]')).toHaveCount(1);

    for (const [index, link] of (await links.all()).entries()) {
      const source = await link.getAttribute('href');
      const description = await link.locator('img').getAttribute('alt');
      if (index === 0) {
        await link.focus();
        await page.keyboard.press('Enter');
      } else {
        await link.click();
      }
      const viewer = page.getByRole('dialog', { name: description });
      await expect(viewer).toBeVisible();
      const image = viewer.getByRole('img', { name: description });
      await expect(image).toHaveAttribute('src', new RegExp(`${source.replace('.', '\\.')}$`));
      await expect.poll(() => image.evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);
      const bounds = await image.boundingBox();
      expect(bounds.width).toBeLessThanOrEqual(width);
      expect(bounds.height).toBeLessThanOrEqual(800);
      const ratioError = await image.evaluate(el => Math.abs(el.clientWidth / el.clientHeight - el.naturalWidth / el.naturalHeight));
      expect(ratioError).toBeLessThan(0.03);
      await page.keyboard.press('Escape');
      await expect(viewer).not.toBeVisible();
      await expect(link).toBeFocused();
    }

    await links.last().click();
    const viewer = page.getByRole('dialog');
    await viewer.getByRole('button', { name: 'Close image viewer' }).click();
    await expect(viewer).not.toBeVisible();
    await expect(links.last()).toBeFocused();
  });
}

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  for (const { width, base } of [{ width: 1280, base: '/' }, { width: 390, base: '/project/' }, { width: 320, base: '/project/' }]) {
    test(`public information pages work at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const { title, file } of [{ title: 'Privacy Policy', file: 'privacy.html' }, { title: 'Terms of Service', file: 'terms.html' }]) {
        await page.goto(base);
        await page.getByRole('contentinfo').getByRole('link', { name: title, exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`${base}info/${file.replace('.', '\\.')}$`));
        await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        for (const image of await page.locator('img').all()) {
          await expect.poll(() => image.evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);
        }
        const links = await page.locator('a[href]').evaluateAll(elements => [...new Set(elements.map(el => el.href).filter(href => new URL(href).origin === location.origin && !href.includes('#')))]);
        for (const link of links) expect((await page.request.get(link)).status(), link).toBe(200);
        await page.getByRole('contentinfo').getByRole('link', { name: 'Home', exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`${base}$`));
      }
    });
  }

  test('screenshot links still open the full image', async ({ page }) => {
    await page.goto('/project/');
    await page.getByRole('link', { name: /View full screenshot: Board statistics/ }).click();
    await expect(page).toHaveURL(/\/project\/assets\/board_statistics\.png$/);
  });
});

test('install link opens the app with an installation banner and browser instructions', async ({ page }) => {
  await page.goto('/project/');
  await page.getByRole('link', { name: 'Install Kanbaya' }).click();
  await expect(page).toHaveURL(/\/project\/app\/\?install=1$/);
  await expect(page.getByRole('heading', { name: 'Your boards' })).toBeVisible();
  const banner = page.getByRole('region', { name: 'Install Kanbaya' });
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(banner).toContainText('Add to Home Screen');
  await banner.getByRole('button', { name: 'Dismiss install banner' }).click();
  await expect(banner).not.toBeVisible();
  await page.goto('/project/app/');
  await expect(banner).not.toBeVisible();
});

test('the app install banner invokes an available browser prompt', async ({ page }) => {
  await page.goto('/project/app/?install=1');
  await expect(page.getByRole('heading', { name: 'Your boards' })).toBeVisible();
  await page.evaluate(() => {
    window.installCalls = 0;
    const event = new Event('beforeinstallprompt', { cancelable: true });
    event.prompt = async () => { window.installCalls++; return { outcome: 'accepted' }; };
    window.dispatchEvent(event);
  });
  const banner = page.getByRole('region', { name: 'Install Kanbaya' });
  await expect(page.getByRole('button', { name: '⬇ Install' })).toBeVisible();
  await banner.getByRole('button', { name: 'Install', exact: true }).click();
  expect(await page.evaluate(() => window.installCalls)).toBe(1);
  await expect(banner).not.toBeVisible();
  await expect(page.getByRole('button', { name: '⬇ Install' })).toHaveCount(0);
});

test('captures an install prompt before the app scripts finish loading', async ({ page }) => {
  await page.addInitScript(() => {
    const append = Element.prototype.append;
    Element.prototype.append = function (...nodes) {
      if (this === document.head && nodes.some(node => node instanceof HTMLScriptElement && node.src.includes('/scripts/app.js'))) {
        const event = new Event('beforeinstallprompt', { cancelable: true });
        event.prompt = async () => ({ outcome: 'dismissed' });
        window.dispatchEvent(event);
      }
      return append.apply(this, nodes);
    };
  });
  await page.goto('/project/app/');
  await expect(page.getByRole('heading', { name: 'Your boards' })).toBeVisible();
  await expect(page.getByRole('button', { name: '⬇ Install' })).toBeVisible();
  await page.getByRole('button', { name: '⬇ Install' }).click();
  await expect(page.getByRole('button', { name: '⬇ Install' })).toHaveCount(0);
});
