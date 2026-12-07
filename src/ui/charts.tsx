import { useId, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { money, shortDate } from '../local/data.js';

import { expenseIdentity } from './identity.js';
type Point = { day: string; balance: bigint; markers?: readonly { id: string; label: string; amount: bigint; tone: 'income' | 'payment' | 'required' }[] };
const compactNumber = new Intl.NumberFormat('ru-KZ', { notation:'compact', maximumFractionDigits:1 });
const chartTick = { fill: '#a5b2ae', fontSize: 11 };
const tickMoney = (value: number) => compactNumber.format(value).replace(/\s+/gu,'\u00a0') + '\u00a0₸';
const markerColors = { income:'#84d7b0', payment:'#dc98a4', required:'#e1bd83' };
export function BalanceChart({ points, compact = false, predicted = false }: {
  points: readonly Point[]; compact?: boolean; predicted?: boolean;
}) {
  const id = useId().replace(/[^a-z\d]/giu, '');
  const data = points.map(point => ({ ...point, timestamp: Date.parse(point.day), value: Number(point.balance) / 100 }));
  const minimum = predicted ? points.reduce<Point | undefined>((lowest, item) => !lowest || item.balance < lowest.balance ? item : lowest, undefined) : undefined;
  const marked = compact ? [] : data.filter(point => point.markers?.length);
  return <div className="chart-wrap"><div className={compact ? 'chart compact-chart' : 'chart'} role="img" aria-label={predicted ? 'График прогнозного остатка' : 'График фактического остатка'}>
    <ResponsiveContainer width="100%" height="100%"><AreaChart data={data} margin={{ left: 0, right: compact ? 4 : 18, top: 13, bottom: 0 }} accessibilityLayer>
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#43db91" stopOpacity={0.32}/><stop offset="100%" stopColor="#43db91" stopOpacity={0.01}/></linearGradient></defs>
      <XAxis dataKey="timestamp" type="number" scale="time" domain={['dataMin', 'dataMax']} hide={compact} tickFormatter={value => shortDate(new Date(value).toISOString().slice(0,10))} axisLine={false} tickLine={false} minTickGap={28} tick={chartTick}/>
      {!compact && <CartesianGrid vertical={false} stroke="#2a3432" strokeDasharray="2 5"/>}
      <YAxis width={70} hide={compact} domain={['auto', 'auto']} tickCount={4} tickFormatter={tickMoney} tick={chartTick} axisLine={false} tickLine={false}/>
      <Tooltip content={({ active, payload }) => {
        const point = payload?.[0]?.payload as Point | undefined;
        return active && point ? <div className="chart-tooltip">{shortDate(point.day)}<strong>{money(point.balance)}</strong>
          {point.markers?.map(marker => <span key={marker.id} className="chart-event"><i style={{background:markerColors[marker.tone]}}/>{marker.label} · {marker.amount > 0n ? '+' : ''}{money(marker.amount)}</span>)}
        </div> : null;
      }}/>
      <Area type={predicted ? 'linear' : 'stepAfter'} dataKey="value" stroke="#58eaa1" strokeWidth={2} strokeDasharray={predicted ? '5 4' : undefined}
        fill={'url(#' + id + ')'} dot={false} activeDot={{ r: 4, fill: '#88ffc1' }} isAnimationActive={false}/>
      {marked.map(point => <ReferenceDot key={point.day} x={point.timestamp} y={point.value} r={4} fill={markerColors[point.markers![0]!.tone]} stroke="#14201d" strokeWidth={1.5}/>)}
      {!compact && minimum && <ReferenceDot x={Date.parse(minimum.day)} y={Number(minimum.balance) / 100} r={7}
        fill="none" stroke="#e1bd83" strokeWidth={2}/>}
    </AreaChart></ResponsiveContainer>
    </div>
    {!compact && minimum && <div className="chart-legend"><span><i className="minimum-dot"/>Минимум: <strong>{money(minimum.balance)}</strong> · {shortDate(minimum.day)}</span>
      {marked.length > 0 && <span><i/>Дни с событиями</span>}</div>}
  </div>;
}
export function SpendingDonut({ rows, total, choose, selected }: { rows: readonly { id: string; name: string; amount: bigint }[];
  total: bigint; selected?: string; choose: (id: string) => void; }) {
  const [hover, setHover] = useState<string>();
  const active = rows.find(row => row.id === (hover ?? selected));
  return <div className="donut" aria-label="Структура расходов">
    <ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={rows.map(row => ({ ...row, value: Number(row.amount) }))}
      dataKey="value" nameKey="name" innerRadius="71%" outerRadius="93%" paddingAngle={3} stroke="none" isAnimationActive={false}
      onMouseEnter={(_entry, index) => setHover(rows[index]?.id)} onMouseLeave={() => setHover(undefined)}
      onClick={(_entry, index) => { const item = rows[index]; if (item) choose(item.id); }}>
      {rows.map(row => <Cell cursor="pointer" key={row.id} fill={expenseIdentity(row.id).color}
        opacity={selected && selected !== row.id ? 0.46 : 1}/>)}</Pie></PieChart></ResponsiveContainer>
    <div className="donut-label"><strong>{money(active?.amount ?? total)}</strong><span>{active?.name ?? 'Расходы'}</span></div>
  </div>;
}
export function FlowChart({ points }: { points: readonly { day: string; income: bigint; expense: bigint }[] }) {
  const data = points.map(point => ({ ...point, incoming: Number(point.income) / 100, outgoing: Number(point.expense) / 100 }));
  return <div className="chart" role="img" aria-label="График доходов и расходов">
    <ResponsiveContainer width="100%" height="100%"><BarChart data={data} margin={{ top: 10, right: 12, left: 0 }} accessibilityLayer>
      <XAxis dataKey="day" tickFormatter={shortDate} axisLine={false} tickLine={false} minTickGap={25} tick={{ fill: '#a0afa8', fontSize: 11 }}/>
      <CartesianGrid vertical={false} stroke="#2a3432" strokeDasharray="2 5"/>
      <YAxis width={68} tickCount={4} tickFormatter={tickMoney} tick={chartTick} axisLine={false} tickLine={false}/>
      <Tooltip cursor={{ fill: '#273630' }} content={({ active, payload }) => active && payload?.[0] ?
        <div className="chart-tooltip">{shortDate(payload[0].payload.day)}<strong>Доходы {money(payload[0].payload.income)}</strong><span>Расходы {money(payload[0].payload.expense)}</span></div> : null}/>
      <Bar dataKey="incoming" fill="#43db91" radius={[4,4,0,0]} isAnimationActive={false}/>
      <Bar dataKey="outgoing" fill="#d38490" radius={[4,4,0,0]} isAnimationActive={false}/>
    </BarChart></ResponsiveContainer></div>;
}
