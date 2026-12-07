import {expect,test} from '@playwright/test';
import type {Page} from '@playwright/test';

async function demo(page:Page){
  await page.goto('/');
  await page.getByRole('button',{name:'Демо',exact:true}).click();
  await expect(page.locator('.hero-amount')).toHaveText(/724\s910 ₸/);
}
async function capture(page:Page,name:string){
  await page.evaluate(()=>document.fonts.ready);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
  if(process.env.CAPITAL_SCREENSHOTS==='1')await page.screenshot({path:'screenshots/v1-'+name+'.png',fullPage:true,animations:'disabled',style:'.mobile-nav { position:relative !important; inset:auto !important; } .main { padding-bottom:22px !important; }'});
}
test('uses an explicit model, leaves the balance unchanged, and exports a report',async({page})=>{
  await demo(page);
  await page.goto('/#strategy');
  await expect(page.getByRole('heading',{name:'Финансовая стратегия',exact:true})).toBeVisible();
  await page.getByLabel('Месячный доход, ₸').fill('60000');
  await page.getByLabel('Месячные расходы, ₸').fill('40000');
  await page.getByRole('button',{name:'Рассчитать',exact:true}).click();
  await expect(page.getByText('Капитал по сценарию')).toBeVisible();
  await expect(page.getByRole('img',{name:'График прогнозного остатка'})).toBeVisible();
  await capture(page,'strategy');
  await page.goto('/#home');
  await expect(page.locator('.hero-amount')).toHaveText(/724\s910 ₸/);
  await page.goto('/#reports');
  await page.getByRole('button',{name:'Квартал',exact:true}).click();
  const exported=page.waitForEvent('download');
  await page.getByRole('button',{name:'Скачать CSV'}).click();
  expect((await exported).suggestedFilename()).toMatch(/\.csv$/u);
  await capture(page,'reports');
});
test('adds a virtual recurring reminder without creating a journal operation',async({page})=>{
  await demo(page);
  await page.goto('/#planning');
  await page.getByRole('button',{name:'Событие',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'Напоминание',exact:true}).click();
  await dialog.getByLabel('Название').fill('Проверка регулярности');
  await dialog.getByLabel('Дата',{exact:true}).fill('2026-12-07');
  await dialog.getByLabel('Повторять',{exact:true}).selectOption('week');
  await dialog.getByRole('button',{name:'Сохранить'}).click();
  await expect(page.getByText('Регулярные правила')).toBeVisible();
  await expect(page.getByText('Проверка регулярности',{exact:true}).first()).toBeVisible();
  await capture(page,'planning');
  await page.goto('/#home');
  await expect(page.locator('.hero-amount')).toHaveText(/724\s910 ₸/);
  await page.goto('/#automation');
  await expect(page.getByText('Чтобы получать уведомления', {exact:false})).toBeVisible();
  await capture(page,'automation');
});
test('checks an answer, remembers progress and calculates a simulation',async({page})=>{
  await demo(page);
  await page.goto('/#academy');
  await expect(page.getByRole('heading',{name:'Академия капитала',exact:true})).toBeVisible();
  await page.getByRole('radio',{name:'Записать доходы и обязательства'}).check();
  await page.getByRole('button',{name:'Проверить ответ'}).click();
  await expect(page.getByText('1 из 20 уроков завершено')).toBeVisible();
  await expect(page.getByText('Верно. Учёт даёт исходные данные.')).toBeVisible();
  await page.getByLabel('Модель',{exact:true}).selectOption('savings');
  await page.getByLabel('Пополнение в месяц, ₸').fill('10000');
  await page.getByRole('button',{name:'Рассчитать'}).click();
  await expect(page.getByText(/Итог 120\s000 ₸/u)).toBeVisible();
  await capture(page,'academy');
  await page.getByRole('button',{name:'Демо · выйти',exact:true}).click();
  await page.getByRole('button',{name:'Демо',exact:true}).click();
  await page.goto('/#academy');
  await expect(page.getByText('1 из 20 уроков завершено')).toBeVisible();
});

function statementPdf(line:string) {
  const stream='BT /F1 12 Tf 30 780 Td ('+line+') Tj ET\n';
  const entries=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream'];
  let source='%PDF-1.4\n';
  const offsets=entries.map((entry,index)=>{const offset=source.length;source+=(index+1)+' 0 obj\n'+entry+'\nendobj\n';return offset;});
  const cross=source.length;
  source+='xref\n0 6\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('');
  source+='trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n'+cross+'\n%%EOF\n';
  return Buffer.from(source);
}
test('extracts a textual PDF locally and opens editable review without posting',async({page})=>{
  await demo(page);
  await page.goto('/#settings');
  const external:string[]=[];
  page.on('request',r=>{if(/^https?:\/\//u.test(r.url())&&!r.url().startsWith('http://127.0.0.1:4181/'))external.push(r.url());});
  await page.getByRole('button',{name:/Импорт Kaspi PDF/}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel('Файл PDF').setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:statementPdf('07.12.2026 +123,45 KZT Deposit')});
  await dialog.getByRole('button',{name:'Распознать строки'}).click();
  await expect(dialog.getByRole('heading',{name:'Исправление строк'})).toBeVisible();
  await expect(dialog.locator('input[name=amount0]')).toHaveValue('123,45');
  expect(external).toEqual([]);
  await capture(page,'bank-import');
  await page.keyboard.press('Escape');
  await page.goto('/#home');
  await expect(page.locator('.hero-amount')).toHaveText(/724\s910 ₸/);
});
