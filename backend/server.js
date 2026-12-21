'use strict';
/**
 * Agentic E-Commerce Admin & Inventory Management System
 * Zero-dependency Node.js server: admin API, prompt layer, agent JSON
 * serving, Excel/CSV import-export, human + agent RBAC, and an MCP
 * (JSON-RPC over HTTP) endpoint. Run:  node backend/server.js
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { seedData } = require('./seed');

const PORT = process.env.PORT || 4173;
const SECRET = process.env.AUTH_SECRET || 'dev-only-change-me-in-production';
const ROOT = path.join(__dirname, '..');
// On serverless hosts (Vercel) only /tmp is writable; data reseeds per instance.
const DATA_FILE = process.env.DATA_FILE || (process.env.VERCEL ? '/tmp/stride-data.json' : path.join(__dirname, 'data.json'));

/* ---------------- data store ---------------- */
let db;
function loadDb() {
  if (fs.existsSync(DATA_FILE)) {
    try { db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); return; } catch (e) { /* reseed */ }
  }
  db = seedData();
  saveDb();
}
function saveDb() { fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2)); }
loadDb();

function audit(actor, action, detail) {
  db.audit.unshift({ id: 'aud_' + crypto.randomBytes(4).toString('hex'), at: new Date().toISOString(), actor, action, detail });
  db.audit = db.audit.slice(0, 200);
  saveDb();
}

/* ---------------- auth / RBAC ---------------- */
const PERMISSIONS = {
  admin: ['read', 'write', 'delete', 'import', 'export', 'prompt', 'dashboard', 'users', 'agent'],
  inventory_manager: ['read', 'write', 'import', 'export', 'prompt', 'dashboard'],
  analyst: ['read', 'export', 'prompt', 'dashboard'],
  viewer: ['read'],
  agent_read: ['read', 'dashboard'],
  agent_manager: ['read', 'write', 'delete', 'export', 'dashboard', 'prompt'],
};
const can = (user, perm) => !!user && (PERMISSIONS[user.role] || []).includes(perm);

function signToken(payload) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 8 * 3600 * 1000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return body + '.' + sig;
}
function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    return payload.exp > Date.now() ? payload : null;
  } catch (e) { return null; }
}
function authUser(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return verifyToken(header.slice(7));
  const key = req.headers['x-api-key'];
  if (key) {
    const agent = db.agents.find(a => a.apiKey === key);
    if (agent) return { sub: agent.id, name: agent.name, role: agent.role, kind: 'agent' };
  }
  return null;
}

/* ---------------- helpers ---------------- */
function send(res, status, body, type) {
  const data = type ? body : JSON.stringify(body, null, 2);
  res.writeHead(status, {
    'Content-Type': type || 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Api-Key',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  });
  res.end(data);
}
function readBody(req) {
  return new Promise(resolve => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 12 * 1024 * 1024) req.destroy(); });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { resolve({ _raw: raw }); }
    });
  });
}
const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN');
function publicProduct(p) {
  return { ...p, status: p.stock === 0 ? 'out_of_stock' : p.stock <= p.reorderLevel ? 'low_stock' : 'in_stock', inventoryValue: p.price * p.stock };
}
function summary() {
  const products = db.products.map(publicProduct);
  const revenue = db.sales.reduce((s, x) => s + x.amount, 0);
  const units = db.sales.reduce((s, x) => s + x.qty, 0);
  const byCategory = {};
  db.sales.forEach(s => { byCategory[s.category] = (byCategory[s.category] || 0) + s.amount; });
  const byDay = {};
  db.sales.forEach(s => { byDay[s.date] = (byDay[s.date] || 0) + s.amount; });
  const soldBySku = {};
  db.sales.forEach(s => { soldBySku[s.sku] = (soldBySku[s.sku] || 0) + s.qty; });
  return {
    totalProducts: products.length,
    totalStock: products.reduce((s, p) => s + p.stock, 0),
    inventoryValue: products.reduce((s, p) => s + p.inventoryValue, 0),
    lowStock: products.filter(p => p.status !== 'in_stock').length,
    revenue, unitsSold: units,
    orders: db.sales.length,
    avgOrderValue: db.sales.length ? Math.round(revenue / db.sales.length) : 0,
    salesByCategory: Object.entries(byCategory).map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
    revenueTrend: Object.entries(byDay).sort().slice(-14).map(([date, amount]) => ({ date, amount })),
    topProducts: products.map(p => ({ sku: p.sku, name: p.name, sold: soldBySku[p.sku] || 0, revenue: (soldBySku[p.sku] || 0) * p.price }))
      .sort((a, b) => b.sold - a.sold).slice(0, 5),
    lowStockItems: products.filter(p => p.status !== 'in_stock').sort((a, b) => a.stock - b.stock),
    stockByCategory: Object.entries(products.reduce((m, p) => { m[p.category] = (m[p.category] || 0) + p.stock; return m; }, {}))
      .map(([category, stock]) => ({ category, stock })),
  };
}

/* ---------------- CSV ---------------- */
function toCsv(rows, cols) {
  const esc = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  return [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n');
}
function parseCsv(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter(r => r.some(c => c.trim() !== ''));
  if (!head) return [];
  return body.map(r => Object.fromEntries(head.map((h, i) => [h.trim().toLowerCase(), (r[i] || '').trim()])));
}

/* ---------------- XLSX (minimal, dependency-free) ---------------- */
const CRC_TABLE = (() => {
  const t = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function zipStore(files) {
  const chunks = [], central = []; let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content);
    const compressed = zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(compressed.length, 18);
    head.writeUInt32LE(data.length, 22); head.writeUInt16LE(nameBuf.length, 26);
    chunks.push(head, nameBuf, compressed);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc32(data), 16); cen.writeUInt32LE(compressed.length, 20);
    cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += head.length + nameBuf.length + compressed.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
}
const xmlEsc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function toXlsx(rows, cols) {
  const colName = i => { let s = ''; i++; while (i) { s = String.fromCharCode(65 + (i - 1) % 26) + s; i = Math.floor((i - 1) / 26); } return s; };
  const cell = (v, r, c) => typeof v === 'number'
    ? `<c r="${colName(c)}${r}"><v>${v}</v></c>`
    : `<c r="${colName(c)}${r}" t="inlineStr"><is><t>${xmlEsc(v)}</t></is></c>`;
  const sheetRows = [cols, ...rows.map(r => cols.map(c => r[c]))]
    .map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i + 1, c)).join('')}</row>`).join('');
  return zipStore({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Inventory" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`,
  });
}
function unzipEntries(buf) {
  const entries = {};
  let i = 0;
  while (i < buf.length - 4) {
    if (buf.readUInt32LE(i) !== 0x04034b50) break;
    const method = buf.readUInt16LE(i + 8);
    const compSize = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extraLen = buf.readUInt16LE(i + 28);
    const name = buf.slice(i + 30, i + 30 + nameLen).toString();
    const start = i + 30 + nameLen + extraLen;
    const comp = buf.slice(start, start + compSize);
    entries[name] = method === 8 ? zlib.inflateRawSync(comp) : comp;
    i = start + compSize;
  }
  return entries;
}
function parseXlsx(buf) {
  const entries = unzipEntries(buf);
  const shared = [];
  if (entries['xl/sharedStrings.xml']) {
    const xml = entries['xl/sharedStrings.xml'].toString();
    for (const m of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      shared.push([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
    }
  }
  const sheetName = Object.keys(entries).find(n => /xl\/worksheets\/sheet\d+\.xml/.test(n));
  if (!sheetName) throw new Error('No worksheet found in .xlsx file');
  const xml = entries[sheetName].toString();
  const rows = [];
  for (const rowMatch of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const c of rowMatch[1].matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1] || '', inner = c[2] || '';
      const type = (attrs.match(/\bt="([^"]*)"/) || [])[1];
      const ref = (attrs.match(/\br="([A-Z]+)\d+"/) || [])[1];
      const colIdx = ref ? [...ref].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1 : cells.length;
      const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      const inline = [...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join('');
      const value = type === 's' ? (shared[Number(v)] || '')
        : type === 'inlineStr' || type === 'str' ? (inline || v || '')
        : (v ?? inline ?? '');
      while (cells.length < colIdx) cells.push('');
      cells[colIdx] = value;
    }
    rows.push(cells);
  }
  const [head, ...body] = rows.filter(r => r.some(c => String(c).trim() !== ''));
  if (!head) return [];
  return body.map(r => Object.fromEntries(head.map((h, i) => [String(h).trim().toLowerCase(), String(r[i] ?? '').trim()])));
}

/* ---------------- product operations (shared by UI, prompt, agent, MCP) ---------------- */
function createProduct(input) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Product name is required');
  const sku = String(input.sku || ('STR-' + crypto.randomBytes(3).toString('hex').toUpperCase())).trim().toUpperCase();
  if (db.products.some(p => p.sku === sku)) throw new Error('SKU already exists: ' + sku);
  const product = {
    sku, name,
    category: String(input.category || 'Footwear'),
    price: Number(input.price) || 0,
    cost: Number(input.cost) || Math.round((Number(input.price) || 0) * 0.55),
    stock: Math.max(0, parseInt(input.stock, 10) || 0),
    reorderLevel: parseInt(input.reorderLevel, 10) || 15,
    size: String(input.size || 'UK 9'),
    colour: String(input.colour || input.color || 'Black'),
    createdAt: new Date().toISOString(),
  };
  db.products.unshift(product);
  saveDb();
  return publicProduct(product);
}
function findProduct(ref) {
  const q = String(ref || '').trim().toLowerCase();
  return db.products.find(p => p.sku.toLowerCase() === q) ||
    db.products.find(p => p.name.toLowerCase() === q) ||
    db.products.find(p => p.name.toLowerCase().includes(q));
}
function updateProduct(ref, patch) {
  const p = findProduct(ref);
  if (!p) throw new Error('Product not found: ' + ref);
  ['name', 'category', 'size', 'colour'].forEach(k => { if (patch[k] !== undefined) p[k] = String(patch[k]); });
  ['price', 'cost', 'stock', 'reorderLevel'].forEach(k => { if (patch[k] !== undefined) p[k] = Math.max(0, Number(patch[k]) || 0); });
  saveDb();
  return publicProduct(p);
}
function deleteProduct(ref) {
  const p = findProduct(ref);
  if (!p) throw new Error('Product not found: ' + ref);
  db.products = db.products.filter(x => x.sku !== p.sku);
  saveDb();
  return publicProduct(p);
}
function importRows(rows, actor) {
  let created = 0, updated = 0, skipped = 0;
  for (const r of rows) {
    const name = r.name || r.product || r.title;
    if (!name) { skipped++; continue; }
    const existing = r.sku ? db.products.find(p => p.sku.toLowerCase() === String(r.sku).toLowerCase()) : null;
    const data = {
      name, sku: r.sku, category: r.category || 'Footwear',
      price: Number(String(r.price || '0').replace(/[₹,]/g, '')),
      cost: Number(String(r.cost || '0').replace(/[₹,]/g, '')) || undefined,
      stock: parseInt(r.stock || r.quantity || r.qty, 10) || 0,
      reorderLevel: parseInt(r.reorderlevel || r['reorder level'], 10) || 15,
      size: r.size, colour: r.colour || r.color,
    };
    if (existing) { updateProduct(existing.sku, data); updated++; }
    else { createProduct(data); created++; }
  }
  audit(actor, 'import', `${created} created, ${updated} updated, ${skipped} skipped`);
  return { created, updated, skipped, total: rows.length };
}

/* ---------------- prompt engine (deterministic, no LLM key needed) ---------------- */
function runPrompt(user, prompt) {
  const text = String(prompt || '').trim();
  const low = text.toLowerCase();
  if (!text) throw new Error('Prompt is empty');
  const need = perm => { if (!can(user, perm)) throw new Error(`Role "${user.role}" cannot perform this action (needs: ${perm})`); };

  if (/\b(help|examples?|what can you do)\b/.test(low)) {
    return { type: 'help', message: 'Try: Add product "Trail Runner X" price 4999 stock 40 category Footwear · Set stock of STR-001 to 80 · Delete product STR-012 · Show low stock products · Build a dashboard of sales by category · Download inventory as Excel · Upload inventory file' };
  }
  if (/\b(download|export)\b/.test(low)) {
    need('export');
    const kind = low.includes('sales') ? 'sales' : 'inventory';
    const fmt = low.includes('csv') ? 'csv' : 'xlsx';
    audit(user.name, 'prompt-export', `${kind}.${fmt}`);
    return { type: 'download', url: `/api/export/${kind}.${fmt}`, message: `Your ${kind} ${fmt.toUpperCase()} file is downloading.` };
  }
  if (/\b(upload|import)\b/.test(low)) {
    need('import');
    return { type: 'upload', message: 'Choose an .xlsx or .csv inventory file and I will import it into the database.' };
  }
  if (/\b(dashboard|report|chart|analytics|insights?)\b/.test(low) || /\bshow (me )?(sales|revenue)/.test(low)) {
    need('dashboard');
    const s = summary();
    let focus = 'overview';
    if (low.includes('categor')) focus = 'category';
    else if (low.includes('top') || low.includes('best')) focus = 'top';
    else if (low.includes('low stock') || low.includes('reorder')) focus = 'lowstock';
    else if (low.includes('trend') || low.includes('daily') || low.includes('revenue')) focus = 'trend';
    audit(user.name, 'prompt-dashboard', focus);
    return { type: 'dashboard', focus, title: 'Prompt Dashboard — ' + focus, data: s, message: `Dashboard generated from live data: revenue ${inr(s.revenue)}, ${s.unitsSold} units sold, ${s.lowStock} items need attention.` };
  }
  if (/^(add|create|insert)\b/.test(low)) {
    need('write');
    const name = (text.match(/"([^"]+)"/) || [])[1] || (text.match(/(?:add|create|insert)(?: a)?(?: new)? product[:\s]+(.+?)(?:\s+price|\s+stock|\s+category|$)/i) || [])[1];
    const price = (low.match(/price[:\s₹]*([\d,]+)/) || [])[1];
    const stock = (low.match(/stock[:\s]*(\d+)/) || [])[1];
    const category = (text.match(/category[:\s]+([A-Za-z ]+?)(?:\s+price|\s+stock|$)/i) || [])[1];
    const sku = (text.match(/sku[:\s]+([\w-]+)/i) || [])[1];
    const product = createProduct({ name: (name || '').trim(), price: price ? Number(price.replace(/,/g, '')) : 0, stock: stock || 0, category: category ? category.trim() : 'Footwear', sku });
    audit(user.name, 'prompt-create', product.sku + ' ' + product.name);
    return { type: 'product', product, message: `Added ${product.name} (${product.sku}) — ${inr(product.price)}, stock ${product.stock}.` };
  }
  if (/^(delete|remove)\b/.test(low)) {
    need('delete');
    const ref = (text.match(/"([^"]+)"/) || [])[1] || text.replace(/^(delete|remove)( the)?( product)?[:\s]*/i, '').trim();
    const product = deleteProduct(ref);
    audit(user.name, 'prompt-delete', product.sku + ' ' + product.name);
    return { type: 'product', product, message: `Deleted ${product.name} (${product.sku}).` };
  }
  if (/\b(set|update|increase|decrease|add|reduce)\b.*\bstock\b/.test(low) || /\bstock\b.*\b(to|by)\b/.test(low)) {
    need('write');
    const sku = (text.match(/\b(STR-[\w-]+)\b/i) || [])[1];
    const quoted = (text.match(/"([^"]+)"/) || [])[1];
    const amount = Number((low.match(/\b(?:to|by)\s+(\d+)/) || [])[1]);
    const target = findProduct(sku || quoted || '');
    if (!target) throw new Error('Tell me which product, e.g. "Set stock of STR-001 to 80"');
    if (Number.isNaN(amount)) throw new Error('Tell me the stock number, e.g. "Set stock of STR-001 to 80"');
    const next = low.includes('increase') || /\badd\b/.test(low) ? target.stock + amount
      : low.includes('decrease') || low.includes('reduce') ? Math.max(0, target.stock - amount) : amount;
    const product = updateProduct(target.sku, { stock: next });
    audit(user.name, 'prompt-update-stock', `${product.sku} -> ${product.stock}`);
    return { type: 'product', product, message: `${product.name} stock is now ${product.stock}.` };
  }
  if (/\b(low stock|out of stock|reorder)\b/.test(low)) {
    need('read');
    const items = summary().lowStockItems;
    return { type: 'list', items, message: `${items.length} product(s) are low or out of stock.` };
  }
  if (/\b(list|show|search|find)\b/.test(low)) {
    need('read');
    const q = low.replace(/^(list|show|search|find)( me)?( all)?( products?)?[:\s]*/i, '').trim();
    const items = db.products.map(publicProduct).filter(p => !q || (p.name + ' ' + p.category + ' ' + p.sku).toLowerCase().includes(q));
    return { type: 'list', items, message: `Found ${items.length} product(s).` };
  }
  throw new Error('I could not understand that prompt. Type "help" to see examples.');
}

/* ---------------- MCP tools ---------------- */
const MCP_TOOLS = [
  { name: 'list_products', description: 'List products, optionally filtered by category or search text', inputSchema: { type: 'object', properties: { category: { type: 'string' }, search: { type: 'string' } } }, perm: 'read' },
  { name: 'get_product', description: 'Get one product by SKU or name', inputSchema: { type: 'object', properties: { ref: { type: 'string' } }, required: ['ref'] }, perm: 'read' },
  { name: 'create_product', description: 'Create a product (name, price, stock, category, sku)', inputSchema: { type: 'object', properties: { name: { type: 'string' }, price: { type: 'number' }, stock: { type: 'number' }, category: { type: 'string' }, sku: { type: 'string' } }, required: ['name'] }, perm: 'write' },
  { name: 'update_stock', description: 'Set stock level for a product SKU', inputSchema: { type: 'object', properties: { sku: { type: 'string' }, stock: { type: 'number' } }, required: ['sku', 'stock'] }, perm: 'write' },
  { name: 'delete_product', description: 'Delete a product by SKU or name', inputSchema: { type: 'object', properties: { ref: { type: 'string' } }, required: ['ref'] }, perm: 'delete' },
  { name: 'get_dashboard', description: 'Get sales + inventory dashboard summary as JSON', inputSchema: { type: 'object', properties: {} }, perm: 'dashboard' },
  { name: 'low_stock_alerts', description: 'List low / out of stock products needing reorder', inputSchema: { type: 'object', properties: {} }, perm: 'read' },
  { name: 'run_prompt', description: 'Run a natural-language admin prompt (CRUD, dashboard, export)', inputSchema: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] }, perm: 'prompt' },
];
function callMcpTool(user, name, args) {
  const tool = MCP_TOOLS.find(t => t.name === name);
  if (!tool) throw new Error('Unknown tool: ' + name);
  if (!can(user, tool.perm)) throw new Error(`Forbidden: role "${user.role}" cannot use ${name} (needs: ${tool.perm})`);
  args = args || {};
  let result;
  switch (name) {
    case 'list_products':
      result = db.products.map(publicProduct).filter(p =>
        (!args.category || p.category.toLowerCase() === String(args.category).toLowerCase()) &&
        (!args.search || (p.name + p.sku).toLowerCase().includes(String(args.search).toLowerCase())));
      break;
    case 'get_product': { const p = findProduct(args.ref); if (!p) throw new Error('Product not found'); result = publicProduct(p); break; }
    case 'create_product': result = createProduct(args); break;
    case 'update_stock': result = updateProduct(args.sku, { stock: args.stock }); break;
    case 'delete_product': result = deleteProduct(args.ref); break;
    case 'get_dashboard': result = summary(); break;
    case 'low_stock_alerts': result = summary().lowStockItems; break;
    case 'run_prompt': result = runPrompt(user, args.prompt); break;
  }
  audit(user.name, 'mcp:' + name, JSON.stringify(args).slice(0, 120));
  return result;
}

/* ---------------- HTTP routes ---------------- */
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };
const INVENTORY_COLS = ['sku', 'name', 'category', 'price', 'cost', 'stock', 'reorderLevel', 'size', 'colour', 'status'];
const SALES_COLS = ['id', 'date', 'sku', 'product', 'category', 'qty', 'amount', 'channel'];

const handler = async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const route = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 204, '', 'text/plain');

  try {
    /* ---- public ---- */
    if (route === '/api/health') return send(res, 200, { ok: true, service: 'agentic-ecommerce-admin', products: db.products.length, time: new Date().toISOString() });

    if (route === '/api/auth/login' && req.method === 'POST') {
      const { email, password } = await readBody(req);
      const user = db.users.find(u => u.email === String(email || '').toLowerCase() && u.passwordHash === crypto.createHash('sha256').update(String(password || '')).digest('hex'));
      if (!user) return send(res, 401, { error: 'Invalid email or password' });
      audit(user.name, 'login', user.role);
      return send(res, 200, { token: signToken({ sub: user.id, name: user.name, email: user.email, role: user.role, kind: 'human' }), user: { name: user.name, email: user.email, role: user.role, permissions: PERMISSIONS[user.role] } });
    }
    if (route === '/api/agent/login' && req.method === 'POST') {
      const { agentId, apiKey } = await readBody(req);
      const agent = db.agents.find(a => a.id === agentId && a.apiKey === apiKey);
      if (!agent) return send(res, 401, { error: 'Invalid agent id or API key' });
      audit(agent.name, 'agent-login', agent.role);
      return send(res, 200, { token: signToken({ sub: agent.id, name: agent.name, role: agent.role, kind: 'agent' }), agent: { id: agent.id, name: agent.name, role: agent.role, permissions: PERMISSIONS[agent.role] } });
    }

    /* ---- MCP over HTTP (JSON-RPC 2.0) ---- */
    if (route === '/mcp' && req.method === 'POST') {
      const user = authUser(req);
      const body = await readBody(req);
      const reply = (result) => send(res, 200, { jsonrpc: '2.0', id: body.id ?? null, result });
      const fail = (code, message) => send(res, 200, { jsonrpc: '2.0', id: body.id ?? null, error: { code, message } });
      if (!user) return fail(-32001, 'Unauthorized: send Authorization: Bearer <agent-token> or X-Api-Key');
      if (body.method === 'initialize') return reply({ protocolVersion: '2024-11-05', serverInfo: { name: 'stride-inventory-mcp', version: '1.0.0' }, capabilities: { tools: {} } });
      if (body.method === 'tools/list') return reply({ tools: MCP_TOOLS.map(({ perm, ...t }) => t) });
      if (body.method === 'tools/call') {
        try {
          const result = callMcpTool(user, body.params.name, body.params.arguments);
          return reply({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result });
        } catch (e) { return reply({ isError: true, content: [{ type: 'text', text: e.message }] }); }
      }
      if (body.method === 'ping') return reply({});
      return fail(-32601, 'Method not found: ' + body.method);
    }

    /* ---- everything below needs auth ---- */
    const isApi = route.startsWith('/api/') || route.startsWith('/agent/');
    if (isApi) {
      const user = authUser(req);
      if (!user) return send(res, 401, { error: 'Unauthorized — login first' });
      const guard = perm => {
        if (!can(user, perm)) {
          const err = new Error(`Forbidden: role "${user.role}" needs "${perm}" permission`);
          err.status = 403;
          throw err;
        }
        return true;
      };

      if (route === '/api/me') return send(res, 200, { user: { name: user.name, email: user.email, role: user.role, kind: user.kind }, permissions: PERMISSIONS[user.role] });
      if (route === '/api/dashboard' && guard('dashboard')) return send(res, 200, summary());
      if (route === '/api/audit' && guard('read')) return send(res, 200, { audit: db.audit.slice(0, 50) });
      if (route === '/api/users' && guard('users')) return send(res, 200, {
        users: db.users.map(({ passwordHash, ...u }) => u),
        agents: db.agents.map(({ apiKey, ...a }) => ({ ...a, apiKeyHint: apiKey.slice(0, 12) + '…' })),
        permissions: PERMISSIONS,
      });

      if (route === '/api/products' && req.method === 'GET' && guard('read')) {
        const q = (url.searchParams.get('search') || '').toLowerCase();
        const cat = url.searchParams.get('category') || '';
        return send(res, 200, { products: db.products.map(publicProduct).filter(p => (!q || (p.name + p.sku + p.category).toLowerCase().includes(q)) && (!cat || p.category === cat)) });
      }
      if (route === '/api/products' && req.method === 'POST' && guard('write')) {
        const product = createProduct(await readBody(req));
        audit(user.name, 'create-product', product.sku);
        return send(res, 201, { product });
      }
      const productMatch = route.match(/^\/api\/products\/(.+)$/);
      if (productMatch && req.method === 'PUT' && guard('write')) {
        const product = updateProduct(decodeURIComponent(productMatch[1]), await readBody(req));
        audit(user.name, 'update-product', product.sku);
        return send(res, 200, { product });
      }
      if (productMatch && req.method === 'DELETE' && guard('delete')) {
        const product = deleteProduct(decodeURIComponent(productMatch[1]));
        audit(user.name, 'delete-product', product.sku);
        return send(res, 200, { deleted: product });
      }
      if (route === '/api/sales' && guard('read')) return send(res, 200, { sales: [...db.sales].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 100) });

      if (route === '/api/prompt' && req.method === 'POST' && guard('prompt')) {
        const { prompt } = await readBody(req);
        return send(res, 200, runPrompt(user, prompt));
      }
      if (route === '/api/import' && req.method === 'POST' && guard('import')) {
        const { filename, contentBase64 } = await readBody(req);
        if (!contentBase64) return send(res, 400, { error: 'No file content received' });
        const buf = Buffer.from(contentBase64, 'base64');
        const rows = /\.xlsx$/i.test(filename || '') ? parseXlsx(buf) : parseCsv(buf.toString('utf8'));
        if (!rows.length) return send(res, 400, { error: 'No data rows found. Expected columns: sku,name,category,price,stock' });
        return send(res, 200, { result: importRows(rows, user.name), message: 'Import complete' });
      }
      const exportMatch = route.match(/^\/api\/export\/(inventory|sales)\.(xlsx|csv)$/);
      if (exportMatch && guard('export')) {
        const [, kind, fmt] = exportMatch;
        const rows = kind === 'inventory' ? db.products.map(publicProduct) : db.sales;
        const cols = kind === 'inventory' ? INVENTORY_COLS : SALES_COLS;
        audit(user.name, 'export', `${kind}.${fmt}`);
        if (fmt === 'csv') {
          res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="${kind}.csv"` });
          return res.end(toCsv(rows, cols));
        }
        res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${kind}.xlsx"` });
        return res.end(toXlsx(rows, cols));
      }

      /* ---- agent-ready JSON serving ---- */
      if (route === '/agent/v1/catalog' && guard('read')) return send(res, 200, { brand: 'STRIDE', generatedAt: new Date().toISOString(), count: db.products.length, products: db.products.map(publicProduct) });
      if (route === '/agent/v1/inventory' && guard('read')) return send(res, 200, { generatedAt: new Date().toISOString(), inventory: db.products.map(p => ({ sku: p.sku, name: p.name, stock: p.stock, status: publicProduct(p).status, reorderLevel: p.reorderLevel })) });
      if (route === '/agent/v1/sales' && guard('read')) return send(res, 200, { generatedAt: new Date().toISOString(), count: db.sales.length, sales: db.sales });
      if (route === '/agent/v1/summary' && guard('dashboard')) return send(res, 200, { generatedAt: new Date().toISOString(), summary: summary() });
      if (route === '/agent/v1/products' && req.method === 'POST' && guard('write')) {
        const product = createProduct(await readBody(req));
        audit(user.name, 'agent-create-product', product.sku);
        return send(res, 201, { product });
      }
      if (route === '/agent/v1/tools' && guard('read')) return send(res, 200, { mcpEndpoint: '/mcp', tools: MCP_TOOLS.map(({ perm, ...t }) => ({ ...t, requiredPermission: perm })) });

      return send(res, 404, { error: 'Route not found: ' + route });
    }

    /* ---- static frontend ---- */
    const file = route === '/' ? 'index.html' : route.replace(/^\//, '');
    const filePath = path.join(ROOT, 'frontend', file);
    if (!filePath.startsWith(path.join(ROOT, 'frontend')) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      return send(res, 404, 'Not found', 'text/plain');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    return res.end(fs.readFileSync(filePath));
  } catch (e) {
    if (res.headersSent) return res.end();
    return send(res, e.status || 400, { error: e.message });
  }
};
const server = http.createServer(handler);

if (require.main === module) {
  server.listen(PORT, () => console.log(`STRIDE Agentic Admin running → http://localhost:${PORT}`));
}
module.exports = { server, handler, runPrompt, callMcpTool, summary, parseCsv, parseXlsx, toXlsx };
