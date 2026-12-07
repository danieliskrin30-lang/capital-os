import { useState } from 'react';
import { Bell, CalendarDays, ChartNoAxesCombined } from 'lucide-react';
import { addDays,defaultNotifications,monthlyDate,notificationTypes,report } from '../index.js';
import { csvCell } from '../core/bank.js';
import {money,shortDate} from '../local/data.js';
import { Field,Form,LinkButton,Row,Section,Title,download,option,value } from './kit.js';
import type {Context} from './kit.js';

const types:Record<(typeof notificationTypes)[number],string>={morning:'Утренняя сводка',evening:'Вечернее напоминание',bill:'Предстоящие платежи',
  budget:'Превышение бюджета',gap:'Кассовый разрыв',income:'Ожидаемые доходы',goal:'Достижение цели',weekly:'Еженедельный отчёт',monthly:'Ежемесячный отчёт'};
export function NotificationSettings({ctx}:{ctx:Context}){
  const preferences=ctx.data.automation?.notifications??defaultNotifications;
  const cloud=Boolean(ctx.workspace.cloud)&&!ctx.demo;
  return <><Title label="Автоматизация" detail="Telegram-уведомления и быстрый ввод"/>
    <div className="content-grid">
      <Section title="Уведомления">
        {!cloud?<p>Чтобы получать уведомления, войди в облачное пространство через Telegram.</p>:
        <Form title="Расписание · Asia/Almaty" onSubmit={async form=>{
          const [hour,minute]=value(form,'clock').split(':').map(Number);
          await ctx.mutate(data=>({...data,automation:{...data.automation,notifications:{
            enabled:form.has('enabled'),includeAmounts:form.has('amounts'),hour:hour!,minute:minute!,
            eveningHour:Number(value(form,'evening')),leadDays:Number(value(form,'lead')),
            frequency:value(form,'frequency')==='weekdays'?'weekdays':'daily',
            kinds:notificationTypes.filter(k=>form.has(k))}}}));
          ctx.notify('Расписание сохранено');
        }}>
          <label className="check"><input type="checkbox" name="enabled" defaultChecked={preferences.enabled}/>Включить уведомления в боте</label>
          <Field title="Время утренней проверки"><input required type="time" name="clock" defaultValue={String(preferences.hour).padStart(2,'0')+':'+String(preferences.minute).padStart(2,'0')}/></Field>
          <Field title="Час вечернего напоминания"><input required type="number" min={0} max={23} name="evening" defaultValue={preferences.eveningHour??20}/></Field>
          <Field title="Частота утренней и вечерней сводок"><select name="frequency" defaultValue={preferences.frequency??'daily'}>{option('daily','Каждый день')}{option('weekdays','По будням')}</select></Field>
          <Field title="Напоминать за сколько дней"><input required type="number" min={0} max={14} name="lead" defaultValue={preferences.leadDays}/></Field>
          <p className="muted">Проверка идёт раз в 15 минут. Сводки отправляются по расписанию, предупреждения объединяются.</p>
          {notificationTypes.map(k=><label className="check" key={k}><input type="checkbox" name={k} defaultChecked={preferences.kinds.includes(k)}/>{types[k]}</label>)}
          <label className="check"><input type="checkbox" name="amounts" defaultChecked={preferences.includeAmounts}/>Разрешаю показывать суммы в Telegram</label>
        </Form>}
      </Section>
      <Section title="Быстрый ввод через бота">
        <p>Примеры: «Продукты 4090», «Кофе 1200», «Доход 200000 зарплата». Бот покажет черновик, а запись появится после подтверждения.</p>
        {cloud&&<Form title="Счёт для операций в боте" onSubmit={async form=>{
          await ctx.mutate(data=>({...data,automation:{...data.automation,botAccount:value(form,'account')||undefined}}));
          ctx.notify('Счёт для бота сохранён');
        }}><Field title="Счёт"><select name="account" defaultValue={ctx.data.automation?.botAccount??''}>{option('','Автоматически, если счёт один')}
          {ctx.data.ledger.accounts.filter(a=>a.liquid&&!a.archived).map(a=>option(a.id,a.name))}</select></Field></Form>}
        <LinkButton onClick={()=>ctx.go('settings')}>Настройки и данные</LinkButton>
      </Section>
    </div>
  </>;
}

export function Reports({ctx}:{ctx:Context}){
  const asOf=ctx.data.asOf;
  const [range,setRange]=useState({start:addDays(asOf,-6),end:addDays(asOf,1)});
  const totals=report(ctx.data,range);
  const first=asOf.slice(0,7)+'-01';
  const quarter=asOf.slice(0,4)+'-'+String(Math.floor((Number(asOf.slice(5,7))-1)/3)*3+1).padStart(2,'0')+'-01';
  const presets={week:addDays(asOf,-6),month:first,quarter,year:asOf.slice(0,4)+'-01-01'};
  const change=(id:string)=>setRange({start:presets[id as keyof typeof presets]??range.start,end:addDays(asOf,1)});
  const entries=[
    ['Доходы',totals.income],['Расходы',totals.expenses],['Чистый поток',totals.net],
    ['Изменение капитала',totals.capitalChange],['Изменение доходов',totals.incomeChange],['Изменение расходов',totals.expenseChange],
  ] as const;
  const category=(id?:string)=>ctx.data.ledger.categories.find(c=>c.id===id)?.name??'Общий бюджет';
  const file=()=>download('capital-os-отчёт.csv','\uFEFF'+[['Период',range.start+' — '+addDays(range.end,-1)],...entries.map(([label,n])=>[label,money(n)]),
    ...[...totals.categories].map(([id,n])=>['Категория '+category(id),money(n)]),
    ...totals.budgets.map(b=>['Бюджет '+category(b.budget.categoryId),money(b.planningActual)+' / '+money(b.effectiveLimit)]),
    ...totals.goals.map(g=>['Цель '+(ctx.data.funds.find(f=>f.id===g.fundId)?.name??g.id),money(g.backed)+' / '+money(g.target)])]
    .map(row=>row.map(csvCell).join(';')).join('\r\n'),'text/csv;charset=utf-8');
  return <><Title label="Финансовые отчёты" detail="Периоды, денежный поток и капитал" action={<button className="button secondary" onClick={file}>Скачать CSV</button>}/>
    <div className="content-grid"><Section title="Период">
      <div className="subnav">{Object.entries({week:'Неделя',month:'Месяц',quarter:'Квартал',year:'Год'}).map(([id,label])=><button key={id} onClick={()=>change(id)}>{label}</button>)}</div>
      <Form title="Произвольный период" submit="Обновить отчёт" onSubmit={form=>{
        const next={start:value(form,'start'),end:addDays(value(form,'end'),1)};report(ctx.data,next);setRange(next);
      }}><Field title="Начало"><input name="start" required type="date" defaultValue={range.start} key={range.start}/></Field>
        <Field title="Последний день"><input name="end" required type="date" max={asOf} defaultValue={addDays(range.end,-1)} key={range.end}/></Field></Form>
      <p>{shortDate(range.start)} — {shortDate(addDays(range.end,-1))}</p>
    </Section>
    <Section title="Итоги и сравнение">{entries.map(([label,n])=><Row key={label} icon={ChartNoAxesCombined} title={label} right={money(n)}/>)}
      <p className="muted">Сравнение с предыдущим периодом той же длины. По внесённым записям {totals.net>=0n?'доходы покрыли расходы.':'расходы превысили доходы.'}</p>
    </Section>
    <Section title="Структура расходов">{totals.categories.size?[...totals.categories].map(([id,n])=><Row key={id} icon={CalendarDays} title={category(id)} right={money(n)}/>):<p className="muted">В периоде нет расходов.</p>}</Section>
    <Section title="Бюджеты и цели">{totals.budgets.map((b,i)=><Row key={i} icon={CalendarDays} title={category(b.budget.categoryId)} detail={shortDate(b.range.start)}
      right={money(b.planningActual)+' / '+money(b.effectiveLimit)}/>)}
      {totals.goals.map(g=><Row key={g.id} icon={Bell} title={ctx.data.funds.find(f=>f.id===g.fundId)?.name??'Цель'} right={money(g.backed)+' / '+money(g.target)}/>)}
      {!totals.budgets.length&&!totals.goals.length&&<p className="muted">Бюджеты и цели пока не заданы.</p>}
    </Section></div>
  </>;
}
