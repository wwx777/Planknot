/* Subscription periods use explicit calendar dates, never dates parsed from prose. */
const subscriptionMonths=new Map();
function subscriptionDay(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const ms=Date.parse(value+'T00:00:00Z');
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value?ms/86400000:null;
}
function subscriptionToday(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}
function subscriptionMonthBounds(month){
  const [y,m]=month.split('-').map(Number);
  return [Date.UTC(y,m-1,1)/86400000,Date.UTC(y,m,1)/86400000];
}
function subscriptionShift(month,delta){const [y,m]=month.split('-').map(Number);return new Date(Date.UTC(y,m-1+delta,1)).toISOString().slice(0,7)}
function subscriptionPeriod(task,month,today=subscriptionToday()){
  const v=task.customValues||{},start=subscriptionDay(v.startDate),end=subscriptionDay(v.endDate);
  if(start===null)return {unknown:true};
  if(end!==null&&end<start)return {invalid:true};
  // An unknown end is extended only when ongoing use was explicitly reported.
  const ongoing=v.status==='试用中（用户报告）'||v.status==='使用中';
  const last=end??(ongoing?subscriptionDay(today):start);
  const [lo,hi]=subscriptionMonthBounds(month);
  if(last<lo||start>=hi)return null;
  const left=Math.max(lo,start),right=Math.min(hi,last+1);
  return {left:(left-lo)/(hi-lo)*100,width:(right-left)/(hi-lo)*100,start,end,ongoing,point:end===null&&!ongoing,days:end===null?null:end-start,continuesLeft:start<lo,continuesRight:last>=hi};
}
function subscriptionCostSummary(items,month){
  const totals=new Map();let missing=0,count=0;
  items.forEach(t=>{const v=t.customValues||{};if(month&&(v.billingMonth||v.startDate?.slice(0,7))!==month)return;count++;
    if(typeof v.price!=='number'||!Number.isFinite(v.price)||!v.currency){missing++;return}
    totals.set(v.currency,Math.round(((totals.get(v.currency)||0)+v.price)*100)/100);
  });
  return {totals,count,missing};
}
function subscriptionTone(plan){return /ultra|max/i.test(plan||'')?'ultra':/pro/i.test(plan||'')?'pro':'other'}
function subscriptionMoney(v){
  if(typeof v.price!=='number'||!Number.isFinite(v.price))return '—';
  const num=v.price.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
  if(v.currency==='EUR')return '€'+num;
  if(v.currency==='CNY')return '¥'+num;
  if(v.currency==='USD')return '$'+num;
  if(v.currency==='HKD')return 'HK$'+num;
  return num+(v.currency?' '+v.currency:'');
}
function subscriptionTotalText(summary){return [...summary.totals].map(([currency,price])=>subscriptionMoney({price,currency})).join(' + ')||'€0.00'}
function subscriptionDescription(task){
  const v=task.customValues||{},p=subscriptionPeriod(task,(v.startDate||subscriptionToday()).slice(0,7));
  return [(v.account||task.title)+' · '+(v.plan||'订阅'),'充值方式：'+(v.channel||'—'),'实付：'+subscriptionMoney(v),'充值：'+(v.startDate||'—'),'结束：'+(v.endDate||'—'),p?.days!=null?'使用：'+p.days+' 天':''].filter(Boolean).join('\n');
}
function renderSubscriptionTimeline(board,all){
  document.querySelector('#subscription-tooltip')?.remove();
  const panel=document.querySelector('#project-panel');
  const onlineLink=(board.links||[]).find(l=>l.id==='ledger-web'||/^https:\/\/.+\.github\.io\//i.test(l.url||''));
  const repoLink=(board.links||[]).find(l=>l.id==='ledger-json');
  if(!all.length&&onlineLink){
    panel.innerHTML='<section class="subscription-view"><div class="project-toolbar"><button id="project-back">← 总看板</button><span class="spacer"></span><button id="subscription-source">打开本地 ledger.json ↗</button></div><header class="subscription-heading"><div><span class="subscription-kicker">ONLINE LEDGER PORTAL</span><h2>'+esc(board.title||'订阅与费用账单（在线）')+'</h2><p>'+esc(board.detail||'唯一账单源已迁至 GitHub 仓库，本看板仅作快捷入口。')+'</p></div></header><div class="subscription-records" style="padding:20px 22px;display:flex;flex-wrap:wrap;align-items:center;gap:12px"><a href="'+esc(onlineLink.url)+'" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:6px;padding:10px 18px;border-radius:10px;background:#1f2328;color:#fff;text-decoration:none;font-weight:600;font-size:14px">打开在线账单 ↗</a><button type="button" id="ledger-copy-url" style="padding:10px 16px;border-radius:10px;border:1px solid #d0d7de;background:#fff;color:#1f2328;font-weight:500;font-size:14px;cursor:pointer">复制分享链接</button>'+(repoLink?'<a href="'+esc(repoLink.url)+'" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:6px;padding:10px 16px;border-radius:10px;border:1px solid #d0d7de;background:#fff;color:#1f2328;text-decoration:none;font-weight:500;font-size:14px">查看 GitHub 数据源 ↗</a>':'')+'<span style="width:100%;font-size:12px;color:#6b7280;margin-top:4px">网址：'+esc(onlineLink.url)+'</span></div></section>';
    document.querySelector('#project-back').onclick=()=>setPage('tasks');
    document.querySelector('#subscription-source').onclick=()=>{window.location.href=sourceHref(board.source)};
    const copyBtn=document.querySelector('#ledger-copy-url');
    copyBtn.onclick=async()=>{try{await navigator.clipboard.writeText(onlineLink.url);copyBtn.textContent='已复制分享链接 ✓';setTimeout(()=>{copyBtn.textContent='复制分享链接'},1800)}catch{copyBtn.textContent='请手动复制下方网址'}};
    bindProjectLinks();
    return;
  }
  const today=subscriptionToday(),month=subscriptionMonths.get(board.id)||today.slice(0,7);
  subscriptionMonths.set(board.id,month);
  const q=document.querySelector('#search').value.trim().toLowerCase();
  const items=all.filter(t=>!q||[t.title,...Object.values(t.customValues||{})].join(' ').toLowerCase().includes(q));
  const isAppFee=t=>(t.id||'').startsWith('APPFEE-')||/申请费/.test(t.customValues?.plan||'');
  const subItems=items.filter(t=>!isAppFee(t));
  const appFeeItems=items.filter(isAppFee);
  const groups=new Map();subItems.forEach(t=>{const key=t.customValues?.account||t.title;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(t)});
  const summary=subscriptionCostSummary(all,month),grandTotal=subscriptionCostSummary(all),appFeeTotal=subscriptionCostSummary(appFeeItems),[lo,hi]=subscriptionMonthBounds(month),days=hi-lo;
  const label=month.slice(0,4)+' 年 '+Number(month.slice(5))+' 月';
  const monthKeys=[...new Set(all.map(t=>t.customValues?.billingMonth||t.customValues?.startDate?.slice(0,7)).filter(m=>/^\d{4}-(0[1-9]|1[0-2])$/.test(m||'')))].sort();
  panel.innerHTML='<section class="subscription-view"><div class="project-toolbar"><button id="project-back">← 总看板</button><span class="spacer"></span><button id="subscription-source">打开主记录 ↗</button><button id="project-add">＋ 记录充值</button></div><header class="subscription-heading"><div><span class="subscription-kicker">SUBSCRIPTION JOURNAL</span><h2>订阅与使用时间轴</h2><p>按账号追踪订阅、费用与使用区间</p></div><div class="subscription-legend"><span class="pro">Pro</span><span class="ultra">Ultra / Max</span><span class="other">API / 月费</span><span class="uncertain">待确认区间</span></div></header><div class="subscription-metrics"><div><small>总花费</small><strong class="subscription-total">'+esc(subscriptionTotalText(grandTotal))+'</strong></div><div><small>本月支出</small><strong class="subscription-total">'+esc(subscriptionTotalText(summary))+'</strong></div><div><small>账号 / 本月充值</small><strong>'+groups.size+'<em> 个 / '+summary.count+' 笔</em></strong></div></div><div class="subscription-month-costs">'+monthKeys.map(m=>'<button data-subscription-month="'+m+'" class="'+(m===month?'active':'')+'"><span>'+m.slice(0,4)+' 年 '+Number(m.slice(5))+' 月</span><b>'+esc(subscriptionTotalText(subscriptionCostSummary(all,m)))+'</b></button>').join('')+'</div><section class="subscription-calendar" aria-label="订阅使用时间轴"><div class="subscription-month-nav"><div><span class="subscription-kicker">MONTHLY VIEW</span><h3 aria-live="polite">'+label+'</h3></div><div><button id="subscription-prev" aria-label="上个月">←</button><button id="subscription-next" aria-label="下个月">→</button></div></div><div class="subscription-scroll"><div class="subscription-grid"><div class="subscription-axis-row"><div>账号 / 订阅</div><div class="subscription-axis" style="--days:'+days+'">'+Array.from({length:days},(_,i)=>'<span class="'+(new Date((lo+i)*86400000).getUTCDay()===0?'weekend':'')+'">'+(i+1)+'</span>').join('')+'</div></div>'+[...groups].map(([account,records],index)=>{
    records.sort((a,b)=>(a.customValues?.startDate||'9999').localeCompare(b.customValues?.startDate||'9999'));
    const banned=records.filter(t=>/被封|封号/.test(t.customValues?.status||'')).at(-1);
    const periods=records.map(t=>({t,p:subscriptionPeriod(t,month,today)}));
    const bars=periods.filter(x=>x.p&&!x.p.unknown&&!x.p.invalid);
    const monthlyPayments=records.filter(t=>t.customValues?.billingMonth===month);
    const unknown=periods.filter(x=>x.p?.unknown||x.p?.invalid);
    return '<div class="subscription-row"><div class="subscription-account"><span class="subscription-number">'+String(index+1).padStart(2,'0')+'</span><div><b>'+esc(account)+'</b><small>'+esc([...new Set(records.map(t=>t.customValues?.plan||'待补'))].join(' → '))+'</small>'+(banned?'<small class="subscription-banned">'+(banned.customValues.endDate?'已封号 · '+esc(banned.customValues.endDate):'已封号')+'</small>':'')+'</div></div><div class="subscription-track" style="--days:'+days+'">'+bars.map(({t,p},i)=>{
      const v=t.customValues||{},uncertain=/待|可能|推定/.test((v.startConfidence||'')+(v.endConfidence||''));
      return '<button class="subscription-bar '+subscriptionTone(v.plan)+(uncertain?' uncertain':'')+(p.point?' point':'')+'" style="left:'+p.left+'%;width:'+p.width+'%;top:'+(18+i*38)+'px" data-subscription-task="'+esc(t.id)+'" aria-label="'+esc(subscriptionDescription(t))+'"><span>'+esc((p.continuesLeft?'← ':'')+(v.plan||'订阅')+(p.continuesRight?' →':''))+'</span></button>';
    }).join('')+(bars.length?'':'<span class="subscription-no-period">'+(monthlyPayments.length?'已扣款 '+subscriptionTotalText(subscriptionCostSummary(monthlyPayments,month)):banned&&subscriptionDay(banned.customValues.endDate)<lo?'已封号':unknown.length?'起止日期待确认':'本月无订阅')+'</span>')+'</div></div>';
  }).join('')+'</div></div></section><section class="subscription-records"><div class="subscription-section-title"><h3>充值明细</h3><span>跨月记录完整保留</span></div><div class="subscription-record-list">'+subItems.map(t=>{const v=t.customValues||{};return '<button data-subscription-task="'+esc(t.id)+'" class="subscription-record"><span class="subscription-plan '+subscriptionTone(v.plan)+'">'+esc(v.plan||'订阅')+'</span><span><b>'+esc(v.account||t.title)+'</b><small>'+(v.billingMonth?esc(v.billingMonth):esc(v.startDate||'充值日期待确认')+' → '+esc(v.endDate||'结束日期待确认'))+'</small></span><span>'+esc(v.channel||'方式待补')+'</span><strong>'+esc(subscriptionMoney(v))+'</strong></button>'}).join('')+'</div></section>'+(appFeeItems.length?'<section class="subscription-records"><div class="subscription-section-title"><h3>申请费</h3><span>'+esc(appFeeItems.length+' 笔 · '+subscriptionTotalText(appFeeTotal))+'</span></div><div class="subscription-record-list">'+appFeeItems.map(t=>{const v=t.customValues||{};return '<button data-subscription-task="'+esc(t.id)+'" class="subscription-record"><span class="subscription-plan other">'+esc(v.plan||'申请费')+'</span><span><b>'+esc(v.account||t.title)+'</b><small>'+esc(v.startDate||'付款日期待补')+' · '+esc(v.status||'已付款')+'</small></span><span>'+esc(v.channel||'渠道待补')+'</span><strong>'+esc(subscriptionMoney(v))+'</strong></button>'}).join('')+'</div></section>':'')+'</section>';
  // Give simultaneous periods their own vertical space without overlapping labels.
  panel.querySelectorAll('.subscription-row').forEach((row,i)=>{const records=[...groups.values()][i];const count=records.filter(t=>{const p=subscriptionPeriod(t,month,today);return p&&!p.unknown&&!p.invalid}).length;row.style.minHeight=Math.max(86,36+count*38)+'px'});
  const tooltip=document.createElement('div');tooltip.id='subscription-tooltip';tooltip.className='subscription-tooltip';tooltip.setAttribute('role','tooltip');tooltip.hidden=true;document.body.append(tooltip);
  const hide=()=>{tooltip.hidden=true};
  document.querySelector('#subscription-sheet')?.remove();
  const sheet=document.createElement('div');sheet.id='subscription-sheet';sheet.className='subscription-sheet';sheet.hidden=true;document.body.append(sheet);
  const closeSheet=()=>{sheet.hidden=true};
  const openSheet=task=>{
    const v=task.customValues||{},p=subscriptionPeriod(task,(v.startDate||today).slice(0,7),today);
    const dateText=v.billingMonth?v.billingMonth:(v.startDate||'待确认')+(v.endDate?' → '+v.endDate:'');
    const rows=[
      ['套餐',v.plan||'订阅'],
      ['实付',subscriptionMoney(v)],
      ['日期',dateText],
      p?.days!=null?['时长',p.days+' 天']:null,
      ['渠道',v.channel||'待补'],
      ['状态',v.status||task.lane||'—']
    ].filter(Boolean);
    sheet.innerHTML='<div class="subscription-sheet-head"><strong>'+esc(v.account||task.title)+'</strong><button type="button" id="sub-sheet-close" aria-label="关闭">×</button></div><dl class="subscription-sheet-dl">'+rows.map(([k,val])=>'<div><dt>'+esc(k)+'</dt><dd>'+esc(val)+'</dd></div>').join('')+'</dl><div class="subscription-sheet-actions"><button type="button" id="sub-sheet-edit">编辑</button></div>';
    sheet.hidden=false;
    sheet.querySelector('#sub-sheet-close').onclick=closeSheet;
    sheet.querySelector('#sub-sheet-edit').onclick=()=>{closeSheet();if(typeof selectedTaskId!=='undefined')selectedTaskId=task.id;if(typeof openEditForm==='function')openEditForm()};
  };
  panel.querySelectorAll('[data-subscription-task]').forEach(el=>{
    const task=items.find(t=>t.id===el.dataset.subscriptionTask);
    const show=e=>{tooltip.textContent=subscriptionDescription(task);tooltip.hidden=false;const r=el.getBoundingClientRect();const x=e?.clientX??r.left+20,y=e?.clientY??r.bottom;tooltip.style.left=Math.max(8,Math.min(x+14,window.innerWidth-tooltip.offsetWidth-12))+'px';tooltip.style.top=Math.max(8,Math.min(y+16,window.innerHeight-tooltip.offsetHeight-12))+'px'};
    el.onmouseenter=show;el.onmousemove=show;el.onmouseleave=hide;el.onfocus=()=>{el.setAttribute('aria-describedby',tooltip.id);show()};el.onblur=hide;el.onkeydown=e=>{if(e.key==='Escape'){hide();closeSheet()}};el.onclick=()=>{hide();openSheet(task)};
  });
  panel.querySelector('.subscription-scroll').onscroll=hide;
  document.querySelector('#project-back').onclick=()=>{tooltip.remove();sheet.remove();setPage('tasks')};
  document.querySelector('#project-add').onclick=openForm;
  document.querySelector('#subscription-source').onclick=()=>{window.location.href=sourceHref(board.source)};
  panel.querySelectorAll('[data-subscription-month]').forEach(el=>el.onclick=()=>{subscriptionMonths.set(board.id,el.dataset.subscriptionMonth);render()});
  const move=delta=>{subscriptionMonths.set(board.id,subscriptionShift(month,delta));render()};
  document.querySelector('#subscription-prev').onclick=()=>move(-1);document.querySelector('#subscription-next').onclick=()=>move(1);
  bindProjectLinks();
}
if(typeof module!=='undefined')module.exports={subscriptionDay,subscriptionMonthBounds,subscriptionShift,subscriptionPeriod,subscriptionCostSummary};
