/* Home is a ultra-clean 3-slot index; the inspector owns full records and history. */
let workspaceExpanded=false,workspaceDeferredOpen=false;
const workspaceTypes={'课程':'course','科研':'research','申请':'career','生活':'life','生活杂事':'life','工具':'tools'};

function shortTaskSignal(t){
  if(t.completed)return {text:'已完成',cls:'muted'};
  const due=String(t.due||'').trim();
  const m=due.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(m){
    const label=m[2]+'-'+m[3];
    if(t.risk==='urgent')return {text:label,cls:'urgent'};
    if(t.risk==='watch')return {text:label,cls:'watch'};
    return {text:label,cls:'muted'};
  }
  if(t.risk==='urgent')return {text:'紧急',cls:'urgent'};
  if(t.lane==='等待外部')return {text:'等回复',cls:'watch'};
  if(t.lane==='待核实')return {text:'待核实',cls:'muted'};
  return {text:t.cat||'',cls:'muted'};
}

function workspaceRow(t){
  const type=workspaceTypes[t.cat]||'other';
  const priority=t.completed?'':t.risk==='urgent'?'urgent':t.risk==='watch'?'watch':'';
  const sig=shortTaskSignal(t);
  return '<div class="workspace-row '+(t.completed?'workspace-done':'')+'" data-priority="'+priority+'" data-type="'+type+'">'
    +'<button class="check" data-check="'+esc(t.id)+'" aria-label="'+(t.completed?'重新打开':'完成')+' '+esc(t.title)+'">'+(t.completed?'✓':'')+'</button>'
    +'<button class="workspace-open" data-workspace-open="'+esc(t.id)+'"><b>'+esc(t.title)+'</b></button>'
    +(sig.text?'<span class="workspace-signal '+sig.cls+'">'+esc(sig.text)+'</span>':'')
    +(!t.completed&&!t.archived&&t.kind!=='board'?'<button class="workspace-focus" data-task-focus="'+esc(t.id)+'" aria-label="专注于 '+esc(t.title)+'">专注</button>':'')
    +'</div>';
}

function renderWorkspace(){
  document.querySelectorAll('.sidebar .nav').forEach(b=>{if(page!=='tasks')b.classList.remove('active')});
  if(page!=='tasks'||activeProject)return;
  const host=document.querySelector('#task-area'),query=document.querySelector('#search').value.trim();
  const home=!smart&&activeCat==='全部'&&!query;
  host.className='workspace-home';
  if(home){
    const boards=boardTasks().filter(t=>!t.completed);
    const ordinary=live().filter(t=>!t.completed&&t.kind!=='board'&&!t.project);
    const actionable=ordinary.filter(t=>t.lane==='进行中'||t.lane==='临近 / 已过'||t.risk==='urgent').sort((a,b)=>(b.risk==='urgent')-(a.risk==='urgent'));
    const deferred=ordinary.filter(t=>!actionable.includes(t));
    host.innerHTML=(boards.length?'<section class="workspace-section"><div class="workspace-section-head"><h2>专项板块</h2></div><div class="workspace-projects">'+boards.map(b=>{const rows=childrenOf(b.id).filter(t=>!isEnded(t));return '<button class="workspace-project" data-project="'+esc(b.id)+'"><b>'+esc(b.title)+'</b><span class="workspace-project-count">'+rows.length+'</span></button>'}).join('')+'</div></section>':'')+'<section class="workspace-section"><div class="workspace-section-head"><h2>当前要处理</h2><span>'+actionable.length+'</span></div><div class="workspace-list">'+((workspaceExpanded?actionable:actionable.slice(0,6)).map(workspaceRow).join('')||'<div class="workspace-empty">当前没有待处理任务</div>')+'</div>'+(actionable.length>6?'<button class="workspace-more" id="workspace-more">'+(workspaceExpanded?'收起':'查看其余 '+(actionable.length-6)+' 项')+'</button>':'')+'</section>'+(deferred.length?'<details class="workspace-deferred" '+(workspaceDeferredOpen?'open':'')+'><summary>等待与待核实 · '+deferred.length+'</summary><div class="workspace-list">'+deferred.map(workspaceRow).join('')+'</div></details>':'');
    const more=host.querySelector('#workspace-more');if(more)more.onclick=()=>{workspaceExpanded=!workspaceExpanded;renderWorkspace()};
    const deferredBox=host.querySelector('.workspace-deferred');if(deferredBox)deferredBox.ontoggle=()=>workspaceDeferredOpen=deferredBox.open;
  }else{
    const title=query?'搜索结果':({urgent:'优先关注',waiting:'等待外部',verify:'待核实',completed:'已完成',archived:'已归档'})[smart]||activeCat;
    document.querySelector('#page-title').textContent=title;
    const rows=filtered().filter(t=>smart==='completed'||smart==='archived'||!t.completed);
    if(!query&&(smart==='waiting'||smart==='verify')){
      const topRows=rows.filter(t=>!t.project);
      const byProj=new Map();
      rows.filter(t=>t.project).forEach(t=>{if(!byProj.has(t.project))byProj.set(t.project,[]);byProj.get(t.project).push(t)});
      const boardName=id=>{const b=tasks.find(x=>x.id===id);return b?b.title:id};
      const parts=[];
      if(topRows.length)parts.push('<div class="workspace-list">'+topRows.map(workspaceRow).join('')+'</div>');
      byProj.forEach((items,pid)=>{
        parts.push('<details class="workspace-deferred"><summary>'+esc(boardName(pid))+' · '+items.length+'</summary><div class="workspace-list">'+items.map(workspaceRow).join('')+'</div></details>');
      });
      host.innerHTML='<h2 class="workspace-filter-title">'+rows.length+' 项</h2>'+(parts.join('')||'<div class="workspace-empty">当前没有事项</div>');
    }else{
      host.innerHTML='<h2 class="workspace-filter-title">'+rows.length+' 项</h2><div class="workspace-list">'+(rows.map(workspaceRow).join('')||'<div class="workspace-empty">当前没有事项</div>')+'</div>';
    }
  }
  renderProgressUpdates();
  bindProjectLinks();
  host.querySelectorAll('[data-workspace-open]').forEach(b=>b.onclick=()=>{const t=tasks.find(x=>x.id===b.dataset.workspaceOpen);if(t?.kind==='board')openProject(t.id);else openInspector(b.dataset.workspaceOpen)});
  host.querySelectorAll('[data-task-focus]').forEach(b=>b.onclick=()=>beginTaskFocus(b.dataset.taskFocus));
  host.querySelectorAll('[data-check]').forEach(b=>b.onclick=()=>{const t=tasks.find(x=>x.id===b.dataset.check);if(t)mutate({action:'setCompleted',id:t.id,completed:!t.completed})});
}
