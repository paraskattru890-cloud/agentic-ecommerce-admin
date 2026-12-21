'use strict';
// Vercel serverless entry: every route (admin UI, /api, /agent/v1, /mcp)
// is served by the same handler used locally.
module.exports = require('../backend/server').handler;
