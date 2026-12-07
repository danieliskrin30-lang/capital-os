import { active, current, validateLedger } from './accounting.js';
import { validateBudgets } from './budgets.js';
import { capital } from './capital.js';
import { addDays, date } from './dates.js';
import type { LocalDate } from './dates.js';
import { applySettlements, eventStatus, occurrences } from './events.js';
import { validateExpensePlans } from './forecast.js';
import { validatePreferences } from './intelligence.js';
import type { Preferences } from './intelligence.js';
import { lessonIds } from './academy-ids.js';
import type { AcademyProgress } from './academy.js';
import { validateNotificationSettings } from './automation.js';
import type { NotificationSettings, RecurringEvent } from './automation.js';
import { fail, fromWire, parseKzt, positive } from './money.js';
import { incomeKinds } from './model.js';
import type { Budget, Contribution, FinancialEvent, Fund, Goal, HistoryCoverage, Ledger, RegularExpensePlan, Reserve, SettlementLink } from './model.js';

export interface FinancialSnapshot {
  asOf: LocalDate;
  ledger: Ledger;
  budgets: readonly Budget[];
  expensePlans: readonly RegularExpensePlan[];
  historyCoverage: readonly HistoryCoverage[];
  events: readonly FinancialEvent[];
  settlements: readonly SettlementLink[];
  reserves: readonly Reserve[];
  funds: readonly Fund[];
  goals: readonly Goal[];
  contributions: readonly Contribution[];
  preferences?: Preferences;
  recurring?: readonly RecurringEvent[];
  automation?: {notifications?:NotificationSettings;botAccount?:string};
  academy?: {consent:boolean;progress:readonly (AcademyProgress&{lessonId:string})[]};
  allocationReceipts?: readonly {transactionId:string}[];
}

type Shape = string | readonly [Shape] | { readonly [key: string]: Shape };
const amount = 'money';
const baseRecord = { id: 'text', name: 'text' };
const operation: Shape = {
  kind: 'text', date: 'text', amount, note: 'text?', accountId: 'text?', reason: 'text?',
  incomeKind: 'text?', sourceId: 'text?', categoryId: 'text?', essential: 'flag?', oneOff: 'flag?',
  scheduledEventId: 'text?', allocations: [{ date: 'text', amount }], coverageDays: 'integer?',
  payee: 'text?', toAccountId: 'text?', originalId: 'text?', liabilityId: 'text?',
};
const operationFields = {
  opening: ['accountId'],
  adjustment: ['accountId', 'reason'],
  income: ['accountId', 'incomeKind'],
  expense: ['accountId', 'categoryId'],
  transfer: ['accountId', 'toAccountId'],
  refund: ['accountId', 'originalId'],
  borrow: ['accountId', 'liabilityId'],
  repay: ['accountId', 'liabilityId'],
  opening_debt: ['liabilityId'],
} as const;

const eventTemplate = { kind:'text',amount,state:'text',salary:'flag?',required:'flag?',incomeKind:'text?',categoryId:'text?',accountId:'text?',title:'text?' } as const;
const snapshotShape: Shape = {
  asOf: 'text',
  preferences: {horizonDays:'integer',essentialMonthly:'money?',cushionMonths:'integer',cushionTarget:'money?',monthlySaving:'money?',priority:'text'},
  allocationReceipts: [{transactionId:'text'}],
  academy: {consent:'flag',progress:[{lessonId:'text',attempts:'integer',correct:'integer',passed:'flag',reviewOn:'text'}]},
  recurring: [{id:'text',name:'text',anchor:'text',end:'text?',interval:'integer',cadence:'text',template:eventTemplate}],
  automation: {botAccount:'text?',notifications:{enabled:'flag',includeAmounts:'flag',kinds:['text'],hour:'integer',minute:'integer',leadDays:'integer',eveningHour:'integer?',frequency:'text?'}},
  ledger: {
    version: 'integer',
    accounts: [{ ...baseRecord, openedOn: 'text', liquid: 'flag', kind: 'text?', archived: 'flag?' }],
    categories: [{ ...baseRecord, direction: 'text', parentId: 'text?', archived: 'flag?' }],
    liabilities: [{ ...baseRecord, openedOn: 'text' }],
    incomeSources: [{ ...baseRecord, kind: 'text' }],
    transactions: [{ id: 'text', revisions: [{ version: 'integer', recordedAt: 'text', operation, void: 'flag' }] }],
  },
  budgets: [{ id: 'text', categoryId: 'text?', cadence: 'text', start: 'text', end: 'text?', limit: amount, carry: 'flag' }],
  expensePlans: [{ categoryId: 'text', amountPerDay: amount, start: 'text', end: 'text?' }],
  historyCoverage: [{ categoryId: 'text', period: { start: 'text', end: 'text' } }],
  events: [{ ...eventTemplate, id:'text', date:'date-or-null', settled:amount, occurrenceKey:'text?' }],
  settlements: [{ eventId: 'text', transactionId: 'text', amount }],
  reserves: [{ id: 'text', accountId: 'text', amount, activatedOn: 'text', releasedOn: 'text?', target: 'text', targetId: 'text' }],
  funds: [{ ...baseRecord, kind: 'text' }],
  goals: [{ id: 'text', fundId: 'text', target: amount, targetDate: 'text?', monthlyAnchor: 'text?' }],
  contributions: [{ id: 'text', goalId: 'text', accountId: 'text', date: 'text', amount, state: 'text' }],
};

function isList(shape: Shape): shape is readonly [Shape] {
  return Array.isArray(shape);
}

function decode(shape: Shape, value: unknown, path: string): unknown {
  if (typeof shape === 'string') {
    if (shape.endsWith('?')) return value === undefined ? undefined : decode(shape.slice(0, -1), value, path);
    if (shape === 'money' && typeof value === 'string') return fromWire(value);
    if (shape === 'text' && typeof value === 'string') return value;
    if (shape === 'integer' && typeof value === 'number' && Number.isSafeInteger(value)) return value;
    if (shape === 'flag' && typeof value === 'boolean') return value;
    if (shape === 'date-or-null' && (value === null || typeof value === 'string')) return value;
    return fail('Invalid snapshot field: ' + path);
  }
  if (value === undefined && /\.(allocations|preferences|allocationReceipts|recurring|automation|notifications|academy)$/u.test(path)) return undefined;
  if (isList(shape)) {
    if (!Array.isArray(value)) fail('Expected snapshot list: ' + path);
    return value.map((item, index) => decode(shape[0], item, path + '[' + index + ']'));
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Expected snapshot record: ' + path);
  const record = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(shape)) {
    const decoded = decode(child, record[key], path + '.' + key);
    if (decoded !== undefined) result[key] = decoded;
  }
  return result;
}

const exportLimit = 32_000_000;

export function exportSnapshot(snapshot: FinancialSnapshot): string {
  const { receipts: _receipts, ...ledger } = snapshot.ledger;
  const wire = JSON.stringify({ formatVersion: 1, currency: 'KZT', snapshot: { ...snapshot, ledger } },
    (_key, value: unknown) => typeof value === 'bigint' ? value.toString() : value);
  const validated = restoreSnapshot(wire);
  const { receipts: _ignored, ...checkedLedger } = validated.ledger;
  return JSON.stringify({ formatVersion: 1, currency: 'KZT', snapshot: { ...validated, ledger: checkedLedger } },
    (_key, value: unknown) => typeof value === 'bigint' ? value.toString() : value);
}

export function restoreSnapshot(source: string): FinancialSnapshot {
  if (source.length > exportLimit) fail('Snapshot exceeds size limit');
  let wire: { formatVersion?: unknown; currency?: unknown; snapshot?: unknown } | null;
  try { wire = JSON.parse(source); } catch { return fail('Invalid snapshot JSON'); }
  if (wire?.formatVersion !== 1 || wire.currency !== 'KZT') fail('Unsupported snapshot format or currency');
  const decoded = decode(snapshotShape, wire.snapshot, 'snapshot') as Omit<FinancialSnapshot, 'ledger'> & {
    ledger: Omit<Ledger, 'receipts'>;
  };
  const snapshot: FinancialSnapshot = { ...decoded, ledger: { ...decoded.ledger, receipts: [] } };
  date(snapshot.asOf);
  for (const row of snapshot.ledger.transactions) {
    for (const revision of row.revisions) {
      const op = revision.operation;
      const fields = Object.hasOwn(operationFields, op.kind) ? operationFields[op.kind] : undefined;
      if (!fields || fields.some(field => !(field in op) || !String((op as unknown as Record<string, unknown>)[field]).trim())) {
        fail('Invalid operation in snapshot');
      }
    }
  }
  validateLedger(snapshot.ledger);
  if (snapshot.preferences) validatePreferences(snapshot.preferences);
  if(snapshot.academy){
    const seen=new Set<string>();
    for(const progress of snapshot.academy.progress){
      if(seen.has(progress.lessonId)||!lessonIds.some(id=>id===progress.lessonId)||progress.attempts<1||
        progress.correct<0||progress.correct>progress.attempts||progress.passed!==(progress.correct>0))fail('Invalid academy progress');
      seen.add(progress.lessonId);date(progress.reviewOn);
    }
  }
  if (snapshot.automation?.notifications) validateNotificationSettings(snapshot.automation.notifications);
  if (snapshot.automation?.botAccount && !snapshot.ledger.accounts.some(a=>a.id===snapshot.automation?.botAccount)) fail('Unknown Telegram account');
  const rules = new Set<string>();
  for (const rule of snapshot.recurring??[]) {
    if (!rule.name.trim() || rule.name.length>100 || rules.has(rule.id)) fail('Invalid recurring event');
    rules.add(rule.id);
    occurrences(rule,{start:rule.anchor,end:addDays(rule.anchor,1)});
    eventStatus({...rule.template,id:rule.id,date:rule.anchor,settled:0n},snapshot.asOf);
    if (rule.template.accountId&&!snapshot.ledger.accounts.some(row=>row.id===rule.template.accountId)) fail('Invalid recurring account');
    if (rule.template.categoryId&&!snapshot.ledger.categories.some(row=>row.id===rule.template.categoryId&&row.direction===(rule.template.kind==='income'?'income':'expense'))) fail('Invalid recurring category');
  }
  if (snapshot.allocationReceipts) {
    const ids = new Set(snapshot.allocationReceipts.map(row=>row.transactionId));
    const receipts = new Set(snapshot.ledger.transactions.filter(row=>row.revisions.some(v=>v.operation.kind==='income')).map(row=>row.id));
    if (ids.size!==snapshot.allocationReceipts.length || [...ids].some(id=>!receipts.has(id))) fail('Invalid allocation receipt');
  }
  validateBudgets(snapshot.ledger, snapshot.budgets);
  validateExpensePlans(snapshot.ledger, snapshot.expensePlans, snapshot.historyCoverage);
  const shipments = applySettlements(snapshot.events, snapshot.settlements, snapshot.ledger, snapshot.asOf);
  const eventIds = new Set(snapshot.events.map(event => event.id));
  for (const [index, event] of snapshot.events.entries()) {
    eventStatus(event, snapshot.asOf);
    if (event.settled !== shipments[index]!.settled) fail('Snapshot settlement total differs from ledger');
    if (event.accountId && !snapshot.ledger.accounts.some(item => item.id === event.accountId)) fail('Invalid event account');
    if (event.categoryId && !snapshot.ledger.categories.some(item => item.id === event.categoryId && item.direction === (event.kind === 'income' ? 'income' : 'expense'))) fail('Invalid event category');
  }
  const linked = new Set(snapshot.settlements.map(item => item.transactionId));
  for (const { id, operation } of active(snapshot.ledger)) {
    if (operation.kind === 'expense' && operation.scheduledEventId && !linked.has(id)) fail('Unlinked scheduled payment');
  }
  for (const item of snapshot.reserves) {
    if (item.target !== 'fund' && (item.target !== 'event' || !eventIds.has(item.targetId))) fail('Invalid reserve target');
  }
  for (const fund of snapshot.funds) {
    if (!fund.id.trim() || !['emergency', 'gifts', 'education', 'business', 'custom'].includes(fund.kind)) fail('Invalid fund');
  }
  capital(snapshot.ledger, snapshot.asOf, snapshot);
  return snapshot;
}

function csvText(value: string, userInput: boolean) {
  const safe = userInput && /^[\s]*[=+@-]|^[\t\r\n]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function exportJournal(ledger: Ledger): string {
  const rows = ledger.transactions.filter(row => !current(row).void).map(row => {
    const revision = current(row);
    const item = revision.operation;
    return [
      csvText(row.id, true), item.date, item.kind, item.amount.toString(),
      csvText('accountId' in item ? item.accountId : '', true), csvText(item.note ?? '', true),
      csvText('toAccountId' in item ? item.toAccountId : '', true),
      csvText('categoryId' in item ? item.categoryId ?? '' : '', true),
      'incomeKind' in item ? item.incomeKind : '', csvText('sourceId' in item ? item.sourceId ?? '' : '', true), String(revision.version),
    ].join(',');
  });
  return '\uFEFF' + ['id,date,kind,amount_minor,account_id,note,to_account_id,category_id,income_kind,source_id,revision', ...rows].join('\r\n') + '\r\n';
}

export function parseCsv(source: string, delimiter = ','): string[][] {
  if (source.length > exportLimit) fail('CSV exceeds size limit');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  const pushField = () => { row.push(field); field = ''; closed = false; };
  const bytes = source.replace(/^\uFEFF/u, '');
  for (let index = 0; index <= bytes.length; index += 1) {
    const char = bytes[index];
    if (quoted) {
      if (char === undefined) fail('Unclosed CSV quote');
      if (char === '"' && bytes[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') { quoted = false; closed = true; }
      else field += char;
    } else if (char === undefined || char === '\r' || char === '\n') {
      if (char === '\r' && bytes[index + 1] === '\n') index += 1;
      pushField();
      if (row.some(Boolean) || row.length > 1) rows.push(row);
      row = [];
    } else if (char === delimiter) pushField();
    else if (char === '"' && !closed && !field) quoted = true;
    else if (closed || char === '"') fail('Unexpected CSV quote');
    else field += char;
  }
  return rows;
}

export function previewCsv(source: string, ledger: Ledger) {
  const [header, ...rows] = parseCsv(source);
  if (header?.join(',') !== 'date,direction,amount_kzt,account_id,description') fail('Unsupported CSV header');
  const existing = active(ledger);
  const seen = new Set<string>();
  return rows.map((row, index) => {
    const line = index + 1;
    try {
      const [day, direction, rawAmount, accountId, description] = row;
      if (row.length !== 5 || !day || !rawAmount || !accountId || description === undefined ||
        (direction !== 'income' && direction !== 'expense') || !ledger.accounts.some(item => item.id === accountId && !item.archived)) fail('Invalid CSV record');
      date(day);
      const amount = positive(parseKzt(rawAmount));
      const comparable = (value: string) => value.trim().normalize('NFKC').toLocaleLowerCase('ru');
      const key = JSON.stringify([day, direction, amount.toString(), accountId, comparable(description)]);
      const duplicate = seen.has(key) || existing.some(({ operation }) => operation.kind === direction &&
        operation.accountId === accountId && operation.date === day && operation.amount === amount &&
        comparable(operation.note ?? '') === comparable(description));
      seen.add(key);
      return { line, day, direction, amount, accountId, description, duplicate, status: 'review' as const };
    } catch (error) {
      return { line, status: 'invalid' as const, error: error instanceof Error ? error.message : String(error) };
    }
  });
}
