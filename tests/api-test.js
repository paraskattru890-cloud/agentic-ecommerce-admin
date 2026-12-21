'use strict';
/**
 * End-to-end API tests. Starts the server on a test port with a temp
 * database, then verifies: human auth, RBAC, CRUD, prompt CRUD,
 * prompt dashboard, Excel export/import round-trip, agent JSON,
 * agent RBAC denial, and MCP tools/list + tools/call.
 * Run: npm test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.PORT = '4199';
process.env.DATA_FILE = path.join(os.tmpdir(), 'stride-test-' + Date.now() + '.json');
const { server } = require('../backend/server');
const BASE = 'http://localhost:4199';

let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}
async function call(method, route, { token, apiKey, body } = {}) {
  const res = await fetch(BASE + route, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(apiKey ? { 'X-Api-Key': apiKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* binary/csv */ }
  return { status: res.status, json, text, headers: res.headers };
}

(async () => {
  await new Promise(r => server.listen(4199, r));
  console.log('STRIDE Agentic Admin — API tests\n');

  const health = await call('GET', '/api/health');
  check('health endpoint', health.json.ok === true);

  const bad = await call('POST', '/api/auth/login', { body: { email: 'admin@stride.demo', password: 'wrong' } });
  check('wrong password rejected (401)', bad.status === 401);

  const admin = (await call('POST', '/api/auth/login', { body: { email: 'admin@stride.demo', password: 'admin123' } })).json;
  check('admin login', !!admin.token && admin.user.role === 'admin');
  const analyst = (await call('POST', '/api/auth/login', { body: { email: 'analyst@stride.demo', password: 'analyst123' } })).json;
  check('analyst login', !!analyst.token);

  const noAuth = await call('GET', '/api/products');
  check('unauthenticated request blocked (401)', noAuth.status === 401);

  const dash = await call('GET', '/api/dashboard', { token: admin.token });
  check('dashboard summary', dash.json.totalProducts >= 14 && dash.json.revenue > 0 && dash.json.salesByCategory.length >= 3);

  const created = await call('POST', '/api/products', { token: admin.token, body: { name: 'Test Shoe', sku: 'STR-TEST', price: 2999, stock: 25, category: 'Footwear' } });
  check('create product', created.status === 201 && created.json.product.sku === 'STR-TEST');

  const analystWrite = await call('POST', '/api/products', { token: analyst.token, body: { name: 'Nope', price: 1 } });
  check('analyst cannot write (403 RBAC)', analystWrite.status === 403);

  const promptAdd = await call('POST', '/api/prompt', { token: admin.token, body: { prompt: 'Add product "Prompt Shoe" price 4999 stock 40 category Footwear' } });
  check('prompt CRUD: add', promptAdd.json.type === 'product' && promptAdd.json.product.stock === 40);

  const promptStock = await call('POST', '/api/prompt', { token: admin.token, body: { prompt: 'Set stock of STR-TEST to 77' } });
  check('prompt CRUD: update stock', promptStock.json.product.stock === 77);

  const promptDash = await call('POST', '/api/prompt', { token: admin.token, body: { prompt: 'Build a dashboard of sales by category' } });
  check('prompt dashboard', promptDash.json.type === 'dashboard' && promptDash.json.focus === 'category');

  const promptLow = await call('POST', '/api/prompt', { token: admin.token, body: { prompt: 'Show low stock products' } });
  check('prompt low-stock list', promptLow.json.type === 'list' && promptLow.json.items.length > 0);

  const xlsxRes = await fetch(BASE + '/api/export/inventory.xlsx', { headers: { Authorization: 'Bearer ' + admin.token } });
  const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
  check('Excel export is a real .xlsx (PK zip)', xlsxBuf.slice(0, 2).toString() === 'PK' && xlsxBuf.length > 1000);

  const csv = 'sku,name,category,price,stock\nSTR-IMP,Imported Shoe,Footwear,3999,33\n';
  const imp = await call('POST', '/api/import', { token: admin.token, body: { filename: 'inventory.csv', contentBase64: Buffer.from(csv).toString('base64') } });
  check('CSV import creates product', imp.json.result.created === 1);

  const impXlsx = await call('POST', '/api/import', { token: admin.token, body: { filename: 'inventory.xlsx', contentBase64: xlsxBuf.toString('base64') } });
  check('XLSX import round-trip (updates existing SKUs)', impXlsx.json.result.updated >= 14, JSON.stringify(impXlsx.json));

  const agentLogin = await call('POST', '/api/agent/login', { body: { agentId: 'agent-reader', apiKey: 'demo-agent-reader-key' } });
  check('agent login', !!agentLogin.json.token && agentLogin.json.agent.role === 'agent_read');

  const catalog = await call('GET', '/agent/v1/catalog', { token: agentLogin.json.token });
  check('agent JSON catalog', catalog.json.count >= 14 && Array.isArray(catalog.json.products));

  const agentWrite = await call('POST', '/agent/v1/products', { token: agentLogin.json.token, body: { name: 'Agent Nope', price: 1 } });
  check('read-only agent cannot write (403)', agentWrite.status === 403);

  const mcpList = await call('POST', '/mcp', { apiKey: 'demo-agent-reader-key', body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
  check('MCP tools/list', mcpList.json.result.tools.length === 8);

  const mcpDash = await call('POST', '/mcp', { apiKey: 'demo-agent-reader-key', body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_dashboard', arguments: {} } } });
  check('MCP get_dashboard tool call', mcpDash.json.result.structuredContent.revenue > 0);

  const mcpDelete = await call('POST', '/mcp', { apiKey: 'demo-agent-reader-key', body: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'delete_product', arguments: { ref: 'STR-TEST' } } } });
  check('MCP RBAC blocks read-only delete', mcpDelete.json.result.isError === true);

  const promptDelete = await call('POST', '/api/prompt', { token: admin.token, body: { prompt: 'Delete product STR-TEST' } });
  check('prompt CRUD: delete', /Deleted/.test(promptDelete.json.message));

  console.log(`\n${passed} passed, ${failed} failed`);
  server.close();
  fs.rmSync(process.env.DATA_FILE, { force: true });
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
