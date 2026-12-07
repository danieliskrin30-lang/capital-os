import { useState } from 'react';
import { BookOpen, CircleCheck, FlaskConical } from 'lucide-react';
import { advice,parseKzt as parseMoney } from '../index.js';
import { lessons,practice,simulate,simulatorLabels } from '../core/academy.js';
import type { Simulator } from '../core/academy.js';
import { money,shortDate } from '../local/data.js';
import { Field,Form,LinkButton,Meter,Row,Section,Title,option,value } from './kit.js';
import type { Context } from './kit.js';

function Laboratory() {
  const [kind,setKind]=useState<Simulator>('compound');
  const [calculated,setResult]=useState<ReturnType<typeof simulate>>();
  const rate=kind==='compound'||kind==='inflation'||kind==='loan';
  const monthly=['compound','savings','budget','cushion','decision'].includes(kind);
  const initial=kind==='budget'?'Доход в месяц, ₸':kind==='loan'?'Сумма кредита, ₸':kind==='cushion'?'Уже в резерве, ₸':'Исходная сумма, ₸';
  return <Section title="Симуляторы">
    <Field title="Модель"><select name="model" aria-label="Модель" value={kind} onChange={e=>{setKind(e.target.value as Simulator);setResult(undefined);}}>
      {Object.entries(simulatorLabels).map(([key,label])=>option(key,label))}</select></Field>
    <Form key={kind} title={simulatorLabels[kind]} submit="Рассчитать" onSubmit={form=>{
      const amount=(name:string)=>BigInt(parseMoney(value(form,name)||'0'));
      const bp=Number(parseMoney(value(form,'rate')||'0'));
      setResult(simulate(kind,amount('initial'),amount('monthly'),bp,Number(value(form,'months')),amount('extra')));
    }}>
      <Field title={initial}><input name="initial" inputMode="decimal" placeholder="0"/></Field>
      {monthly&&<Field title={kind==='budget'||kind==='cushion'||kind==='decision'?'Расходы в месяц, ₸':'Пополнение в месяц, ₸'}><input name="monthly" inputMode="decimal" placeholder="0"/></Field>}
      {rate&&<Field title="Условная годовая ставка, %"><input name="rate" inputMode="decimal" placeholder="0"/></Field>}
      {['budget','decision'].includes(kind)&&<Field title="Разовая трата, ₸"><input name="extra" inputMode="decimal" placeholder="0"/></Field>}
      <Field title="Срок, месяцев"><input name="months" type="number" min={1} max={600} defaultValue={12} required/></Field>
    </Form>
    {calculated&&<div className="inset" role="status"><strong>Итог {money(calculated.amount)}</strong>
      {calculated.delta!==undefined&&<p>{kind==='loan'?'Переплата':kind==='cushion'?'Не хватает':'Начислено'} {money(calculated.delta)}</p>}
      {calculated.payment!==undefined&&<p>Расчётный ежемесячный платёж {money(calculated.payment)}</p>}
      <p className="muted">{calculated.assumption}</p></div>}
  </Section>;
}

export function Academy({ctx}:{ctx:Context}){
  const [selected,select]=useState<string>(lessons[0]!.id);
  const [feedback,showFeedback]=useState<{text:string;correct:boolean}>();
  const learner=ctx.data.academy??{consent:false,progress:[]};
  const completed=learner.progress.filter(item=>item.passed).length;
  const lesson=lessons.find(item=>item.id===selected)!;
  const due=learner.progress.filter(item=>item.reviewOn<=ctx.data.asOf);
  const choose=(id:string)=>{select(id);showFeedback(undefined);};
  let suggested:string|undefined;
  if(learner.consent){
    const findings=advice(ctx.data);
    const options=[['budget:','budget'],['cushion','cushion'],['available','save'],['gap','flow']] as const;
    suggested=options.find(([prefix])=>findings.some(r=>r.id.startsWith(prefix)))?.[1];
    if(!suggested&&ctx.data.ledger.liabilities.length)suggested='debt';
  }
  return <><Title label="Академия капитала" detail="20 уроков, упражнения и расчётные симуляторы"/>
    <div className="content-grid"><Section title="Мой прогресс">
      <p><strong>{completed} из {lessons.length} уроков завершено</strong></p>
      <Meter label="Прогресс обучения" value={completed*100/lessons.length}/>
      {due.length>0&&<LinkButton onClick={()=>choose(due[0]!.lessonId)}>Повторить · {due.length}</LinkButton>}
      <label className="check"><input type="checkbox" checked={learner.consent} onChange={async e=>{
        const consent=e.target.checked;
        try {await ctx.mutate(data=>({...data,academy:{progress:data.academy?.progress??[],consent}}));}
        catch(error){ctx.notify(error instanceof Error?error.message:'Настройку не удалось сохранить');}
      }}/>Разрешаю использовать данные учёта для подбора уроков</label>
      {suggested&&<Row icon={FlaskConical} title={'Подходит сейчас · '+lessons.find(l=>l.id===suggested)?.title}
        detail="Подсказка по показателям учёта" onClick={()=>choose(suggested!)}/>}
      <Field title="Выбрать урок"><select value={selected} onChange={e=>choose(e.target.value)}>
        {lessons.map((l,i)=>option(l.id,(learner.progress.some(p=>p.lessonId===l.id&&p.passed)?'✓ ':'')+(i+1)+'. '+l.title))}</select></Field>
    </Section>
    <Section title={lesson.title}>
      <p><strong>{lesson.definition}</strong></p><p>{lesson.explanation}</p>
      <div className="inset"><strong>Пример</strong><p>{lesson.example}</p></div>
      <div className="inset"><strong>Аналогия</strong><p>{lesson.analogy}</p></div>
      <div className="inset"><strong>Упражнение</strong><p>{lesson.exercise}</p></div>
      <Form key={lesson.id} title={lesson.question} submit="Проверить ответ" onSubmit={async form=>{
        if(!form.has('answer'))throw new Error('Выбери ответ.');
        const answer=Number(value(form,'answer'));
        await ctx.mutate(data=>{
          const old=data.academy?.progress??[];
          return {...data,academy:{consent:data.academy?.consent??false,progress:[
            ...old.filter(p=>p.lessonId!==lesson.id),{lessonId:lesson.id,...practice(lesson,answer,old.find(p=>p.lessonId===lesson.id),data.asOf)}]}};
        });
        showFeedback({text:lesson.feedback[answer]!,correct:answer===lesson.correct});
      }}>{lesson.choices.map((choice,i)=><label className="check" key={choice}><input name="answer" type="radio" value={i} required/>{choice}</label>)}</Form>
      {feedback&&<div className={feedback.correct?'inset green-text':'alert danger'} role="status">{feedback.text}</div>}
      {learner.progress.find(p=>p.lessonId===lesson.id)?.reviewOn&&<p className="muted">Повторение {shortDate(learner.progress.find(p=>p.lessonId===lesson.id)!.reviewOn)}</p>}
      <Row icon={feedback?.correct?CircleCheck:BookOpen} title="Краткий итог" detail={lesson.recap}/>
    </Section><Laboratory/></div></>;
}
