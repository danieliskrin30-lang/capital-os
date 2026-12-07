import { useState } from 'react';
import { CalendarDays as CalendarIcon, ArchiveRestore, Database, Download, FlaskConical, FolderInput, LockKeyhole, Plus, Tags, UserRound } from 'lucide-react';
import { addDays, date, exportJournal, exportSnapshot, period, previewCsv, restoreSnapshot } from '../index.js';
import { accountCsv,bankTable,kaspiRows,mapBankRows } from '../core/bank.js';
import type {BankRow} from '../core/bank.js';
import {suggestCategory} from '../core/automation.js';
import { commitCsv, incomeNames, money, shortDate, uid } from '../local/data.js';
import { decryptBackup, encryptBackup } from '../local/backup.js';
import { Field, Form, Row, Section, Title, download, fileText, option, value } from './kit.js';
import type { Context } from './kit.js';

function categoryForm(ctx: Context, id?: string) {
  const current = ctx.data.ledger.categories.find(row => row.id === id);
  ctx.show(<Form title={current ? 'Изменить категорию' : 'Новая категория'} onSubmit={async form => {
    const name = value(form,'name');
    if (!name) throw new Error('Введите название категории.');
    const item = { id: id ?? uid(), name, direction: current?.direction ?? 'expense' as const, archived: form.has('archived'), parentId: current?.parentId };
    await ctx.mutate(data => {
      if (data.ledger.categories.some(row => row.id !== id && row.name.toLocaleLowerCase('ru') === name.toLocaleLowerCase('ru') && row.direction === item.direction)) throw new Error('Категория с таким названием уже есть.');
      return { ...data, ledger: { ...data.ledger, categories: current ? data.ledger.categories.map(row => row.id === id ? item : row) : [...data.ledger.categories, item] } };
    }); ctx.close();
  }}>
    <Field title="Название"><input name="name" defaultValue={current?.name} required maxLength={60}/></Field>
    {current && <label className="check"><input type="checkbox" name="archived" defaultChecked={current.archived}/>Архивировать категорию</label>}
  </Form>);
}

function restoreForm(ctx: Context, encrypted: boolean) {
  ctx.show(<Form title={encrypted ? 'Восстановить из копии' : 'Импорт JSON'} submit="Заменить финансовые данные"
    text="При успешной проверке файл целиком заменит финансовые данные этого пространства. Имя профиля сохранится."
    onSubmit={async form => {
      const file = await fileText(form.get('file'));
      const data = encrypted ? await decryptBackup(file, String(form.get('password') ?? '')) : restoreSnapshot(file);
      await ctx.mutate(() => data, 'restore'); ctx.close(); ctx.notify('Данные восстановлены');
    }}>
    <Field title="Файл"><input name="file" type="file" required accept={encrypted ? '.capitalos' : '.json,application/json'}/></Field>
    {encrypted && <Field title="Пароль копии"><input name="password" type="password" required autoComplete="off"/></Field>}
    <label className="check"><input type="checkbox" required/>Подтверждаю замену текущих данных</label>
  </Form>);
}

function csvForm(ctx: Context) {
  ctx.show(<Form title="Импорт CSV" text="Формат столбцов: date,direction,amount_kzt,account_id,description. Идентификаторы доступны в экспорте журнала."
    submit="Проверить файл" onSubmit={async form => {
      const csv = await fileText(form.get('file'), 32_000_000);
      const table=bankTable(csv);
      if(table.header.join(',')==='date,direction,amount_kzt,account_id,description')ctx.show(<CsvPreview ctx={ctx} csv={csv} rows={previewCsv(csv,ctx.data.ledger)}/>);
      else ctx.show(<Mapping ctx={ctx} table={table}/>);
    }}>
    <Field title="Файл CSV"><input type="file" accept=".csv,text/csv" name="file" required/></Field>
  </Form>);
}
function Mapping({ctx,table}:{ctx:Context;table:ReturnType<typeof bankTable>}) {
  const columns=table.header.map((name,i)=>option(String(i),name));
  const pick=(label:string,name:string,required=false)=><Field title={label}><select name={name} required={required}>
    {option('',required?'Выбери колонку':'Без колонки')}{columns}</select></Field>;
  return <Form title="Соответствие колонок" submit="Показать строки" onSubmit={form=>{
    const col=(name:string)=>value(form,name)===''?undefined:Number(value(form,name));
    const rows=mapBankRows(table.rows,{day:col('day')!,amount:col('amount')!,direction:col('direction'),description:col('description')});
    ctx.show(<BankReview ctx={ctx} rows={rows}/>);
  }}><p className="muted">Если нет колонки типа операции, знак суммы задаёт направление. Суммы без знака нужно классифицировать вручную.</p>
    {pick('Дата','day',true)}{pick('Сумма','amount',true)}{pick('Направление','direction')}{pick('Описание','description')}
  </Form>;
}
function BankReview({ctx,rows}:{ctx:Context;rows:BankRow[]}) {
  return <Form title="Исправление строк" submit="Перейти к подтверждению" onSubmit={form=>{
    const selected=rows.flatMap((_row,i)=>form.has('include'+i)?[{day:value(form,'day'+i),amount:value(form,'amount'+i),
      direction:value(form,'direction'+i),description:value(form,'description'+i)}]:[]);
    if(!selected.length)throw new Error('Выбери строки для проверки.');
    const csv=accountCsv(selected,value(form,'account'));
    const preview=previewCsv(csv,ctx.data.ledger);
    if(preview.some(row=>row.status==='invalid'))throw new Error('Проверь дату, сумму, направление и счёт выбранных строк.');
    ctx.show(<CsvPreview ctx={ctx} csv={csv} rows={preview}/>);
  }}><Field title="Счёт выписки"><select name="account" required>{option('','Выбери счёт')}{ctx.data.ledger.accounts.filter(a=>!a.archived).map(a=>option(a.id,a.name))}</select></Field>
    {rows.map((row,i)=><div className="inset" key={i}><label className="check"><input type="checkbox" name={'include'+i} defaultChecked/>Строка {i+1}</label>
      <div className="form-grid">
        <Field title="Дата"><input name={'day'+i} defaultValue={row.day} placeholder="ГГГГ-ММ-ДД"/></Field>
        <Field title="Сумма"><input name={'amount'+i} defaultValue={row.amount} inputMode="decimal"/></Field>
        <Field title="Направление"><select name={'direction'+i} defaultValue={row.direction}>{option('','Уточни')}{option('expense','Расход')}{option('income','Доход')}</select></Field>
        <Field title="Описание"><input name={'description'+i} defaultValue={row.description} maxLength={200}/></Field>
      </div></div>)}</Form>;
}
function pdfForm(ctx:Context) {
  ctx.show(<Form title="Локальный импорт Kaspi PDF" submit="Распознать строки" onSubmit={async form=>{
    const file=form.get('file');
    if(!(file instanceof File)||!file.size)throw new Error('Выбери PDF-файл.');
    const {pdfLines}=await import('./pdf-text.js');
    ctx.show(<BankReview ctx={ctx} rows={kaspiRows(await pdfLines(file))}/>);
  }}><p>Текст извлекается на устройстве. Если подписи, даты или суммы неоднозначны, приложение предложит импортировать CSV.</p>
    <Field title="Файл PDF"><input name="file" type="file" accept="application/pdf,.pdf" required/></Field></Form>);
}
function CsvPreview({ ctx, csv, rows }: { ctx: Context; csv: string; rows: ReturnType<typeof previewCsv> }) {
  const [choices, select] = useState<Record<number, string>>({});
  return <Form title="Проверка строк CSV" text="Для импорта выберите классификацию. Пустой выбор пропускает строку. Возможные дубликаты требуют отдельного выбора."
    submit="Импортировать выбранные" onSubmit={async () => {
      const selected = Object.entries(choices).filter(([, classification]) => classification).map(([row, classification]) => ({ row: Number(row), classification }));
      if (!selected.length) throw new Error('Выберите хотя бы одну строку.');
      let added=0;
      await ctx.mutate(data => { const next=commitCsv(data,csv,selected);added=next.ledger.transactions.length-data.ledger.transactions.length;return next; });
      ctx.close(); ctx.notify('Импорт завершён · записано '+added+', пропущено '+(rows.length-added));
    }}>
    {rows.map(row => row.status === 'invalid' ? <p key={row.line} className="alert danger">Строка {row.line} · проверьте дату, сумму и идентификатор счёта</p> :
      <div key={row.line} className="inset"><strong>{row.description || 'Строка ' + row.line} · {money(row.amount)}</strong>
        <p className="muted">{shortDate(row.day)}{row.duplicate ? ' · возможный дубликат' : ''}</p>
        {row.direction==='expense'&&suggestCategory(row.description,ctx.data)&&<p className="muted">Предложение: {ctx.data.ledger.categories.find(c=>c.id===suggestCategory(row.description,ctx.data))?.name}</p>}
        <Field title={'Классификация строки ' + row.line}><select value={choices[row.line] ?? ''} onChange={event => select({ ...choices, [row.line]: event.target.value })}>{option('', 'Пропустить')}
          {row.direction === 'income' ? Object.entries(incomeNames).map(([id,label]) => option(id,label)) :
            ctx.data.ledger.categories.filter(item => !item.archived && item.direction === 'expense').map(item => option(item.id,item.name))}
        </select></Field></div>)}
  </Form>;
}

export function Settings({ ctx, switchProfile }: { ctx: Context; switchProfile: () => void }) {
  const safeDownload = (name: string, produce: () => string, mime?: string) => {
    try { download(name, produce(), mime); ctx.notify('Файл экспортирован'); }
    catch (error) { ctx.notify(error instanceof Error ? error.message : 'Не удалось экспортировать данные'); }
  };
  return <><Title label="Настройки и данные" detail="Профиль, категории и локальное хранение"/>
    <div className="content-grid">
      <div className="stack">
        <Section title="Профиль"><Row icon={UserRound} title={ctx.workspace.name || 'Имя профиля'} detail="Отображается на главной" onClick={() => ctx.show(<Form title="Имя профиля" onSubmit={async form => {
          const name = value(form,'name'); await ctx.save(work => ({ ...work, name })); ctx.close();
        }}><Field title="Имя"><input name="name" defaultValue={ctx.workspace.name} maxLength={36}/></Field></Form>)}/>
          <Row icon={Database} title="Валюта учёта" detail="Казахстанский тенге" right="KZT"/>
          <Row icon={Database} title="Покрытие истории" detail="Укажите период, за который все расходы внесены" onClick={() => ctx.show(<Form title="Покрытие истории" text="Это включает сравнение периодов и статистику прогноза. Дни без записей будут считаться днями без расходов." onSubmit={async form => {
            const start = date(value(form,'start'));
            const last = date(value(form,'last'));
            const historyPeriod = period({ start, end: addDays(last,1) });
            if (last > ctx.data.asOf) throw new Error('История завершается не позднее текущего дня.');
            await ctx.mutate(data => ({ ...data, historyCoverage: data.ledger.categories.filter(item => item.direction === 'expense' && !item.archived)
              .map(item => ({ categoryId: item.id, period: historyPeriod })) })); ctx.close(); ctx.notify('Покрытие истории сохранено');
          }}><Field title="Первый полный день"><input type="date" name="start" required defaultValue={ctx.data.historyCoverage[0]?.period.start}/></Field>
            <Field title="Последний полный день"><input type="date" name="last" required max={ctx.data.asOf} defaultValue={ctx.data.asOf}/></Field></Form>)}/>
          <Row icon={FlaskConical} title={ctx.demo ? 'Вернуться в личное пространство' : 'Открыть демо-режим'}
            detail={ctx.demo ? 'Ваши данные хранятся отдельно' : 'Посмотреть приложение на учебных данных'} onClick={switchProfile}/>
        </Section>
        <Section title="Категории расходов" aside={<button className="icon-button accent" aria-label="Добавить категорию" onClick={() => categoryForm(ctx)}><Plus size={19}/></button>}>
          {ctx.data.ledger.categories.filter(row => row.direction === 'expense').map(row => <Row key={row.id} icon={Tags} title={row.name}
            detail={row.archived ? 'Архивная' : undefined} onClick={() => categoryForm(ctx,row.id)}/>)}
        </Section>
      </div>
      <div className="stack">
        <Section title="Инструменты"><Row icon={Tags} title="Академия капитала" detail="Уроки, тесты и симуляторы" onClick={()=>ctx.go('academy')}/><Row icon={CalendarIcon} title="Telegram-автоматизация" onClick={()=>ctx.go('automation')}/><Row icon={Download} title="Финансовые отчёты" onClick={()=>ctx.go('reports')}/></Section>
        <Section title="Импорт и экспорт">
          <Row icon={Download} title="Экспорт истории JSON" detail="Все операции, версии и финансовые планы" onClick={() => safeDownload('capital-os-' + ctx.data.asOf + '.json', () => exportSnapshot(ctx.data))}/>
          <Row icon={Download} title="Экспорт журнала CSV" detail="Отчёт для электронных таблиц" onClick={() => safeDownload('capital-os-' + ctx.data.asOf + '.csv', () => exportJournal(ctx.data.ledger), 'text/csv;charset=utf-8')}/>
          <Row icon={FolderInput} title="Импорт CSV" detail="Предварительная проверка и выбор строк" onClick={() => csvForm(ctx)}/>
          <Row icon={FolderInput} title="Импорт Kaspi PDF" detail="Проверка текстового слоя на устройстве" onClick={()=>pdfForm(ctx)}/>
          <Row icon={ArchiveRestore} title="Восстановить из JSON" detail="Замена данных после проверки файла" onClick={() => restoreForm(ctx,false)}/>
        </Section>
        <Section title="Резервная копия">
          <Row icon={LockKeyhole} title="Создать зашифрованную копию" detail="Файл защищается вашим паролем" onClick={() => ctx.show(<Form title="Зашифрованная копия" submit="Скачать копию"
            text="Сохраните пароль отдельно. Он нужен для восстановления." onSubmit={async form => {
              const password = String(form.get('password') ?? '');
              if (password !== form.get('repeat')) throw new Error('Пароли не совпадают.');
              download('capital-os-' + ctx.data.asOf + '.capitalos', await encryptBackup(ctx.data,password), 'application/octet-stream');
              ctx.close(); ctx.notify('Резервная копия скачана');
            }}><Field title="Пароль"><input name="password" type="password" autoComplete="new-password" required minLength={8}/></Field>
            <Field title="Повторите пароль"><input name="repeat" type="password" autoComplete="new-password" required minLength={8}/></Field></Form>)}/>
          <Row icon={ArchiveRestore} title="Открыть зашифрованную копию" onClick={() => restoreForm(ctx,true)}/>
          <p className="muted">Данные хранятся в этом браузере. Сохраните копию перед очисткой данных сайта или переходом на другое устройство.</p>
        </Section>
      </div>
    </div>
  </>;
}
