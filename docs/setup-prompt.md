# Setup Prompt & Workflow

Reusable prompt that takes a **brand URL** and a **database upload** and produces
(1) the base e-commerce admin site and (2) its agentic JSON version.

```text
You are setting up an agentic e-commerce admin system.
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
Output: admin URL, agent JSON base URL, MCP URL, test credentials.
```

## How it maps to this repo
| Step | Where it happens |
|---|---|
| Brand catalogue | `backend/seed.js` (replace with scraped brand data, or import via Excel) |
| Database upload | Admin panel → Excel Import, or prompt: “Upload inventory file” |
| Base admin site | `frontend/` + `backend/server.js` (`npm start`) |
| Agentic JSON version | `/agent/v1/*` endpoints, agent login at `/api/agent/login` |
| MCP server | `POST /mcp`, stdio in `mcp-server/` with `mcp.json` sample config |
| Verification | `npm test` (API test suite) + Prompt Console + MCP test panel |

> Shopify variant: if the base store must be Shopify, create the store, import the
> same catalogue CSV into Shopify, then point this app's seed/import at the Shopify
> export and keep the agent JSON + MCP layers unchanged.
