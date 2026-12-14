const { test, expect } = require('@playwright/test');
const { fixture, seed } = require('./fixtures');

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: null,
        register: async () => ({ update: async () => {}, waiting: null, addEventListener() {} }),
        addEventListener() {}
      }
    });
  });
});

test('task comments render Markdown and do not execute embedded HTML', async ({ page }) => {
  await seed(page, fixture(4));
  await page.locator('.card').filter({ hasText: 'Tarea 0' }).click();

  await page.getByLabel('New comment', { exact: true }).fill('**Bold text**\n\n- First item\n- Second item\n\n<script>window.commentPwned = true</script>');
  await page.getByRole('button', { name: 'Add comment', exact: true }).click();

  const comment = page.locator('.comment').last();
  await expect(comment.locator('strong')).toHaveText('Bold text');
  await expect(comment.locator('ul li')).toHaveText(['First item', 'Second item']);
  await expect(comment.locator('script')).toHaveCount(0);
  expect(await page.evaluate(() => window.commentPwned)).toBeUndefined();
});

test('comment Markdown is discoverable, safely rendered and preserved after reload', async ({ page }) => {
  const data = fixture(4);
  const markdown = '**Saved** [safe](https://example.com) [unsafe](javascript:alert(1))\n\n<img src=x onerror=alert(1)>';
  data.boards[0].lists[0].cards[0].comments[0].text = markdown;
  await seed(page, data);
  await page.locator('.card').filter({ hasText: 'Tarea 0' }).click();
  await expect(page.getByLabel('New comment')).toHaveAccessibleDescription(/Markdown supported/);
  const comment = page.locator('.comment').first();
  await expect(comment.locator('strong')).toHaveText('Saved');
  await expect(comment.getByRole('link', { name: 'safe' })).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(comment.getByRole('link', { name: 'unsafe' })).toHaveCount(0);
  await expect(comment.locator('img')).toHaveCount(0);
  await expect(comment).toContainText('<img src=x onerror=alert(1)>');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.reload();
  await page.locator('.card').filter({ hasText: 'Tarea 0' }).click();
  await expect(page.locator('.comment strong')).toHaveText('Saved');
  expect(await page.evaluate(async () => {
    const store = new KanbayaStore();
    try { return (await store.db.cardDetails.get(['board0', 'card0'])).comments[0].text; }
    finally { store.db.close(); }
  })).toBe(markdown);
});

test('duplicating a card preserves comment image references with the copied attachment', async ({ page }) => {
  await seed(page, fixture(4));
  await page.locator('.card').filter({ hasText: 'Tarea 0' }).click();
  const image = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  await page.getByLabel('Add attachments from device').setInputFiles({
    name: 'comment.png', mimeType: 'image/png', buffer: Buffer.from(image)
  });
  const attachment = page.locator('.image-attachment img');
  await expect(attachment).toHaveCount(1);
  const originalId = await attachment.getAttribute('data-image-id');
  const markdown = `![Inline](attachment:${originalId})\n\n![Reference][photo]\n\n[photo]: <attachment:${originalId}>`;
  await page.getByLabel('New comment').fill(markdown);
  await page.getByRole('button', { name: 'Add comment', exact: true }).click();
  await expect(page.locator('.comment').last().locator('img')).toHaveCount(2);
  await page.locator('[data-act="dup-card"]').click();
  await page.locator('.card').filter({ hasText: 'Tarea 0 (copy)' }).click();
  const copiedId = await page.locator('.image-attachment img').getAttribute('data-image-id');
  expect(copiedId).not.toBe(originalId);
  const images = page.locator('.comment').last().locator('img');
  await expect(images).toHaveCount(2);
  await expect(images.first()).toHaveAttribute('data-image-id', copiedId);
  await expect(images.last()).toHaveAttribute('data-image-id', copiedId);
});

test('import remaps comment image references when an attachment ID belongs to another card', async ({ page }) => {
  await seed(page, fixture(4));
  await page.locator('.card').filter({ hasText: 'Tarea 0' }).click();
  const image = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  await page.getByLabel('Add attachments from device').setInputFiles({
    name: 'comment.png', mimeType: 'image/png', buffer: Buffer.from(image)
  });
  const originalId = await page.locator('.image-attachment img').getAttribute('data-image-id');
  await page.getByLabel('New comment').fill(`![Image](attachment:${originalId})`);
  await page.getByRole('button', { name: 'Add comment', exact: true }).click();
  await expect(page.locator('.comment').last().locator('img')).toHaveCount(1);
  const backup = await page.evaluate(async () => {
    const store = new KanbayaStore();
    try {
      const backup = await store.exportBackup(['board0']);
      return [...new Uint8Array(await backup.blob.arrayBuffer())];
    } finally { store.db.close(); }
  });
  await page.getByLabel('Card title').fill('Edited locally');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.evaluate(async id => {
    const store = new KanbayaStore();
    try { await store.db.images.update(id, { boardId: 'board1', cardId: 'card1' }); }
    finally { store.db.close(); }
  }, originalId);
  await page.locator('#import-file').setInputFiles({
    name: 'comments.kanbaya', mimeType: 'application/octet-stream', buffer: Buffer.from(backup)
  });
  await page.getByRole('dialog', { name: 'Conflicts in Tablero 0' }).getByRole('button', { name: 'Use backup version' }).click();
  await expect(page.locator('.toast')).toContainText('imported');
  await page.locator('.card').filter({ hasText: 'Tarea 0' }).click();
  const copiedId = await page.locator('.image-attachment img').getAttribute('data-image-id');
  expect(copiedId).not.toBe(originalId);
  await expect(page.locator('.comment').last().locator('img')).toHaveAttribute('data-image-id', copiedId);
});
