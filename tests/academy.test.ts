import {expect,it} from 'vitest';
import {lessons,practice,simulate} from '../src/core/academy.js';
import {lessonIds} from '../src/core/academy-ids.js';
import {exportSnapshot,restoreSnapshot} from '../src/index.js';
import {jan,k,snapshot} from './fixtures.js';

it('ships complete lessons and selects an explained answer with review scheduling',()=>{
  expect(lessons.map(l=>l.id)).toEqual(lessonIds);
  expect(lessons).toHaveLength(20);
  for(const l of lessons){
    expect([l.definition,l.explanation,l.example,l.analogy,l.exercise,l.recap].every(text=>text.length>25)).toBe(true);
    expect(l.feedback[l.correct]).toContain('Верно');
  }
  const l=lessons[0]!;
  const wrong=practice(l,0,undefined,jan);
  expect(wrong).toMatchObject({attempts:1,correct:0,passed:false,reviewOn:'2026-01-02'});
  const right=practice(l,1,wrong,'2026-01-02');
  const data={...snapshot(),academy:{consent:false,progress:[{lessonId:l.id,...right}]}};
  expect(restoreSnapshot(exportSnapshot(data)).academy).toEqual(data.academy);
});
it('calculates all seven simulators and preserves precision on zero-rate loans',()=>{
  expect(simulate('compound',k(100_000),0n,1200,1)).toMatchObject({amount:k(101_000),delta:k(1000)});
  expect(simulate('inflation',k(101_000),0n,1200,1).amount).toBe(k(100_000));
  expect(simulate('savings',k(0),k(20_000),0,2).amount).toBe(k(40_000));
  expect(simulate('loan',100n,0n,0,3)).toMatchObject({amount:100n,delta:0n,payment:33n});
  expect(simulate('loan',k(500_000),0n,1000,12).amount).toBeGreaterThan(k(500_000));
  expect(simulate('budget',k(200),k(120),0,2,k(50)).amount).toBe(k(110));
  expect(simulate('cushion',k(100),k(120),0,3).delta).toBe(k(260));
  expect(simulate('decision',k(200),k(120),0,2,k(50)).amount).toBe(k(-90));
  expect(()=>simulate('loan',100n,0n,0,0)).toThrow();
});
