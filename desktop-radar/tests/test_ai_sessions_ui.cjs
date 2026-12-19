const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const scriptPath = path.resolve(__dirname, '..', 'ai-sessions.js');
const code = fs.readFileSync(scriptPath, 'utf8');

const storage = new Map();
const sandbox = {
  window: {},
  document: {
    addEventListener() {},
    querySelector() { return null; },
    activeElement: null,
  },
  localStorage: {
    getItem(k) { return storage.has(k) ? storage.get(k) : null; },
    setItem(k, v) { storage.set(k, String(v)); },
  },
  setTimeout,
  clearTimeout,
  console,
  page: 'tasks',
  nativeStore: () => null,
};
sandbox.globalThis = sandbox;

vm.runInNewContext(code, sandbox);
const helpers = sandbox.window.__planknotAiHelpers;

assert.equal(helpers.formatAge(10), '刚刚');
assert.equal(helpers.formatAge(180), '3m');
assert.equal(helpers.formatAge(7200), '2h');
assert.equal(helpers.formatAge(172800), '2d');

const mdHtml = helpers.renderLightMarkdown('## 结论\n- 修复 `<script>alert(1)</script>`\n- **完成**\n```py\nprint(1)\n```');
assert.ok(mdHtml.includes('<div class="ai-md-h">结论</div>'));
assert.ok(mdHtml.includes('<strong>完成</strong>'));
assert.ok(mdHtml.includes('<pre class="ai-md-code"><code>print(1)</code></pre>'));
assert.ok(!mdHtml.includes('<script>alert(1)</script>'));
assert.ok(mdHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

assert.equal(helpers.isSessionUnread({ id: 's1', status: 'waiting', updatedTs: 1000 }), true);
sandbox.window.todoAiMarkRead('s1', 1000);
assert.equal(helpers.isSessionUnread({ id: 's1', status: 'waiting', updatedTs: 1000 }), false);
assert.equal(helpers.isSessionUnread({ id: 's1', status: 'waiting', updatedTs: 1020 }), true);

console.log('test_ai_sessions_ui.cjs passed');
