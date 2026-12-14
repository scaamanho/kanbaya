const { test, expect } = require('@playwright/test');
const { fixture, seed } = require('./fixtures');

function boards(count) {
  const data = fixture(4);
  while (data.boards.length < count) {
    const n = data.boards.length;
    const board = structuredClone(data.boards[0]);
    board.id = `board${n}`;
    board.name = `Tablero ${n}`;
    data.boards.push(board);
  }
  return data;
}

async function openFromMenu(page, name) {
  await page.getByRole('button', { name: 'Boards ▾' }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
  await expect(page.locator('.board-title')).toHaveValue(name);
}

test('switching or closing boards opens the next board in board view', async ({ page }) => {
  await seed(page, boards(2));
  for (const view of ['Calendar', 'Timeline']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await openFromMenu(page, 'Tablero 1');
    await expect(page.getByRole('button', { name: 'Board', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.lists')).toBeVisible();
    await page.getByRole('button', { name: view, exact: true }).click();
    await page.getByRole('button', { name: 'Close Tablero 1 tab' }).click();
    await expect(page.locator('.board-title')).toHaveValue('Tablero 0');
    await expect(page.locator('.lists')).toBeVisible();
  }
});

test('tabs share the top bar between Create and storage at desktop and mobile widths', async ({ page }) => {
  await seed(page, boards(3));
  await openFromMenu(page, 'Tablero 1');
  for (const install of [false, true]) {
    await page.evaluate(available => {
      window.kanbayaInstallAvailable = available;
      window.dispatchEvent(new Event('kanbaya-install-change'));
    }, install);
    for (const width of [1280, 701, 700, 521, 520, 441, 440, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const layout = await page.locator('.topbar').evaluate(header => {
        const elements = [...header.children].map(element => {
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, center: (rect.top + rect.bottom) / 2 };
        });
        const create = header.querySelector('[data-act="new-board"]').getBoundingClientRect();
        const tabs = header.querySelector('.board-tabs').getBoundingClientRect();
        const storage = header.querySelector('.storage-meter').getBoundingClientRect();
        return { elements, createRight: create.right, tabsLeft: tabs.left, tabsRight: tabs.right, storageLeft: storage.left };
      });
      expect(layout.tabsLeft).toBeGreaterThanOrEqual(layout.createRight);
      expect(layout.tabsRight).toBeLessThanOrEqual(layout.storageLeft);
      for (let i = 0; i < layout.elements.length; i++) {
        const item = layout.elements[i];
        expect(Math.abs(item.center - layout.elements[0].center), `width=${width}, install=${install}, layout=${JSON.stringify(layout)}`).toBeLessThanOrEqual(1);
        expect(item.right).toBeLessThanOrEqual(width);
        if (i) expect(item.left).toBeGreaterThanOrEqual(layout.elements[i - 1].right);
      }
      await expect(page.getByRole('button', { name: 'Show open boards' })).toHaveCount(0);
    }
  }
});

test('mobile top bar controls retain usable targets without overlapping', async ({ page }) => {
  await seed(page, boards(2));
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const install of [false, true]) {
      await page.evaluate(available => {
        window.kanbayaInstallAvailable = available;
        window.dispatchEvent(new Event('kanbaya-install-change'));
      }, install);
      const controls = await page.locator('.topbar > button, .board-tab .icon-btn').evaluateAll(elements =>
        elements.filter(element => element.getClientRects().length).map(element => {
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, width: rect.width, height: rect.height };
        })
      );
      for (const control of controls) {
        expect(control.width).toBeGreaterThanOrEqual(24);
        expect(control.height).toBeGreaterThanOrEqual(40);
        expect(control.left).toBeGreaterThanOrEqual(0);
        expect(control.right).toBeLessThanOrEqual(width);
      }
    }
  }
});

test('open tabs persist, switch without duplicates and close without deleting boards', async ({ page }) => {
  await seed(page, boards(3));
  const tabs = page.getByRole('navigation', { name: 'Open boards' });
  await expect(tabs.getByRole('link', { name: 'Tablero 0' })).toHaveAttribute('aria-current', 'page');
  await openFromMenu(page, 'Tablero 1');
  await openFromMenu(page, 'Tablero 2');
  await tabs.getByRole('link', { name: 'Tablero 1' }).click();
  await expect(page.locator('.board-title')).toHaveValue('Tablero 1');
  await openFromMenu(page, 'Tablero 1');
  await expect(tabs.locator('.board-tab')).toHaveCount(3);

  await page.reload();
  await expect(tabs.locator('.board-tab')).toHaveCount(3);
  await expect(tabs.getByRole('link', { name: 'Tablero 1' })).toHaveAttribute('aria-current', 'page');
  const secondWindow = await page.context().newPage();
  await secondWindow.goto('/app/#/');
  await expect(secondWindow.getByRole('navigation', { name: 'Open boards' }).locator('.board-tab')).toHaveCount(3);
  await secondWindow.close();
  await tabs.getByRole('button', { name: 'Close Tablero 1 tab' }).click();
  await expect(page.locator('.board-title')).toHaveValue('Tablero 2');
  await tabs.getByRole('button', { name: 'Close Tablero 2 tab' }).click();
  await expect(page.locator('.board-title')).toHaveValue('Tablero 0');
  await tabs.getByRole('button', { name: 'Close Tablero 0 tab' }).click();
  await expect(page.getByRole('heading', { name: 'Your boards' })).toBeVisible();
  await expect(tabs).toHaveCount(0);
  await page.reload();
  await expect(tabs).toHaveCount(0);
  await openFromMenu(page, 'Tablero 1');
  await expect(tabs.locator('.board-tab')).toHaveCount(1);
});

test('tab titles follow renames and an inactive tab can be closed from home', async ({ page }) => {
  await seed(page, boards(2));
  await openFromMenu(page, 'Tablero 1');
  const name = 'Board <special> & renamed';
  await page.getByLabel('Board name').fill(name);
  await page.getByLabel('Board name').blur();
  const tabs = page.getByRole('navigation', { name: 'Open boards' });
  await expect(tabs.getByRole('link', { name, exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your boards' })).toBeVisible();
  await tabs.getByRole('button', { name: `Close ${name} tab` }).click();
  await expect(tabs.locator('.board-tab')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Your boards' })).toBeVisible();
  await page.reload();
  await expect(tabs.locator('.board-tab')).toHaveCount(1);
  await openFromMenu(page, name);
});

test('creating a board opens its tab and scrolls it into view', async ({ page }) => {
  await seed(page, boards(8));
  await page.setViewportSize({ width: 320, height: 800 });
  for (let i = 1; i < 8; i++) await openFromMenu(page, `Tablero ${i}`);
  await page.getByRole('button', { name: '＋ Create' }).click();
  await page.locator('.nb-name').fill('New project');
  await page.locator('[data-act="create-board"]').click();
  const active = page.locator('.board-tab.active');
  await expect(active.getByRole('link')).toHaveText('New project');
  await expect.poll(() => active.evaluate(el => {
    const item = el.getBoundingClientRect(), container = el.parentElement.getBoundingClientRect();
    return item.left >= container.left - 1 && item.right <= container.right + 1;
  })).toBe(true);
  await page.reload();
  await expect(page.locator('.board-tab.active a')).toHaveText('New project');
});

test('removes a tab when its board is deleted in another browser tab', async ({ page }) => {
  await seed(page, boards(2));
  await openFromMenu(page, 'Tablero 1');
  await page.locator('.board-tab a[href="#/b/board0"]').click();
  await expect(page.locator('.board-title')).toHaveValue('Tablero 0');
  const other = await page.context().newPage();
  await other.goto('/app/#/b/board1');
  await expect(other.locator('.board-title')).toHaveValue('Tablero 1');
  await expect(page.locator('[data-act="close-board-tab"][data-id="board1"]')).toHaveCount(1);
  await other.locator('[data-act="board-menu"]').click();
  await other.getByRole('button', { name: '🗑 Delete board' }).click();
  await other.getByRole('dialog').filter({ hasText: 'Delete the board' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('[data-act="close-board-tab"][data-id="board1"]')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('[data-act="close-board-tab"][data-id="board1"]')).toHaveCount(0);
  await other.close();
});

test('closing or navigating away protects description drafts', async ({ page }) => {
  await seed(page, boards(2));
  await openFromMenu(page, 'Tablero 1');
  await page.locator('.card').filter({ hasText: 'Tarea 1' }).click();
  await page.getByRole('button', { name: 'Edit description' }).click();
  await page.getByRole('textbox', { name: 'Description', exact: true }).fill('Unsaved draft');

  await page.locator('[data-act="close-board-tab"][data-id="board1"]').dispatchEvent('click');
  const confirmation = page.getByRole('dialog').filter({ hasText: 'Discard unsaved description changes?' });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('Unsaved draft');
  await expect(page.locator('[data-act="close-board-tab"][data-id="board1"]')).toHaveCount(1);
  await expect(page).toHaveURL(/#\/b\/board1$/);

  await page.evaluate(() => { location.hash = '#/b/board0'; });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/#\/b\/board1$/);
  await expect(page.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('Unsaved draft');
  await page.locator('[data-act="close-board-tab"][data-id="board1"]').dispatchEvent('click');
  await confirmation.getByRole('button', { name: 'Discard' }).click();
  await expect(page.locator('.board-title')).toHaveValue('Tablero 0');
  await expect(page.locator('[data-act="close-board-tab"][data-id="board1"]')).toHaveCount(0);
});

test('desktop arrows reach hidden tabs and update when overflow changes', async ({ page }) => {
  await seed(page, boards(12));
  const tabs = page.getByRole('navigation', { name: 'Open boards' });
  const left = tabs.getByRole('button', { name: 'Scroll open boards left' });
  const right = tabs.getByRole('button', { name: 'Scroll open boards right' });
  await expect(left).toBeHidden();
  await expect(right).toBeHidden();
  for (let i = 1; i < 12; i++) await openFromMenu(page, `Tablero ${i}`);
  await expect(left).toBeVisible();
  await expect(right).toBeDisabled();
  await page.setViewportSize({ width: 2000, height: 800 });
  await expect(left).toBeHidden();
  await expect(right).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(left).toBeVisible();
  for (let i = 0; i < 20 && await left.isEnabled(); i++) await left.click();
  await expect(left).toBeDisabled();
  await expect(tabs.getByRole('link', { name: 'Tablero 0' })).toBeInViewport();
  await tabs.getByRole('button', { name: 'Close Tablero 0 tab' }).click();
  await expect(page.locator('.board-title')).toHaveValue('Tablero 11');
  await expect(tabs.getByRole('link', { name: 'Tablero 0' })).toHaveCount(0);
  for (let i = 0; i < 20 && await right.isEnabled(); i++) await right.click();
  await expect(right).toBeDisabled();
  await expect(tabs.getByRole('link', { name: 'Tablero 11' })).toBeInViewport();
  await openFromMenu(page, 'Tablero 1');
  await expect(tabs.getByRole('link', { name: 'Tablero 1', exact: true })).toBeInViewport();
  await openFromMenu(page, 'Tablero 11');
  await page.locator('[data-act="board-menu"]').click();
  await page.getByRole('button', { name: '🗑 Delete board' }).click();
  const confirmation = page.getByRole('dialog').filter({ hasText: 'Delete the board' });
  await confirmation.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('heading', { name: 'Your boards' })).toBeVisible();
  await expect(tabs.getByRole('link', { name: 'Tablero 11' })).toHaveCount(0);
  await page.reload();
  await expect(tabs.locator('.board-tab')).toHaveCount(10);
});

test('touch scrolling reaches and closes hidden tabs without opening them', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:' + (process.env.KANBAYA_TEST_PORT || 8765),
    viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    await seed(page, boards(8));
    for (let i = 1; i < 8; i++) await openFromMenu(page, `Tablero ${i}`);
    const strip = page.locator('.board-tabs-scroll');
    await expect(page.getByRole('button', { name: 'Scroll open boards left' })).toBeHidden();
    const before = await strip.evaluate(el => el.scrollLeft);
    expect(before).toBeGreaterThan(0);
    const client = await context.newCDPSession(page);
    const box = await strip.boundingBox();
    const y = box.y + box.height / 2;
    for (let attempt = 0; attempt < 30 && await strip.evaluate(el => el.scrollLeft) > 0; attempt++) {
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 4, y }] });
      for (let step = 1; step <= 5; step++) {
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + 4 + (box.width - 8) * step / 5, y }] });
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(100);
    }
    expect(await strip.evaluate(el => el.scrollLeft)).toBeLessThan(before);
    await expect.poll(() => strip.evaluate(el => el.scrollLeft)).toBe(0);
    await page.getByRole('button', { name: 'Close Tablero 0 tab' }).click();
    await expect(page.locator('.board-title')).toHaveValue('Tablero 7');
    await expect(page.locator('.board-tab a[href="#/b/board0"]')).toHaveCount(0);
    await openFromMenu(page, 'Tablero 0');
    await expect(page.locator('.board-tab.active a')).toHaveText('Tablero 0');
  } finally {
    await context.close();
  }
});
