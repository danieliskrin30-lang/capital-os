import { date } from './dates.js';
import { fail,parseKzt } from './money.js';
import { parseCsv } from './portability.js';

export interface BankRow {day:string;direction:string;amount:string;description:string}
export const csvCell=(s:string)=>'"'+s.replaceAll('"','""')+'"';
export function accountCsv(rows:readonly BankRow[],account:string) {
  return 'date,direction,amount_kzt,account_id,description\n'+rows.map(r=>[r.day,r.direction,r.amount,account,r.description].map(csvCell).join(',')).join('\n');
}
export function bankTable(text:string) {
  if(text.length>2_000_000) fail('Максимальный размер CSV — 2 МБ.');
  for(const delimiter of [',',';','\t']){
    try {
      const [header,...rows]=parseCsv(text,delimiter);
      if(header&&header.length>1&&rows.length>0){
        if(rows.length>500) fail('Импортируй не больше 500 строк за раз.');
        return {header,rows};
      }
    } catch(error){if(error instanceof Error&&error.message.includes('500'))throw error;}
  }
  return fail('Не удалось определить разделитель и заголовок CSV.');
}
export function bankDate(input:string) {
  const text=input.trim();
  const parts=/^(\d{2})[./](\d{2})[./](\d{4})$/u.exec(text);
  return date(parts?parts[3]+'-'+parts[2]+'-'+parts[1]:text);
}
export function mapBankRows(rows:readonly string[][],keys:{day:number;amount:number;direction?:number;description?:number}) {
  return rows.map(row=>{
    const source=row[keys.amount]?.trim()??'';
    const numeric=source.replace(/\s*(?:₸|KZT)$/iu,'').replace(/^−/u,'-');
    let day=row[keys.day]??'';
    let amount=numeric;
    try {day=bankDate(day);} catch { /* Editable preview preserves invalid input. */ }
    try {if(parseKzt(amount)<0n)amount=amount.slice(1);} catch { /* Editable preview preserves invalid input. */ }
    const way=keys.direction===undefined ? numeric.startsWith('-')?'expense':numeric.startsWith('+')?'income':'' :
      row[keys.direction]?.trim().toLocaleLowerCase('ru')??'';
    const direction=['income','приход','пополнение','доход','кредит'].includes(way)?'income':
      ['expense','расход','списание','покупка','дебет'].includes(way)?'expense':'';
    return {day,amount,direction,description:keys.description===undefined?'':row[keys.description]??''};
  });
}
export function kaspiRows(lines:readonly string[]) {
  const rows=lines.filter(line=>/^\s*\d{2}\.\d{2}\.\d{4}(?:\s|$)/u.test(line));
  if(!rows.length||rows.length>500) fail('Формат операций в PDF не распознан. Используй CSV.');
  return rows.map(line=>{
    const match=/^\s*(\d{2}\.\d{2}\.\d{4})\s+([+−-])\s*(\d[\d \u00a0]*[,.]\d{2})\s*(?:₸|KZT)\s+(.+?)\s*$/u.exec(line);
    if(!match) return fail('Не все строки PDF однозначно распознаны. Используй CSV.');
    return {day:bankDate(match[1]!),direction:match[2]==='+'?'income':'expense',amount:match[3]!.trim(),description:match[4]!};
  });
}
