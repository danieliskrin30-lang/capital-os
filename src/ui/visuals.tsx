import { lazy, Suspense } from 'react';
import type { ComponentProps } from 'react';
import type * as charts from './charts.js';

const Area = lazy(() => import('./charts.js').then(module => ({ default: module.BalanceChart })));
const Donut = lazy(() => import('./charts.js').then(module => ({ default: module.SpendingDonut })));
const Bars = lazy(() => import('./charts.js').then(module => ({ default: module.FlowChart })));
export function BalanceChart(props: ComponentProps<typeof charts.BalanceChart>) {
  return <Suspense fallback={<div className={props.compact ? 'chart compact-chart' : 'chart'} aria-busy="true"/>}><Area {...props}/></Suspense>;
}
export function SpendingDonut(props: ComponentProps<typeof charts.SpendingDonut>) {
  return <Suspense fallback={<div className="donut" aria-busy="true"/>}><Donut {...props}/></Suspense>;
}
export function FlowChart(props: ComponentProps<typeof charts.FlowChart>) {
  return <Suspense fallback={<div className="chart" aria-busy="true"/>}><Bars {...props}/></Suspense>;
}
