'use strict';
const crypto = require('crypto');
const hash = pw => crypto.createHash('sha256').update(pw).digest('hex');

/**
 * Seed data: a D2C footwear/apparel brand catalogue ("STRIDE", modelled on
 * brands like Nike / Blackberrys), 30 days of sample sales, human users
 * for RBAC, and AI agents with API keys. Demo credentials are documented
 * in the README — change them before any real deployment.
 */
function seedData() {
  const products = [
    ['STR-001', 'AirFlex Runner Pro', 'Footwear', 8995, 142, 'UK 9', 'Volt Black'],
    ['STR-002', 'Court Classic White Sneaker', 'Footwear', 6495, 98, 'UK 8', 'White'],
    ['STR-003', 'Trail Beast GTX', 'Footwear', 11995, 34, 'UK 10', 'Olive'],
    ['STR-004', 'FlexKnit Training Shoe', 'Footwear', 5495, 11, 'UK 9', 'Navy'],
    ['STR-005', 'Zoom Street Runner', 'Footwear', 7495, 0, 'UK 9', 'Red'],
    ['STR-006', 'DryFit Performance Tee', 'Apparel', 1495, 320, 'M', 'Black'],
    ['STR-007', 'Slim-Fit Formal Shirt', 'Apparel', 2495, 176, 'L', 'Sky Blue'],
    ['STR-008', 'Stretch Chino Trouser', 'Apparel', 2995, 88, '32', 'Khaki'],
    ['STR-009', 'Hooded Sweatshirt', 'Apparel', 3495, 14, 'M', 'Charcoal'],
    ['STR-010', 'Compression Legging', 'Apparel', 1995, 204, 'M', 'Black'],
    ['STR-011', 'Pro Gym Duffel 30L', 'Accessories', 2795, 57, 'One Size', 'Grey'],
    ['STR-012', 'Cushion Crew Socks (3-Pack)', 'Accessories', 695, 540, 'Free', 'White'],
    ['STR-013', 'Snapback Cap', 'Accessories', 995, 9, 'Free', 'Black'],
    ['STR-014', 'Insulated Steel Bottle 1L', 'Accessories', 1295, 163, '1L', 'Steel'],
  ].map(([sku, name, category, price, stock, size, colour]) => ({
    sku, name, category, price, cost: Math.round(price * 0.55), stock,
    reorderLevel: category === 'Footwear' ? 25 : 20, size, colour,
    createdAt: new Date().toISOString(),
  }));

  // Deterministic pseudo-random sales for the last 30 days.
  let seed = 42;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const channels = ['Website', 'Marketplace', 'Retail Store', 'WhatsApp'];
  const sales = [];
  for (let day = 29; day >= 0; day--) {
    const date = new Date(Date.now() - day * 86400000).toISOString().slice(0, 10);
    const orders = 4 + Math.floor(rand() * 6);
    for (let i = 0; i < orders; i++) {
      const p = products[Math.floor(rand() * products.length)];
      const qty = 1 + Math.floor(rand() * 3);
      sales.push({
        id: 'ORD-' + (1000 + sales.length), date, sku: p.sku, product: p.name,
        category: p.category, qty, amount: qty * p.price,
        channel: channels[Math.floor(rand() * channels.length)],
      });
    }
  }

  return {
    products,
    sales,
    users: [
      { id: 'u_admin', name: 'Aarav Admin', email: 'admin@stride.demo', role: 'admin', passwordHash: hash('admin123') },
      { id: 'u_manager', name: 'Meera Manager', email: 'manager@stride.demo', role: 'inventory_manager', passwordHash: hash('manager123') },
      { id: 'u_analyst', name: 'Anil Analyst', email: 'analyst@stride.demo', role: 'analyst', passwordHash: hash('analyst123') },
    ],
    agents: [
      { id: 'agent-reader', name: 'Catalog Reader Agent', role: 'agent_read', apiKey: 'demo-agent-reader-key' },
      { id: 'agent-manager', name: 'Inventory Manager Agent', role: 'agent_manager', apiKey: 'demo-agent-manager-key' },
    ],
    audit: [{ id: 'aud_seed', at: new Date().toISOString(), actor: 'system', action: 'seed', detail: 'Catalogue, sales, users and agents seeded' }],
  };
}

module.exports = { seedData };
