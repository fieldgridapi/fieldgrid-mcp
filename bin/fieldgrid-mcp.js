#!/usr/bin/env node
import { main } from '../src/server.js';

main().catch((err) => {
  console.error('fieldgrid-mcp failed to start:', err);
  process.exit(1);
});
