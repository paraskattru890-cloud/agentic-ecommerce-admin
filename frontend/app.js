'use strict';
const $ = s => document.querySelector(s);
const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN');
let token = localStorage.getItem('stride_token') || '';
let me = null;
let agentToken = '';
let editingSku = null;

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('Request failed: ' + res.status));
  return data;
}
function toast(msg, isError) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast' + (isError ? ' error-toast' : '');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.add('hidden'), 2600);
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const statusBadge = p => `<span class="badge ${p.status}">${p.status.replace(/_/g, ' ')}</span>`;

/* ---------- auth ---------- */
const DEMO = {
  admin: ['admin@stride.demo', 'admin123'],
  manager: ['manager@stride.demo', 'manager123'],
  analyst: ['analyst@stride.demo', 'analyst123'],
};
document.querySelectorAll('[data-role]').forEach(btn => btn.onclick = () => {
  const [email, pw] = DEMO[btn.dataset.role];
  $('#loginEmail').value = email; $('#loginPassword').value = pw;
  doLogin();
});
$('#loginBtn').onclick = doLogin;
$('#loginPassword').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
async function doLogin() {
  try {
    const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: $('#loginEmail').value.trim(), password: $('#loginPassword').value }) });
    token = data.token; me = data.user;
    localStorage.setItem('stride_token', token);
    enterApp();
  } catch (e) { $('#loginError').textContent = e.message; }
}
$('#logoutBtn').onclick = () => { token = ''; me = null; localStorage.removeItem('stride_token'); location.reload(); };

function enterApp() {
  $('#loginView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  $('#sideUserName').textContent = me.name;
  $('#sideUserRole').textContent = me.role.replace(/_/g, ' ') + ' · ' + me.email;
  loadDashboard(); loadProducts(); loadSales(); loadMcp(); loadRbac(); loadAudit();
}

/* ---------- navigation ---------- */
const TITLES = {
  dashboard: ['Dashboard', 'Live inventory & sales overview'],
  products: ['Products & Inventory', 'Catalogue, stock levels and CRUD'],
  sales: ['Sales', 'Recent orders across channels'],
  prompt: ['Prompt Console', 'CRUD, dashboards, uploads & downloads by prompt'],
  excel: ['Excel Import / Export', '.xlsx and .csv inventory & sales files'],
  agent: ['Agent JSON & Auth', 'Agent login and JSON serving for AI agents'],
  mcp: ['MCP Server', 'Tools external AI agents can call'],
  rbac: ['Users & RBAC', 'Human roles, agent roles and permissions'],
  audit: ['Audit Log', 'Every human, prompt, agent and MCP action'],
  setup: ['Setup Workflow', 'Brand URL + database upload → base site + agentic site'],
};
function showView(name) {
  document.querySelectorAll('#mainNav button').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  Object.keys(TITLES).forEach(v => $('#view-' + v).classList.toggle('hidden', v !== name));
  $('#viewTitle').textContent = TITLES[name][0];
  $('#viewSub').textContent = TITLES[name][1];
  $('#toast').classList.add('hidden');
  window.scrollTo({ top: 0 });
}
document.querySelectorAll('#mainNav button').forEach(b => b.onclick = () => showView(b.dataset.view));
$('#quickPromptBtn').onclick = () => { showView('prompt'); $('#promptInput').focus(); };
$('#globalSearch').addEventListener('input', e => { showView('products'); loadProducts(e.target.value); });

/* ---------- dashboard ---------- */
function renderDashboard(s) {
  $('#kpiGrid').innerHTML = [
    ['Revenue (30 days)', inr(s.revenue), s.orders + ' orders · AOV ' + inr(s.avgOrderValue), ''],
    ['Units sold', s.unitsSold.toLocaleString('en-IN'), 'across all channels', ''],
    ['Inventory value', inr(s.inventoryValue), s.totalStock.toLocaleString('en-IN') + ' units in stock', ''],
    ['Low-stock alerts', s.lowStock, 'of ' + s.totalProducts + ' products need reorder', s.lowStock ? 'alert' : ''],
  ].map(([label, value, delta, cls]) => `<div class="kpi ${cls}"><div class="label">${label}</div><div class="value">${value}</div><div class="delta">${delta}</div></div>`).join('');

  const maxTrend = Math.max(...s.revenueTrend.map(d => d.amount), 1);
  $('#trendChart').innerHTML = s.revenueTrend.map(d =>
    `<div class="bar-col" title="${d.date}: ${inr(d.amount)}"><div class="bar" style="height:${Math.max(4, d.amount / maxTrend * 100)}%"></div><span>${d.date.slice(8)}</span></div>`).join('');

  const maxCat = Math.max(...s.salesByCategory.map(c => c.amount), 1);
  $('#categoryChart').innerHTML = s.salesByCategory.map((c, i) =>
    `<div class="hrow"><span>${esc(c.category)}</span><div class="track"><div class="fill ${i === 0 ? 'volt' : ''}" style="width:${c.amount / maxCat * 100}%"></div></div><b>${inr(c.amount)}</b></div>`).join('');

  $('#topProducts').innerHTML = s.topProducts.map((p, i) =>
    `<div class="list-row"><span><b>${i + 1}.</b> ${esc(p.name)} <span class="muted">(${p.sku})</span></span><span>${p.sold} sold · <b>${inr(p.revenue)}</b></span></div>`).join('');

  $('#lowStockList').innerHTML = s.lowStockItems.length
    ? s.lowStockItems.map(p => `<div class="list-row"><span>${esc(p.name)} <span class="muted">(${p.sku})</span></span><span>${statusBadge(p)} <b>${p.stock} left</b></span></div>`).join('')
    : '<p class="muted">All products are well stocked. 🎉</p>';
}
async function loadDashboard() {
  try { renderDashboard(await api('/api/dashboard')); }
  catch (e) { toast(e.message, true); }
}

/* ---------- products ---------- */
async function loadProducts(search = '') {
  try {
    const cat = $('#categoryFilter').value;
    const { products } = await api('/api/products?search=' + encodeURIComponent(search) + '&category=' + encodeURIComponent(cat));
    $('#productsTable').innerHTML =
      '<tr><th>SKU</th><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th>Status</th><th>Value</th><th></th></tr>' +
      products.map(p => `<tr>
        <td><code>${p.sku}</code></td>
        <td><b>${esc(p.name)}</b><div class="muted small">${esc(p.size)} · ${esc(p.colour)}</div></td>
        <td>${esc(p.category)}</td><td>${inr(p.price)}</td><td><b>${p.stock}</b></td>
        <td>${statusBadge(p)}</td><td>${inr(p.inventoryValue)}</td>
        <td class="row-actions"><button data-edit="${p.sku}">Edit</button><button class="danger" data-del="${p.sku}">Delete</button></td></tr>`).join('');
    document.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => startEdit(products.find(p => p.sku === b.dataset.edit)));
    document.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      if (!confirm('Delete ' + b.dataset.del + '?')) return;
      try { await api('/api/products/' + b.dataset.del, { method: 'DELETE' }); toast('Deleted ' + b.dataset.del); refreshAll(); }
      catch (e) { toast(e.message, true); }
    });
  } catch (e) { toast(e.message, true); }
}
$('#categoryFilter').onchange = () => loadProducts($('#globalSearch').value);
function startEdit(p) {
  editingSku = p.sku;
  $('#productFormTitle').textContent = 'Edit ' + p.sku;
  const form = $('#productForm');
  ['name', 'sku', 'category', 'price', 'stock', 'size', 'colour'].forEach(k => form.elements[k].value = p[k]);
  form.elements.sku.disabled = true;
  $('#productFormCard').classList.remove('hidden');
  $('#productFormCard').scrollIntoView({ behavior: 'smooth' });
}
$('#addProductBtn').onclick = () => {
  editingSku = null;
  $('#productForm').reset(); $('#productForm').elements.sku.disabled = false;
  $('#productFormTitle').textContent = 'Add product';
  $('#productFormCard').classList.remove('hidden');
  $('#productFormCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('#productForm').elements.name.focus();
};
$('#cancelProductBtn').onclick = () => $('#productFormCard').classList.add('hidden');
$('#productForm').onsubmit = async e => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target).entries());
  data.price = Number(data.price); data.stock = Number(data.stock);
  if (!data.sku) delete data.sku;
  try {
    if (editingSku) await api('/api/products/' + editingSku, { method: 'PUT', body: JSON.stringify(data) });
    else await api('/api/products', { method: 'POST', body: JSON.stringify(data) });
    toast('Product saved'); $('#productFormCard').classList.add('hidden'); refreshAll();
  } catch (err) { toast(err.message, true); }
};

/* ---------- sales ---------- */
async function loadSales() {
  try {
    const { sales } = await api('/api/sales');
    $('#salesTable').innerHTML = '<tr><th>Order</th><th>Date</th><th>Product</th><th>Qty</th><th>Amount</th><th>Channel</th></tr>' +
      sales.slice(0, 25).map(s => `<tr><td><code>${s.id}</code></td><td>${s.date}</td><td>${esc(s.product)} <span class="muted">(${s.sku})</span></td><td>${s.qty}</td><td><b>${inr(s.amount)}</b></td><td>${esc(s.channel)}</td></tr>`).join('');
  } catch (e) { /* analyst+ can read; ignore */ }
}
function refreshAll() { loadDashboard(); loadProducts($('#globalSearch').value); loadSales(); loadAudit(); }

/* ---------- prompt console ---------- */
const EXAMPLES = [
  'Add product "Trail Runner X" price 4999 stock 40 category Footwear',
  'Set stock of STR-004 to 80',
  'Increase stock of STR-013 by 50',
  'Show low stock products',
  'Build a dashboard of sales by category',
  'Show top products dashboard',
  'Download inventory as Excel',
  'Upload inventory file',
  'List Footwear products',
  'help',
];
$('#promptExamples').innerHTML = EXAMPLES.map(p => `<button>${esc(p)}</button>`).join('');
document.querySelectorAll('#promptExamples button').forEach(b => b.onclick = () => { $('#promptInput').value = b.textContent; runPrompt(); });
$('#runPromptBtn').onclick = runPrompt;
$('#promptInput').addEventListener('keydown', e => { if (e.key === 'Enter') runPrompt(); });

async function downloadFile(path) {
  const res = await fetch(path, { headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) throw new Error('Download failed (' + res.status + ')');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = path.split('/').pop();
  a.click();
  URL.revokeObjectURL(a.href);
}
async function runPrompt() {
  const prompt = $('#promptInput').value.trim();
  if (!prompt) return;
  const box = $('#promptResult');
  box.innerHTML = '<p class="muted">Running…</p>';
  try {
    const r = await api('/api/prompt', { method: 'POST', body: JSON.stringify({ prompt }) });
    let html = `<p><b>✓ ${esc(r.message)}</b></p>`;
    if (r.type === 'list') {
      html += r.items.length
        ? '<div class="table-wrap"><table><tr><th>SKU</th><th>Product</th><th>Price</th><th>Stock</th><th>Status</th></tr>' +
          r.items.map(p => `<tr><td><code>${p.sku}</code></td><td>${esc(p.name)}</td><td>${inr(p.price)}</td><td>${p.stock}</td><td>${statusBadge(p)}</td></tr>`).join('') + '</table></div>'
        : '<p class="muted">No matching products.</p>';
    }
    if (r.type === 'product') html += `<pre class="code">${esc(JSON.stringify(r.product, null, 2))}</pre>`;
    if (r.type === 'dashboard') {
      const s = r.data;
      html += `<div class="kpi-grid">
        <div class="kpi"><div class="label">Revenue</div><div class="value">${inr(s.revenue)}</div></div>
        <div class="kpi"><div class="label">Units sold</div><div class="value">${s.unitsSold}</div></div>
        <div class="kpi"><div class="label">Inventory value</div><div class="value">${inr(s.inventoryValue)}</div></div>
        <div class="kpi"><div class="label">Low stock</div><div class="value">${s.lowStock}</div></div></div>`;
      if (r.focus === 'category' || r.focus === 'overview') {
        const max = Math.max(...s.salesByCategory.map(c => c.amount), 1);
        html += '<h3>Sales by category</h3>' + s.salesByCategory.map(c =>
          `<div class="hrow"><span>${esc(c.category)}</span><div class="track"><div class="fill volt" style="width:${c.amount / max * 100}%"></div></div><b>${inr(c.amount)}</b></div>`).join('');
      }
      if (r.focus === 'top') html += '<h3>Top products</h3>' + s.topProducts.map(p => `<div class="list-row"><span>${esc(p.name)}</span><b>${p.sold} sold</b></div>`).join('');
      if (r.focus === 'lowstock') html += '<h3>Needs reorder</h3>' + s.lowStockItems.map(p => `<div class="list-row"><span>${esc(p.name)}</span><b>${p.stock} left</b></div>`).join('');
      if (r.focus === 'trend') {
        const max = Math.max(...s.revenueTrend.map(d => d.amount), 1);
        html += '<h3>Revenue trend</h3><div class="bars">' + s.revenueTrend.map(d =>
          `<div class="bar-col"><div class="bar" style="height:${Math.max(4, d.amount / max * 100)}%"></div><span>${d.date.slice(8)}</span></div>`).join('') + '</div>';
      }
    }
    box.innerHTML = html;
    if (r.type === 'download') await downloadFile(r.url);
    if (r.type === 'upload') { showView('excel'); toast('Choose your .xlsx / .csv file to import'); }
    refreshAll();
  } catch (e) {
    box.innerHTML = `<p class="error">✗ ${esc(e.message)}</p>`;
  }
}

/* ---------- excel ---------- */
$('#importBtn').onclick = async () => {
  const file = $('#importFile').files[0];
  if (!file) return toast('Choose a file first', true);
  const buf = await file.arrayBuffer();
  let binary = '';
  new Uint8Array(buf).forEach(b => binary += String.fromCharCode(b));
  try {
    const r = await api('/api/import', { method: 'POST', body: JSON.stringify({ filename: file.name, contentBase64: btoa(binary) }) });
    $('#importResult').textContent = `✓ Imported ${file.name}: ${r.result.created} created, ${r.result.updated} updated, ${r.result.skipped} skipped.`;
    toast('Import complete'); refreshAll();
  } catch (e) { $('#importResult').textContent = '✗ ' + e.message; }
};
document.querySelectorAll('[data-export]').forEach(b => b.onclick = async () => {
  try { await downloadFile('/api/export/' + b.dataset.export); toast('Downloading ' + b.dataset.export); }
  catch (e) { toast(e.message, true); }
});

/* ---------- agent JSON ---------- */
const ENDPOINTS = ['/agent/v1/catalog', '/agent/v1/inventory', '/agent/v1/sales', '/agent/v1/summary', '/agent/v1/tools'];
$('#endpointList').innerHTML = ENDPOINTS.map(p => `<button data-endpoint="${p}">GET ${p}</button>`).join('');
document.querySelectorAll('[data-endpoint]').forEach(b => b.onclick = async () => {
  try {
    const headers = agentToken ? { Authorization: 'Bearer ' + agentToken } : {};
    const res = await fetch(b.dataset.endpoint, { headers: agentToken ? headers : { Authorization: 'Bearer ' + token } });
    const data = await res.json();
    $('#agentJson').textContent = JSON.stringify(data, null, 2).slice(0, 6000);
  } catch (e) { $('#agentJson').textContent = e.message; }
});
$('#agentManagerBtn').onclick = () => { $('#agentId').value = 'agent-manager'; $('#agentKey').value = 'demo-agent-manager-key'; };
$('#agentLoginBtn').onclick = async () => {
  try {
    const data = await api('/api/agent/login', { method: 'POST', body: JSON.stringify({ agentId: $('#agentId').value.trim(), apiKey: $('#agentKey').value.trim() }) });
    agentToken = data.token;
    $('#agentLoginResult').textContent = JSON.stringify({ agent: data.agent, token: data.token.slice(0, 42) + '…' }, null, 2);
    toast('Agent signed in as ' + data.agent.role);
  } catch (e) { $('#agentLoginResult').textContent = '✗ ' + e.message; }
};

/* ---------- MCP ---------- */
let mcpTools = [];
async function loadMcp() {
  try {
    const { tools } = await api('/agent/v1/tools');
    mcpTools = tools;
    $('#mcpTools').innerHTML = tools.map(t => `<div class="tool"><b>${t.name}</b> <span class="badge role">${t.requiredPermission}</span><p>${esc(t.description)}</p></div>`).join('');
    $('#mcpToolSelect').innerHTML = tools.map(t => `<option>${t.name}</option>`).join('');
  } catch (e) { /* ignore */ }
}
$('#mcpCallBtn').onclick = async () => {
  let args = {};
  try { args = JSON.parse($('#mcpArgs').value || '{}'); } catch (e) { return toast('Arguments must be valid JSON', true); }
  const res = await fetch('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (agentToken || token) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: $('#mcpToolSelect').value, arguments: args } }),
  });
  $('#mcpResult').textContent = JSON.stringify(await res.json(), null, 2).slice(0, 6000);
  refreshAll();
};

/* ---------- RBAC & audit ---------- */
async function loadRbac() {
  try {
    const data = await api('/api/users');
    $('#usersList').innerHTML = data.users.map(u => `<div class="list-row"><span><b>${esc(u.name)}</b> <span class="muted">${esc(u.email)}</span></span><span class="badge role">${u.role}</span></div>`).join('');
    $('#agentsList').innerHTML = data.agents.map(a => `<div class="list-row"><span><b>${esc(a.name)}</b> <span class="muted">${a.id} · key ${a.apiKeyHint}</span></span><span class="badge role">${a.role}</span></div>`).join('');
    const perms = ['read', 'write', 'delete', 'import', 'export', 'prompt', 'dashboard', 'users'];
    $('#permTable').innerHTML = '<tr><th>Role</th>' + perms.map(p => `<th>${p}</th>`).join('') + '</tr>' +
      Object.entries(data.permissions).map(([role, list]) => `<tr><td><b>${role}</b></td>` + perms.map(p => `<td>${list.includes(p) ? '✓' : '—'}</td>`).join('') + '</tr>').join('');
  } catch (e) {
    $('#usersList').innerHTML = '<p class="muted">Only Admin can view users &amp; agents. Your role: ' + esc(me ? me.role : '') + '</p>';
    $('#agentsList').innerHTML = ''; $('#permTable').innerHTML = '';
  }
}
async function loadAudit() {
  try {
    const { audit } = await api('/api/audit');
    $('#auditTable').innerHTML = '<tr><th>Time</th><th>Actor</th><th>Action</th><th>Detail</th></tr>' +
      audit.slice(0, 30).map(a => `<tr><td class="muted">${new Date(a.at).toLocaleString()}</td><td>${esc(a.actor)}</td><td><code>${esc(a.action)}</code></td><td>${esc(a.detail)}</td></tr>`).join('');
  } catch (e) { /* ignore */ }
}

/* ---------- setup workflow ---------- */
const SETUP_PROMPT = `You are setting up an agentic e-commerce admin system.
Inputs: BRAND_URL = <paste brand website>, DATABASE_UPLOAD = <inventory .xlsx/.csv>

1. Fetch BRAND_URL and extract the product catalogue
   (name, category, price, sizes, colours) into the product schema.
2. Import DATABASE_UPLOAD; map its columns to
   sku, name, category, price, cost, stock, reorderLevel.
3. Deploy the base admin app (this repo) and seed the database.
4. Enable the agentic version: /agent/v1/catalog, /inventory,
   /sales, /summary (JSON) behind agent login + RBAC.
5. Start the MCP server (POST /mcp + mcp-server/ stdio),
   issue one read-only and one manager agent API key.
6. Verify: prompt CRUD, prompt dashboard, Excel export,
   agent JSON fetch, and MCP get_dashboard tool call.
Output: admin URL, agent JSON base URL, MCP URL, test credentials.`;
$('#setupPromptText').textContent = SETUP_PROMPT;
$('#copySetupBtn').onclick = async () => { await navigator.clipboard.writeText(SETUP_PROMPT); toast('Setup prompt copied'); };

/* ---------- restore session ---------- */
(async () => {
  if (!token) return;
  try {
    const data = await api('/api/me');
    me = { ...data.user, permissions: data.permissions };
    enterApp();
  } catch (e) { token = ''; localStorage.removeItem('stride_token'); }
})();
