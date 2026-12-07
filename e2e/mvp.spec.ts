import { test, expect } from '@playwright/test';

test('creates an account, previews a quick expense, persists it, edits and voids it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Первый счёт' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Название счёта').fill('Проверочная карта');
  await dialog.getByLabel('Начальный остаток').fill('20000');
  await dialog.getByRole('button',{name:'Сохранить'}).click();
  await expect(page.locator('.hero-amount')).toHaveText(/20\s000 ₸/);
  await page.locator('.mobile-nav').getByRole('button',{name:'Операции'}).click();
  await page.getByPlaceholder('Например, Продукты 4090').fill('Продукты 4090');
  await page.getByRole('button',{name:'Проверить быстрый расход'}).click();
  await expect(dialog.getByLabel('Сумма')).toHaveValue('4090');
  await dialog.getByLabel('Комментарий').fill('Магазин');
  await dialog.getByRole('button',{name:'Сохранить'}).click();
  await expect(page.getByRole('button',{name:/Магазин/})).toBeVisible();
  await page.reload();
  await page.getByRole('button',{name:/Магазин/}).click();
  await dialog.getByRole('button',{name:'Изменить'}).click();
  await dialog.getByLabel('Сумма').fill('3000');
  await dialog.getByRole('button',{name:'Сохранить'}).click();
  await page.getByRole('button',{name:/Магазин/}).click();
  await expect(dialog.getByText('Изменено')).toBeVisible();
  await dialog.getByRole('button',{name:'Удалить',exact:true}).click();
  await dialog.getByRole('button',{name:'Подтвердить удаление'}).click();
  await page.getByRole('button',{name:'Удалённые'}).click();
  await expect(page.getByRole('button',{name:/Магазин/})).toBeVisible();
  await page.locator('.mobile-nav').getByRole('button',{name:'Главная'}).click();
  await expect(page.locator('.hero-amount')).toHaveText(/20\s000 ₸/);
});

test('keeps demo data out of the personal profile and produces a downloadable export', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button',{name:'Первый счёт'})).toBeVisible();
  await page.getByRole('button',{name:'Демо',exact:true}).click();
  await expect(page.getByRole('button',{name:'Операция',exact:true})).toBeVisible();
  await page.goto('/#settings');
  // Fragment navigation keeps the current profile in the same document.
  await page.getByRole('heading',{name:'Настройки и данные'}).waitFor();
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:/Экспорт истории JSON/}).click();
  expect((await download).suggestedFilename()).toMatch(/^capital-os-.*\.json$/);
  await page.getByRole('button',{name:/Демо · выйти/}).click();
  await expect(page.getByRole('button',{name:'Первый счёт'})).toBeVisible();
});

const views = [
  ['home','Финансовый центр'],['operations','Операции'],['accounts','Счета и кошельки'],
  ['analytics','Аналитика'],['budgets','Бюджеты'],['forecast','Прогноз'],['capital','Капитал'],
  ['goals','Финансовые цели'],['planning','Планирование'],['settings','Настройки и данные'],
] as const;
test('renders all ten working sections at 402 × 874 with no horizontal overflow', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button',{name:'Демо',exact:true}).click();
  await expect(page.getByRole('button',{name:'Операция',exact:true})).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const [index, [route, heading]] of views.entries()) {
    await page.evaluate(value => { location.hash = value; },route);
    await expect(page.getByRole('heading',{name:heading,exact:true,level:1})).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
    expect(await page.evaluate(() => Array.from(document.querySelectorAll('main button')).filter(button => button.getBoundingClientRect().height < 43).map(button => button.textContent))).toEqual([]);
    await expect(page.locator('main [aria-busy=true]')).toHaveCount(0);
    if (process.env.CAPITAL_SCREENSHOTS === '1') await page.screenshot({
      path: 'screenshots/' + String(index + 1).padStart(2,'0') + '-' + route + '.png', fullPage: true, animations: 'disabled',
      style: 'body { position: relative } .mobile-nav { position: absolute }',
    });
  }
  await page.evaluate(() => { location.hash = 'analytics'; });
  await page.getByRole('button',{name:/Питание.*₸/}).click();
  await expect(page.locator('.inset').filter({hasText:'Потребление'})).toBeVisible();
  await page.evaluate(() => { location.hash = 'forecast'; });
  await page.getByRole('button',{name:'7 дн.',exact:true}).click();
  await expect(page.getByText('Через 7 дн.',{exact:false})).toBeVisible();
  expect(errors).toEqual([]);
});

test('adapts dashboard to desktop and a narrow mobile viewport', async ({ page }) => {
  await page.setViewportSize({width:1440,height:1000});
  await page.goto('/');
  await page.getByRole('button',{name:'Демо',exact:true}).click();
  await expect(page.locator('.desktop-nav')).toBeVisible();
  await expect(page.locator('.hero-amount')).toHaveText(/724\s910 ₸/);
  await expect(page.getByRole('img', { name:'График прогнозного остатка' })).toBeVisible();
  if (process.env.CAPITAL_SCREENSHOTS === '1') await page.screenshot({ path:'screenshots/11-desktop.png',fullPage:true,animations:'disabled' });
  await page.setViewportSize({width:360,height:780});
  await expect(page.locator('.mobile-nav')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('moves money between accounts, then imports and restores a history snapshot', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button',{ name:'Демо',exact:true }).click();
  const balance = await page.locator('.hero-amount').innerText();
  await page.goto('/#accounts');
  await page.getByRole('button',{ name:/Перевести между счетами/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Сумма').fill('3000');
  await dialog.getByLabel('Комментарий').fill('Проверка перевода');
  await dialog.getByRole('button',{name:'Сохранить'}).click();
  await expect(page.getByText('Операция сохранена')).toBeVisible();
  await page.goto('/#home');
  await expect(page.locator('.hero-amount')).toHaveText(balance);
  await page.goto('/#settings');
  const exported = page.waitForEvent('download');
  await page.getByRole('button',{name:/Экспорт истории JSON/}).click();
  const path = await (await exported).path();
  expect(path).not.toBeNull();
  await page.getByRole('button',{name:/Импорт CSV/}).click();
  const csv = 'date,direction,amount_kzt,account_id,description\n2026-12-07,income,2000,bank,Проверка импорта';
  await dialog.getByLabel('Файл CSV').setInputFiles({name:'sample.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
  await dialog.getByRole('button',{name:'Проверить файл'}).click();
  await dialog.getByLabel('Классификация строки 1').selectOption('gift');
  await dialog.getByRole('button',{name:'Импортировать выбранные'}).click();
  await expect(page.getByText('Импорт завершён', { exact:false })).toBeVisible();
  await page.goto('/#home');
  await expect(page.locator('.hero-amount')).toHaveText(/726\s910 ₸/);
  await page.goto('/#settings');
  await page.getByRole('button',{name:/Восстановить из JSON/}).click();
  await dialog.getByLabel('Файл',{exact:true}).setInputFiles({name:'restore.json',mimeType:'application/json',buffer:await (await import('node:fs/promises')).readFile(path!)});
  await dialog.getByLabel('Подтверждаю замену текущих данных').check();
  await dialog.getByRole('button',{name:'Заменить финансовые данные'}).click();
  await expect(page.getByText('Данные восстановлены')).toBeVisible();
  await page.goto('/#home');
  await expect(page.locator('.hero-amount')).toHaveText(balance);
});

test('settles part of an expected receipt and updates the dated versus undated forecast', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button',{name:'Демо',exact:true}).click();
  await expect(page.getByRole('button',{ name:/Демо · выйти/ })).toBeVisible();
  await page.goto('/#planning');
  await page.getByRole('button',{name:/Подарки.*30\s000/}).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button',{name:'Провести операцию'}).click();
  await dialog.getByLabel('Сумма').fill('5000');
  await dialog.getByRole('button',{name:'Сохранить'}).click();
  await expect(page.getByText('Операция проведена')).toBeVisible();
  await page.goto('/#forecast');
  await expect(page.getByText('Поступления без даты · отдельно').locator('..')).toHaveText(/25\s000 ₸/);
  await page.goto('/#home');
  await expect(page.locator('.hero-amount')).toHaveText(/729\s910 ₸/);
});

test('opens the mobile sheet without horizontal overflow and dismisses it with Escape', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button',{name:'Первый счёт'}).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Название счёта').fill('Счёт для проверки формы');
  expect(await dialog.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(402);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Первый счёт'})).toBeVisible();
});
