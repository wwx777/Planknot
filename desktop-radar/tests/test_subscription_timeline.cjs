const {test}=require('node:test'),assert=require('node:assert/strict');
const {subscriptionDay,subscriptionShift,subscriptionPeriod,subscriptionCostSummary}=require('../subscription-timeline.js');
const task=v=>({customValues:v});
test('calendar validation and navigation handle leap years and year boundaries',()=>{
  assert.equal(subscriptionDay('2026-02-29'),null);
  assert.notEqual(subscriptionDay('2028-02-29'),null);
  assert.equal(subscriptionShift('2026-01',-1),'2025-12');
  assert.equal(subscriptionShift('2026-12',1),'2027-01');
});
test('cross-month periods clip to month boundaries but retain full duration',()=>{
  const t=task({startDate:'2026-10-20',endDate:'2026-11-04'});
  const p=subscriptionPeriod(t,'2026-11');
  assert.equal(p.left,0);assert.equal(p.width,4/30*100);assert.equal(p.days,15);assert.equal(p.continuesLeft,true);
  assert.equal(subscriptionPeriod(t,'2026-12'),null);
});
test('unknown ends do not imply continued usage; invalid ranges are flagged',()=>{
  assert.equal(subscriptionPeriod(task({startDate:'2026-10-25'}),'2026-11'),null);
  assert.equal(subscriptionPeriod(task({startDate:'2026-10-25'}),'2026-10').point,true);
  assert.equal(subscriptionPeriod(task({}),'2026-11').unknown,true);
  assert.equal(subscriptionPeriod(task({startDate:'2026-11-10',endDate:'2026-11-01'}),'2026-11').invalid,true);
  assert.equal(subscriptionPeriod(task({startDate:'2026-11-02',status:'使用中'}),'2026-11','2026-11-10').width,9/30*100);
});
test('cost summary uses actual payments in month and keeps currencies separate',()=>{
  const rows=[task({startDate:'2026-11-02',price:20,currency:'EUR'}),task({startDate:'2026-11-03',price:139,currency:'CNY'}),task({startDate:'2026-11-04'}),task({startDate:'2026-10-25',price:20,currency:'EUR'})];
  const s=subscriptionCostSummary(rows,'2026-11');
  assert.deepEqual([...s.totals],[['EUR',20],['CNY',139]]);assert.equal(s.count,3);assert.equal(s.missing,1);
});
