import { useState } from 'react';
import { ArchiveRestore, Database, Download, FlaskConical, FolderInput, LockKeyhole, Plus, Tags, UserRound } from 'lucide-react';
import { addDays, date, exportJournal, exportSnapshot, period, previewCsv, restoreSnapshot } from '../index.js';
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
      const rows = previewCsv(csv, ctx.data.ledger);
      ctx.show(<CsvPreview ctx={ctx} csv={csv} rows={rows}/>);
    }}>
    <Field title="Файл CSV"><input type="file" accept=".csv,text/csv" name="file" required/></Field>
  </Form>);
}
function CsvPreview({ ctx, csv, rows }: { ctx: Context; csv: string; rows: ReturnType<typeof previewCsv> }) {
  const [choices, select] = useState<Record<number, string>>({});
  return <Form title="Проверка строк CSV" text="Для импорта выберите классификацию. Пустой выбор пропускает строку. Возможные дубликаты требуют отдельного выбора."
    submit="Импортировать выбранные" onSubmit={async () => {
      const selected = Object.entries(choices).filter(([, classification]) => classification).map(([row, classification]) => ({ row: Number(row), classification }));
      if (!selected.length) throw new Error('Выберите хотя бы одну строку.');
      await ctx.mutate(data => commitCsv(data, csv, selected));
      ctx.close(); ctx.notify('Импорт завершён');
    }}>
    {rows.map(row => row.status === 'invalid' ? <p key={row.line} className="alert danger">Строка {row.line} · проверьте дату, сумму и идентификатор счёта</p> :
      <div key={row.line} className="inset"><strong>{row.description || 'Строка ' + row.line} · {money(row.amount)}</strong>
        <p className="muted">{shortDate(row.day)}{row.duplicate ? ' · возможный дубликат' : ''}</p>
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
        <Section title="Импорт и экспорт">
          <Row icon={Download} title="Экспорт истории JSON" detail="Все операции, версии и финансовые планы" onClick={() => safeDownload('capital-os-' + ctx.data.asOf + '.json', () => exportSnapshot(ctx.data))}/>
          <Row icon={Download} title="Экспорт журнала CSV" detail="Отчёт для электронных таблиц" onClick={() => safeDownload('capital-os-' + ctx.data.asOf + '.csv', () => exportJournal(ctx.data.ledger), 'text/csv;charset=utf-8')}/>
          <Row icon={FolderInput} title="Импорт CSV" detail="Предварительная проверка и выбор строк" onClick={() => csvForm(ctx)}/>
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
