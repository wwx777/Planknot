/* Declarative template renderer and the local Codex request UI. */
function templateFields(board){return board?.template?.fields||[]}
function templateValue(value){return value===true?'✓':value===false?'—':value==null?'':String(value)}
function templateCompare(a,b){
  if(a==null||a==='')return b==null||b===''?0:1;
  if(b==null||b==='')return -1;
  return typeof a==='number'&&typeof b==='number'?a-b:String(a).localeCompare(String(b),undefined,{numeric:true});
}
function renderTemplateBoard(board,all){
  if(board.template.layout==='timeline'){renderSubscriptionTimeline(board,all);return}
  const definition=board.template,fields=templateFields(board);
  const query=document.querySelector('#search').value.trim().toLowerCase();
  const rows=all.filter(t=>!query||[t.title,t.detail,...Object.values(t.customValues||{})].join(' ').toLowerCase().includes(query));
  rows.sort((a,b)=>templateCompare(a.customValues?.[definition.groupBy],b.customValues?.[definition.groupBy])||templateCompare(a.customValues?.[definition.sortBy],b.customValues?.[definition.sortBy]));
  const panel=document.querySelector('#project-panel');
  panel.innerHTML='<div class="project-toolbar"><button id="project-back">← 总看板</button><span class="template-badge">'+esc(definition.name)+'</span><span class="spacer"></span><button id="template-help">交给 Agent 维护</button><button id="template-new">AI 定制新模板</button><button class="primary" id="project-add">＋ 添加事项</button></div><p class="project-intro">'+esc(definition.description)+'</p><div class="project-toolbar"><span class="project-switch-label">'+rows.length+' 项 · '+all.filter(t=>t.completed).length+' 项已完成</span><span class="spacer"></span><button id="template-view">'+(projectView==='table'?'切换分组视图':'切换表格')+'</button></div><div id="project-content"></div>';
  const host=document.querySelector('#project-content');
  const table=projectView==='table'||definition.layout==='table'&&projectView!=='board';
  if(!rows.length)host.innerHTML='<div class="project-empty"><b>从第一件事开始</b>添加事项后，模板会按你的字段组织内容。</div>';
  else if(table)host.innerHTML='<div class="project-table-wrap"><table class="project-table"><thead><tr><th>事项</th>'+fields.map(f=>'<th>'+esc(f.label)+'</th>').join('')+'<th>状态</th></tr></thead><tbody>'+rows.map(t=>'<tr data-template-task="'+esc(t.id)+'"><td><b>'+esc(t.title)+'</b></td>'+fields.map(f=>'<td>'+esc(templateValue(t.customValues?.[f.key])||'未设置')+'</td>').join('')+'<td>'+esc(t.completed?'已完成':t.lane)+'</td></tr>').join('')+'</tbody></table></div>';
  else{
    const groupField=fields.find(f=>f.key===definition.groupBy);
    const groups=new Map();
    rows.forEach(t=>{const key=templateValue(t.customValues?.[definition.groupBy])||'未分组';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(t)});
    host.innerHTML='<div class="template-groups '+(definition.layout==='itinerary'?'template-itinerary':'')+'">'+[...groups].map(([key,items],index)=>'<section class="template-group"><header><span class="template-index">'+String(index+1).padStart(2,'0')+'</span><div><small>'+esc(groupField?.label||definition.name)+'</small><h2>'+esc(key)+'</h2></div><span>'+items.length+' 项</span></header><div class="template-items">'+items.map(t=>'<button class="template-item '+(t.completed?'template-complete':'')+'" data-template-task="'+esc(t.id)+'"><h3>'+esc(t.title)+'</h3><dl>'+fields.filter(f=>f.key!==definition.groupBy&&templateValue(t.customValues?.[f.key])!=='').map(f=>'<div><dt>'+esc(f.label)+'</dt><dd>'+esc(templateValue(t.customValues[f.key]))+'</dd></div>').join('')+'</dl>'+(t.detail?'<p>'+esc(t.detail)+'</p>':'')+'<small>'+esc(t.completed?'已完成':t.lane)+'</small></button>').join('')+'</div></section>').join('')+'</div>';
  }
  host.querySelectorAll('[data-template-task]').forEach(el=>el.onclick=()=>openInspector(el.dataset.templateTask));
  document.querySelector('#project-back').onclick=()=>setPage('tasks');
  document.querySelector('#project-add').onclick=openForm;
  document.querySelector('#template-help').onclick=()=>showProjectPrompt(board);
  document.querySelector('#template-new').onclick=openTemplateStudio;
  document.querySelector('#template-view').onclick=()=>{projectView=projectView==='table'?'board':'table';render()};
  bindProjectLinks();
}
function syncTemplateFields(){
  const form=document.querySelector('#task-form');
  let host=document.querySelector('#custom-template-fields');
  if(!host){host=document.createElement('fieldset');host.id='custom-template-fields';form.querySelector('#application-fields').before(host)}
  const board=tasks.find(t=>t.id===form.elements.project.value&&t.kind==='board');
  const fields=form.elements.kind.value==='board'?[]:templateFields(board);
  host.classList.toggle('hidden',!fields.length);
  const signature=(board?.id||'')+':'+editingTaskId+':'+JSON.stringify(fields);
  if(host.dataset.signature===signature)return;
  host.dataset.signature=signature;
  const item=tasks.find(t=>t.id===editingTaskId);
  host.innerHTML=fields.length?'<legend>'+esc(board.template.name)+'</legend>'+fields.map(f=>{
    const value=item?.customValues?.[f.key],name='custom.'+f.key;
    if(f.type==='select')return '<label>'+esc(f.label)+'<select name="'+name+'"><option value="">未设置</option>'+f.options.map(v=>'<option value="'+esc(v)+'" '+(v===value?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>';
    if(f.type==='longtext')return '<label>'+esc(f.label)+'<textarea name="'+name+'" maxlength="6000">'+esc(value||'')+'</textarea></label>';
    return '<label>'+esc(f.label)+'<input name="'+name+'" type="'+({number:'number',date:'date',time:'time',checkbox:'checkbox',url:'url'}[f.type]||'text')+'" '+(f.type==='number'?'step="any" ':'')+(f.type==='checkbox'?(value===true?'checked':''):'value="'+esc(value??'')+'"')+'></label>';
  }).join(''):'';
}
function collectTemplateValues(formData){
  const form=document.querySelector('#task-form');
  const board=tasks.find(t=>t.id===form.elements.project.value&&t.kind==='board');
  if(form.elements.kind.value==='board'||!board?.template)return;
  const values={};
  templateFields(board).forEach(f=>{
    const input=form.elements.namedItem('custom.'+f.key);
    if(!input)return;
    values[f.key]=f.type==='checkbox'?input.checked:f.type==='number'&&input.value!==''?Number(input.value):input.value;
    formData.delete('custom.'+f.key);
  });
  formData.set('valuesJson',JSON.stringify(values));
}
function renderTemplateInspector(task){
  const board=tasks.find(t=>t.id===task.project&&t.template);
  if(!board)return;
  const host=document.querySelector('#inspect-application');
  host.innerHTML='<div class="inspect-section"><b>'+esc(board.template.name)+'</b><dl>'+templateFields(board).map(f=>'<div><dt>'+esc(f.label)+'</dt><dd>'+esc(templateValue(task.customValues?.[f.key])||'未设置')+'</dd></div>').join('')+'</dl></div>'+host.innerHTML;
}
let templateJob='',templatePoll=null,templateSubmitting=false;
function templateStatus(message,error=false){const host=document.querySelector('#template-status');if(host){host.textContent=message;host.classList.toggle('template-error',error)}}
function templateSend(action,extra={}){
  if(!nativeStore()){templateStatus('请在 Planknot 原生 App 中使用模板与 Codex。',true);return false}
  nativeStore().postMessage({action,...extra});return true;
}
function templateSetBusy(busy){templateSubmitting=busy;document.querySelectorAll('#template-studio button[type=submit],#template-create-preset').forEach(el=>el.disabled=busy)}
function closeTemplateStudio(){document.querySelector('#template-studio').close()}
function openTemplateStudio(){
  const studio=document.querySelector('#template-studio');if(!studio.open)studio.showModal();
  if(!templateSubmitting&&!templateJob)templateStatus('');
  const category=document.querySelector('#template-category');
  category.innerHTML=categories.map(c=>'<option>'+esc(c)+'</option>').join('');category.value=categories.includes('工具')?'工具':categories[0];
  templateSend('templateCatalog');
  if(templateJob)templateSend('templateStatus',{jobId:templateJob});
  document.querySelector('#template-request').focus();
}
window.todoTemplateReceive=data=>{
  if(data.templates){
    const select=document.querySelector('#template-preset');
    const previous=select.value;
    select.innerHTML=data.templates.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>').join('');
    if([...select.options].some(o=>o.value===previous))select.value=previous;
  }
  if(data.error){templateSetBusy(false);templateStatus(data.error,true);return}
  if(data.boardId&&!data.state){templateSetBusy(false);window.todoTemplatePendingBoard=data.boardId;templateOpenPending();requestTasks();return}
  if(!data.state)return;
  templateStatus(data.message,data.state==='failed');
  if(data.state==='running'){
    templateJob=data.jobId;localStorage.setItem('planknot.templateJob',templateJob);templateSetBusy(true);
    if(!templatePoll)templatePoll=setInterval(()=>templateSend('templateStatus',{jobId:templateJob}),2000);
  }else{
    clearInterval(templatePoll);templatePoll=null;templateSetBusy(false);
    localStorage.removeItem('planknot.templateJob');templateJob='';
    if(data.state==='succeeded'){window.todoTemplatePendingBoard=data.boardId;templateOpenPending();requestTasks()}
  }
};
function templateOpenPending(){
  const id=window.todoTemplatePendingBoard;
  if(id&&tasks.some(t=>t.id===id)){window.todoTemplatePendingBoard='';closeTemplateStudio();openProject(id)}
}
document.addEventListener('DOMContentLoaded',()=>{
  const nav=document.querySelector('#project-nav');
  const button=document.createElement('button');button.className='nav template-launch';button.id='open-template-studio';button.textContent='＋ 模板 / AI 定制';button.onclick=openTemplateStudio;nav.after(button);
  const modal=document.createElement('dialog');modal.id='template-studio';modal.setAttribute('aria-label','定制你的板块');
  modal.innerHTML='<form class="task-form" id="template-studio-form"><div class="form-head"><div><span>MAKE IT YOURS</span><h2>定制你的板块</h2></div><button type="button" id="template-close" aria-label="关闭模板定制">×</button></div><p class="project-intro">从现成模板开始，或描述你的工作方式，让 Codex 帮你搭好。</p><div class="form-grid"><label>板块名称<input id="template-title" maxlength="160" placeholder="例如：日本旅行计划"></label><label>分类<select id="template-category"></select></label></div><section class="template-preset-section"><label>模板库<select id="template-preset"><option value="application">申请追踪</option><option value="travel">旅行行程</option><option value="project">通用项目</option></select></label><button type="button" id="template-create-preset">使用这个模板</button></section><label>你想怎么用这个板块？<textarea id="template-request" rows="5" minlength="4" maxlength="12000" placeholder="例如：做一个 5 天的东京行程，按天分组，每项有时间、地点、交通和费用。日期还没定，先留空。"></textarea></label><p class="form-note">提交后由本机 Codex CLI 使用你已登录的模型处理需求，可能消耗额度。只发送本次描述和模板规范；生成的安排会标为建议，供你确认。</p><p id="template-status" role="status" aria-live="polite"></p><div class="form-actions"><button type="submit">发送给 Codex，生成板块</button></div></form>';
  document.body.append(modal);
  document.querySelector('#template-close').onclick=closeTemplateStudio;
  document.querySelector('#template-create-preset').onclick=()=>{if(templateSubmitting)return;if(templateSend('installTemplatePreset',{preset:document.querySelector('#template-preset').value,title:document.querySelector('#template-title').value,category:document.querySelector('#template-category').value})){templateSetBusy(true);templateStatus('正在创建板块…')}};
  document.querySelector('#template-studio-form').onsubmit=e=>{
    e.preventDefault();if(templateSubmitting)return;
    const request=document.querySelector('#template-request').value.trim();
    if(request.length<4){templateStatus('请描述希望有哪些内容、字段或分组。',true);return}
    if(templateSend('generateTemplate',{request,title:document.querySelector('#template-title').value,category:document.querySelector('#template-category').value})){templateSetBusy(true);templateStatus('正在连接本机 Codex…')}
  };
  templateJob=localStorage.getItem('planknot.templateJob')||'';
  if(templateJob)templateSend('templateStatus',{jobId:templateJob});
});
