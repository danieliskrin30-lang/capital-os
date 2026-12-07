import { expect, test } from '@playwright/test';

async function demo(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.getByRole('button',{ name:'Демо',exact:true }).click();
  await expect(page.locator('.hero-amount')).toHaveText(/724\s910 ₸/);
}

test('shows exact forecast minimum, money axes and interactive event detail', async ({ page }) => {
  await demo(page);
  await page.goto('/#forecast');
  await expect(page.getByText('Минимум:', { exact:false })).toBeVisible();
  await expect(page.getByText('Дни с событиями')).toBeVisible();
  const chart = page.getByRole('img', { name:'График прогнозного остатка' });
  await expect(chart.locator('svg text').filter({ hasText:'₸' }).first()).toBeVisible();
  await expect(chart.locator('.recharts-reference-dot-dot')).toHaveCount(3);
  const mark = chart.locator('.recharts-reference-dot-dot').first();
  await mark.hover({ force:true });
  await expect(chart.locator('.chart-tooltip')).toContainText('Обязательство');
  await expect(chart.locator('.chart-tooltip')).toContainText(/70\s000 ₸/);
});

test('distinguishes budget states and calendar events in text as well as color', async ({ page }) => {
  await demo(page);
  await page.goto('/#budgets');
  await expect(page.getByText('Лимит достигнут')).toBeVisible();
  await expect(page.getByText(/Превышение · 4\s000 ₸/)).toBeVisible();
  await page.getByRole('button', { name:/Питание/ }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Лимит').fill('26000');
  await sheet.getByRole('button',{ name:'Сохранить' }).click();
  await expect(page.getByText(/Близко к лимиту/)).toBeVisible();
  await page.goto('/#planning');
  await expect(page.getByRole('button',{ name:/16 дек.*Обязательство/ })).toBeVisible();
  await expect(page.getByRole('button',{ name:/Обязательство.*−70\s000 ₸/ })).toBeVisible();
  await expect(page.getByRole('button',{ name:/Поступление.*\+200\s000 ₸/ })).toBeVisible();
});

test('stores goal covers locally and supports themes, upload, and removal', async ({ page }) => {
  await demo(page);
  await page.goto('/#goals');
  await expect(page.locator('.goal-percent')).toHaveText('21,6%');
  await expect(page.locator('.goal-cover')).toHaveAttribute('src',/alpine-dawn\.webp/);
  await page.getByRole('button',{ name:'Обложка',exact:true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Оформление').selectOption('local');
  await sheet.getByLabel('Изображение с устройства').setInputFiles('public/alpine-dawn.webp');
  await sheet.getByRole('button',{ name:'Сохранить' }).click();
  await expect(page.locator('.goal-cover')).toHaveAttribute('src',/^data:image\/webp;base64,/);
  await page.getByRole('button',{ name:/Демо · выйти/ }).click();
  await expect(page.getByRole('button',{ name:'Первый счёт' })).toBeVisible();
  await demo(page);
  await page.goto('/#goals');
  await expect(page.locator('.goal-cover')).toHaveAttribute('src',/^data:image\/webp;base64,/);
  await page.getByRole('button',{ name:'Обложка',exact:true }).click();
  await sheet.getByLabel('Оформление').selectOption('');
  await sheet.getByRole('button',{ name:'Сохранить' }).click();
  await expect(page.locator('.goal-cover')).toHaveCount(0);
});

test('preserves fixed navigation, safe-area padding and a scrollable sheet in reduced motion', async ({page}) => {
  await page.goto('/');
  const navigation = page.locator('.mobile-nav');
  await page.evaluate(() => document.documentElement.style.setProperty('--tg-safe-area-inset-bottom','26px'));
  await expect(navigation).toHaveCSS('position','fixed');
  await expect(navigation).toHaveCSS('padding-bottom','32px');
  const checks = await navigation.getByRole('button').evaluateAll(nodes => nodes.map(node => {
    const { width,height } = node.getBoundingClientRect();
    return width >= 44 && height >= 44;
  }));
  expect(checks.every(Boolean)).toBe(true);
  await page.emulateMedia({ reducedMotion:'reduce' });
  await page.getByRole('button',{ name:'Первый счёт' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.locator('.sheet')).toHaveCSS('animation-name','none');
  await page.setViewportSize({ width:402,height:450 });
  const bounds = await sheet.boundingBox();
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(450);
  await expect(sheet.getByLabel('Название счёта')).toHaveCSS('font-size','16px');
  await sheet.getByLabel('Название счёта').fill('Проверка уменьшенного viewport');
  await sheet.getByRole('button',{ name:'Сохранить' }).click();
  await expect(sheet).toHaveCount(0);
  await page.setViewportSize({ width:360,height:780 });
  await page.goto('/#planning');
  await expect(page.locator('.calendar button').first()).toBeVisible();
  expect(await page.locator('.calendar button').first().evaluate(button => button.getBoundingClientRect().width)).toBeGreaterThanOrEqual(44);
});
