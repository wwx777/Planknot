const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function fixture(){
  const nodes=new Map();
  const node=s=>{if(!nodes.has(s))nodes.set(s,{value:'',innerHTML:'',textContent:'',querySelectorAll:()=>[],classList:{toggle(){},add(){},remove(){}}});return nodes.get(s)};
  const ctx=vm.createContext({document:{querySelector:node,querySelectorAll:()=>[],addEventListener(){}},window:{},projectView:'board',esc:s=>String(s??'').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),openForm(){},bindProjectLinks(){},tasks:[],editingTaskId:''});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../template-boards.js'),'utf8'),ctx);
  return {ctx,node,run:code=>vm.runInContext(code,ctx)};
}
test('itinerary orders numeric days and time, and escapes generated text',()=>{
  const f=fixture();
  const template=JSON.parse(fs.readFileSync(path.join(__dirname,'../templates/travel.json'),'utf8')).template;
  f.ctx.board={id:'B',template};
  f.ctx.items=[{id:'A',title:'Late',customValues:{day:10,startTime:'10:00'}},{id:'B',title:'Morning',customValues:{day:2,startTime:'09:00'}},{id:'C',title:'<script>bad</script>',customValues:{day:2,startTime:'14:00'}}];
  f.run('renderTemplateBoard(board,items)');
  const html=f.node('#project-content').innerHTML;
  assert.ok(html.indexOf('Morning')<html.indexOf('Late'));
  assert.ok(html.indexOf('Morning')<html.indexOf('&lt;script&gt;'));
  assert.ok(!html.includes('<script>'));
  f.run("projectView='table';renderTemplateBoard(board,items)");
  assert.match(f.node('#project-content').innerHTML,/<th>交通<\/th>/);
});
test('custom field form serialization preserves number and checkbox types',()=>{
  const f=fixture();
  f.ctx.tasks=[{id:'B',kind:'board',template:{fields:[{key:'day',type:'number'},{key:'reserved',type:'checkbox'}]}}];
  f.node('#task-form').elements={project:{value:'B'},kind:{value:'task'},namedItem:k=>k==='custom.day'?{value:'3'}:{checked:false}};
  f.ctx.data=new Map([['custom.day','3'],['custom.reserved','on']]);
  f.run('collectTemplateValues(data)');
  assert.deepEqual(JSON.parse(f.ctx.data.get('valuesJson')),{day:3,reserved:false});
  assert.ok(!f.ctx.data.has('custom.day'));
});
test('reopening idle template studio clears stale status but preserves running progress',()=>{
  const f=fixture();
  f.ctx.categories=['工具'];f.ctx.nativeStore=()=>({postMessage(){}});
  f.node('#template-studio').showModal=()=>{};
  f.node('#template-request').focus=()=>{};
  f.node('#template-status').textContent='正在创建板块…';
  f.run('openTemplateStudio()');
  assert.equal(f.node('#template-status').textContent,'');
  f.node('#template-status').textContent='Codex 正在设计模板…';
  f.run('templateSubmitting=true;openTemplateStudio()');
  assert.equal(f.node('#template-status').textContent,'Codex 正在设计模板…');
});
