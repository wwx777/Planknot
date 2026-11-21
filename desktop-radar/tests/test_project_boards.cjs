const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');

function fixture(board,children=[]){
  const elements=new Map();
  const element=s=>{if(!elements.has(s))elements.set(s,{innerHTML:'',value:'',textContent:'',classList:{remove(){},add(){}},focus(){},querySelectorAll(){return []}});return elements.get(s)};
  const tasks=[board,...children];
  const ctx=vm.createContext({document:{querySelector:element,querySelectorAll:()=>[],addEventListener(){},body:{classList:{remove(){}}}},window:{},tasks,live:()=>tasks,activeProject:board.id,projectFilter:'all',projectView:'board',storeRevision:1,page:'tasks',lanes:['临近 / 已过','进行中','等待外部','待核实','已完成'],esc:s=>String(s||''),sourceHref:s=>s||'#',openForm(){},render(){},mailTrackingLabel:()=>'',setPage(){}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../project-boards.js'),'utf8'),ctx);
  return {ctx,element,run:code=>vm.runInContext(code,ctx)};
}

test('generic board in application category has ordinary stats, cards, table and agent instructions',()=>{
  const f=fixture({id:'CUSTOM',kind:'board',boardType:'project',cat:'申请',title:'装修计划'},[{id:'ITEM',project:'CUSTOM',title:'挑选桌子',lane:'进行中',detail:'比较尺寸'}]);
  f.run('renderProjects()');
  assert.match(f.element('#project-panel').innerHTML,/等待外部/);
  assert.doesNotMatch(f.element('#project-panel').innerHTML,/投递|面试|等待回复/);
  assert.match(f.element('#project-content').innerHTML,/挑选桌子/);
  assert.doesNotMatch(f.element('#project-content').innerHTML,/投递|查收|联系人/);
  f.run("projectView='table';renderProjects()");
  assert.match(f.element('#project-content').innerHTML,/<th>事项<\/th>/);
  f.run('showProjectPrompt(tasks[0])');
  assert.match(f.element('#prompt-text').value,/--project CUSTOM/);
  assert.doesNotMatch(f.element('#prompt-text').value,/导师|面试|投递/);
});

test('generic filters use task status and completion',()=>{
  const f=fixture({id:'B',kind:'board',boardType:'project',cat:'工具',title:'项目'},[
    {id:'A',project:'B',title:'进行项',lane:'进行中'},
    {id:'W',project:'B',title:'等待项',lane:'等待外部'},
    {id:'D',project:'B',title:'完成项',lane:'已完成',completed:true}]);
  for(const [filter,expected,absent] of [['waiting','等待项','进行项'],['ended','完成项','等待项'],['action','进行项','完成项']]){
    f.run(`projectFilter='${filter}';renderProjects()`);
    assert.ok(f.element('#project-content').innerHTML.includes(expected));
    assert.ok(!f.element('#project-content').innerHTML.includes(absent));
  }
});

test('custom application board works in a non-application category and legacy boards retain compatibility',()=>{
  const f=fixture({id:'CUSTOM',kind:'board',boardType:'application',cat:'科研',title:'自定义申请'});
  assert.equal(f.run("isApplicationProject('CUSTOM')"),true);
  assert.equal(f.run("isApplicationBoard({cat:'申请'})"),true);
  assert.equal(f.run("isApplicationBoard({cat:'申请',boardType:'project'})"),false);
  f.run('renderProjects();showProjectPrompt(tasks[0])');
  assert.match(f.element('#project-panel').innerHTML,/添加申请/);
  assert.match(f.element('#prompt-text').value,/--interviews-json/);
});

test('mail eligibility follows the parent board type, with standalone application compatibility',()=>{
  const f=fixture({id:'CUSTOM',kind:'board',boardType:'project',cat:'申请',title:'项目'});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../mail-link.js'),'utf8'),f.ctx);
  assert.equal(f.run("isMailApplication({project:'CUSTOM',cat:'申请'})"),false);
  f.run("tasks[0].boardType='application';tasks[0].cat='科研'");
  assert.equal(f.run("isMailApplication({project:'CUSTOM',cat:'科研'})"),true);
  assert.equal(f.run("isMailApplication({cat:'申请'})"),true);
});
