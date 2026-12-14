const { test, expect } = require('@playwright/test');
const { fixture, seed } = require('./fixtures');

async function storeCall(page, fn) {
  return page.evaluate(async source => {
    const store = new KanbayaStore();
    try { await store.db.open(); return await new Function('store', `return (${source})(store)`)(store); }
    finally { store.db.close(); }
  }, fn.toString());
}

test('timer links to a card and synchronizes its controls across tabs', async ({ page, context }) => {
  await seed(page, fixture(8));
  await page.locator('.card[data-id="card0"]').click();
  await page.getByRole('button', { name: 'Focus with Pomodoro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pomodoro' });
  await expect(dialog).toContainText('Card: Tarea 0');
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(dialog).toContainText('Focus · running');
  const other = await context.newPage();
  await other.goto('/app/#/b/board0');
  await other.getByRole('button', { name: 'Open Pomodoro timer' }).click();
  await expect(other.getByRole('dialog', { name: 'Pomodoro' })).toContainText('Focus · running');
  await other.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(dialog).toContainText('Focus · paused');
  await page.reload();
  await page.getByRole('button', { name: 'Open Pomodoro timer' }).click();
  await expect(page.getByRole('dialog', { name: 'Pomodoro' })).toContainText('Focus · paused');
});

test('completion is recorded once and waits for the next phase', async ({ page }) => {
  await seed(page, fixture(8));
  await expect(page.locator('.card[data-id="card0"]')).toBeVisible();
  const result = await storeCall(page, async store => {
    await store.changePomodoro('link', { boardId: 'board0', id: 'card0' });
    await store.changePomodoro('start');
    const saved = await store.db.settings.get('pomodoro');
    saved.value.deadline = Date.now() - 1;
    await store.db.settings.put(saved);
    const first = await store.changePomodoro('tick');
    const second = await store.changePomodoro('tick');
    const history = await store.db.pomodoroHistory.toArray();
    const next = await store.changePomodoro('start');
    return { first, second, history, next };
  });
  expect(result.first.completed).toBe(true);
  expect(result.second.completed).toBe(false);
  expect(result.first.timer.status).toBe('complete');
  expect(result.history).toHaveLength(1);
  expect(result.history[0]).toMatchObject({ boardId: 'board0', cardId: 'card0', duration: 25 });
  expect(result.next.timer).toMatchObject({ phase: 'short', status: 'running' });
});

test('simultaneous completion checks create one history entry', async ({ page }) => {
  await seed(page, fixture(8));
  await expect(page.locator('.card[data-id="card0"]')).toBeVisible();
  const result = await storeCall(page, async () => {
    const store = new KanbayaStore('pomodoro-race-test');
    const other = new KanbayaStore('pomodoro-race-test');
    try {
      await store.db.open();
      await other.db.open();
      await store.changePomodoro('start');
      const saved = await store.db.settings.get('pomodoro');
      saved.value.deadline = Date.now() - 1;
      await store.db.settings.put(saved);
      const results = await Promise.all([store.changePomodoro('tick'), other.changePomodoro('tick')]);
      return { completions: results.filter(item => item.completed).length, count: await store.db.pomodoroHistory.count() };
    } finally { other.db.close(); await store.db.delete(); }
  });
  expect(result).toEqual({ completions: 1, count: 1 });
});

for (const notificationRoute of ['service worker', 'direct']) {
  test(`a completed phase shows an in-app notice and a ${notificationRoute} notification`, async ({ page }) => {
    await seed(page, fixture(8));
    await page.getByRole('button', { name: 'Open Pomodoro timer' }).click();
    await page.evaluate(async route => {
      window.pomodoroNotifications = [];
      if (route === 'service worker') {
        await navigator.serviceWorker.ready;
        Object.defineProperty(Notification, 'permission', { configurable: true, value: 'granted' });
        ServiceWorkerRegistration.prototype.showNotification = async (title, options) => {
          window.pomodoroNotifications.push({ title, body: options.body });
        };
      } else {
        navigator.serviceWorker.getRegistration = async () => undefined;
        window.Notification = class {
          static permission = 'granted';
          constructor(title, options) { window.pomodoroNotifications.push({ title, body: options.body }); }
        };
      }
    }, notificationRoute);
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await storeCall(page, async store => {
      const saved = await store.db.settings.get('pomodoro');
      saved.value.deadline = Date.now() - 1;
      await store.db.settings.put(saved);
    });
    await expect(page.locator('.toast')).toContainText('work session complete');
    await expect.poll(() => page.evaluate(() => window.pomodoroNotifications)).toEqual([
      { title: 'Kanbaya Pomodoro', body: 'Session complete. Start the next phase when ready.' }
    ]);
  });
}

test('four completed focus sessions lead to a manual long break', async ({ page }) => {
  await seed(page, fixture(8));
  await expect(page.locator('.card[data-id="card0"]')).toBeVisible();
  const result = await storeCall(page, async store => {
    const finish = async () => {
      const saved = await store.db.settings.get('pomodoro');
      saved.value.deadline = Date.now() - 1;
      await store.db.settings.put(saved);
      return store.changePomodoro('tick');
    };
    await store.changePomodoro('configure', { work: 1, short: 2, long: 3 });
    for (let cycle = 0; cycle < 4; cycle++) {
      await store.changePomodoro('start');
      await finish();
      if (cycle < 3) { await store.changePomodoro('start'); await finish(); }
    }
    const waiting = await store.readPomodoro();
    const next = await store.changePomodoro('start');
    return { waiting, next: next.timer, count: await store.db.pomodoroHistory.count() };
  });
  expect(result.waiting).toMatchObject({ phase: 'work', status: 'complete', cycles: 4 });
  expect(result.next).toMatchObject({ phase: 'long', status: 'running', remaining: 180000 });
  expect(result.count).toBe(4);
});

test('timer settings remain accessible on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await seed(page, fixture(8));
  await page.getByRole('button', { name: 'Open Pomodoro timer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pomodoro' });
  await expect(dialog).toBeVisible();
  for (const [label, value] of [['Focus', '20'], ['Short break', '4'], ['Long break', '12']]) {
    await dialog.getByLabel(label, { exact: true }).fill(value);
  }
  await dialog.getByRole('button', { name: 'Save durations' }).click();
  await expect(dialog.locator('[data-pomodoro-clock]')).toHaveText('20:00');
  const size = await dialog.evaluate(el => ({ width: el.clientWidth, content: el.scrollWidth }));
  expect(size.content).toBeLessThanOrEqual(size.width);
});

test('timer panel keeps a long linked card and controls within narrow light and dark layouts', async ({ page }) => {
  const data = fixture(8);
  const title = 'LongCardTitle'.repeat(12);
  data.boards[0].lists[0].cards[0].title = title;
  await page.setViewportSize({ width: 320, height: 800 });
  await seed(page, data);
  await page.locator('.card[data-id="card0"]').click();
  await page.getByRole('button', { name: 'Focus with Pomodoro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pomodoro' });
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await expect(dialog.locator('.pomodoro-card')).toContainText(title);
    await expect(dialog.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
    const sizes = await dialog.evaluate(el => ({
      width: el.clientWidth,
      content: el.scrollWidth,
      cardWidth: el.querySelector('.pomodoro-card').clientWidth,
      cardContent: el.querySelector('.pomodoro-card').scrollWidth
    }));
    expect(sizes.content).toBeLessThanOrEqual(sizes.width);
    expect(sizes.cardContent).toBeLessThanOrEqual(sizes.cardWidth);
  }
});

test('timer guidance and duration labels remain legible in both themes', async ({ page }) => {
  await seed(page, fixture(8));
  await page.getByRole('button', { name: 'Open Pomodoro timer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pomodoro' });
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    for (const selector of ['.pomodoro-card .muted', '.pomodoro-section .muted', '.pomodoro-settings label']) {
      const style = await dialog.locator(selector).first().evaluate(element => {
        const luminance = color => {
          const channels = color.match(/\d+/g).slice(0, 3).map(Number).map(value => {
            value /= 255;
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
          });
          return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
        };
        const text = luminance(getComputedStyle(element).color);
        const background = luminance(getComputedStyle(element.closest('.pomodoro-modal')).backgroundColor);
        return { size: parseFloat(getComputedStyle(element).fontSize), contrast: (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05) };
      });
      expect(style.size, selector).toBeGreaterThanOrEqual(13);
      expect(style.contrast, selector).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test('deleting a linked card removes its timer and history and undo restores them paused', async ({ page }) => {
  await seed(page, fixture(8));
  await expect(page.locator('.card[data-id="card0"]')).toBeVisible();
  await storeCall(page, async store => {
    await store.changePomodoro('link', { boardId: 'board0', id: 'card0' });
    await store.changePomodoro('start');
    const saved = await store.db.settings.get('pomodoro');
    saved.value.deadline = Date.now() - 1;
    await store.db.settings.put(saved);
    await store.changePomodoro('tick');
    await store.changePomodoro('start');
  });
  await page.locator('.card[data-id="card0"]').click();
  await page.locator('[data-act="del-card"]').click();
  await page.locator('.app-dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  expect(await storeCall(page, async store => ({ timer: await store.db.settings.get('pomodoro'), count: await store.db.pomodoroHistory.count() })))
    .toEqual({ timer: undefined, count: 0 });
  await page.getByRole('button', { name: 'Undo' }).click();
  const restored = await storeCall(page, async store => ({ timer: await store.readPomodoro(), count: await store.db.pomodoroHistory.count() }));
  expect(restored.timer).toMatchObject({ status: 'paused', card: { boardId: 'board0', id: 'card0' } });
  expect(restored.timer.remaining).toBeGreaterThan(0);
  expect(restored.count).toBe(1);
});

test('full backups restore linked and unlinked sessions without duplicating them', async ({ page }) => {
  await seed(page, fixture(8));
  await expect(page.locator('.card[data-id="card0"]')).toBeVisible();
  const bytes = await storeCall(page, async store => {
    const now = Date.now();
    await store.db.pomodoroHistory.bulkAdd([
      { id: 'linked', startedAt: now - 1000, completedAt: now, duration: 25, boardId: 'board0', cardId: 'card0', cardTitle: 'Tarea 0' },
      { id: 'unlinked', startedAt: now - 1000, completedAt: now, duration: 25, boardId: null, cardId: null, cardTitle: null }
    ]);
    const single = await store.exportBackup(['board0'], false);
    const singleData = await store.parseBackup(single.blob);
    const all = await store.exportBackup(['board0', 'board1'], true);
    await store.db.pomodoroHistory.clear();
    return { single: singleData.data.pomodoroHistory, bytes: [...new Uint8Array(await all.blob.arrayBuffer())] };
  });
  expect(bytes.single.map(entry => entry.id)).toEqual(['linked']);
  const file = { name: 'pomodoro.kanbaya', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes.bytes) };
  for (let i = 0; i < 2; i++) {
    await page.locator('#import-file').setInputFiles(file);
    await expect.poll(() => storeCall(page, store => store.db.pomodoroHistory.count())).toBe(2);
    await expect(page.locator('.storage-error')).toHaveCount(0);
  }
});
