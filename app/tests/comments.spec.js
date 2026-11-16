const { test, expect } = require('@playwright/test');
const { fixture, seed } = require('./fixtures');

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
