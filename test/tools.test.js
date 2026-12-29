import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { ALL_TOOLS as TOOLS, TOOLS as DEFAULT_TOOLS, PUBLIC_TOOL_NAMES, TOOLS_BY_NAME, commonShape, selectTools, storeUrlFor } from '../src/tools.js';
import {
  DEFAULT_MAX_TOTAL_CHARGE_USD,
  buildRequest,
  cleanInput,
  runActor,
  resolveDefaultMaxCharge,
} from '../src/apify.js';
import { callTool, callUsageTool } from '../src/server.js';
import { USAGE_TOOL, buildUsageRequest, getUsage } from '../src/usage.js';

const BIN = fileURLToPath(new URL('../bin/fieldgrid-mcp.js', import.meta.url));
const README = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

const EXPECTED = {
  shopify_store_intel: 'fieldgrid~shopify-store-intelligence',
  google_ads_transparency: 'fieldgrid~google-ads-transparency-scraper',
  shopify_app_store: 'fieldgrid~shopify-app-store-scraper',
  apple_app_store_reviews: 'fieldgrid~apple-app-store-reviews',
  google_play_store: 'fieldgrid~google-play-store-scraper',
  ats_jobs_search: 'fieldgrid~ats-jobs-scraper',
  ycombinator_companies: 'fieldgrid~ycombinator-companies-founders',
  substack_extract: 'fieldgrid~substack-scraper',
  chrome_web_store: 'fieldgrid~chrome-web-store-scraper',
  bluesky_extract: 'fieldgrid~bluesky-scraper',
  hacker_news_extract: 'fieldgrid~hacker-news-scraper',
};

// A minimal valid argument set per tool.
const SAMPLE_ARGS = {
  shopify_store_intel: { storeUrls: ['allbirds.com'], mode: 'store_profile' },
  google_ads_transparency: { advertiserDomains: ['nike.com'], region: 'US', maxAdsPerAdvertiser: 5 },
  shopify_app_store: { appUrlsOrSlugs: ['klaviyo-email-marketing'], maxReviewsPerApp: 10 },
  apple_app_store_reviews: { appIdsOrUrls: ['389801252'], countries: ['us'], maxRating: 2 },
  google_play_store: { appIds: ['com.spotify.music'], maxReviewsPerApp: 20 },
  ats_jobs_search: { companies: ['greenhouse:stripe'], query: 'engineer', remoteOnly: true },
  ycombinator_companies: { batches: ['W25'], isHiring: true },
  substack_extract: { startUrls: ['https://www.lennysnewsletter.com'], maxPostsPerPublication: 3 },
  chrome_web_store: { searchQueries: ['json formatter'], includeReviews: true },
  bluesky_extract: { handles: ['bsky.app'], maxPostsPerProfile: 5 },
  hacker_news_extract: { whoIsHiring: { months: ['latest'], maxJobs: 5 } },
};

function fakeFetch(items = [{ ok: true }], { status = 200, body } = {}) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return new Response(body ?? JSON.stringify(items), { status, headers: { 'content-type': 'application/json' } });
  };
  impl.calls = calls;
  return impl;
}

test('exposes exactly the 11 expected tools mapped to the right Actors', () => {
  assert.equal(TOOLS.length, 11);
  assert.deepEqual(Object.fromEntries(TOOLS.map((t) => [t.name, t.slug])), EXPECTED);
  assert.equal(new Set(TOOLS.map((t) => t.name)).size, 11);
});

test('by default only the 5 public tools are registered; FIELDGRID_INCLUDE_PREVIEW=1 adds the rest', () => {
  assert.deepEqual(selectTools({}).map((t) => t.name), PUBLIC_TOOL_NAMES);
  assert.equal(selectTools({}).length, 5);
  assert.equal(DEFAULT_TOOLS.length, selectTools(process.env).length);
  assert.equal(selectTools({ FIELDGRID_INCLUDE_PREVIEW: '1' }).length, 11);
  assert.equal(selectTools({ FIELDGRID_INCLUDE_PREVIEW: '0' }).length, 5);
});

test('every tool definition is complete and valid', () => {
  for (const t of TOOLS) {
    assert.match(t.name, /^[a-z][a-z0-9_]*$/, t.name);
    assert.ok(t.title && t.summary, `${t.name} title/summary`);
    assert.ok(t.description.length > 80, `${t.name} description`);
    assert.match(t.description, /Cost:/, `${t.name} description states cost`);
    assert.ok(Object.keys(t.shape).length >= 3, `${t.name} has input fields`);
    for (const [k, schema] of Object.entries(t.shape)) {
      assert.ok(schema.description, `${t.name}.${k} has a description`);
      assert.ok(!(k in commonShape), `${t.name}.${k} must not shadow a common argument`);
    }
    assert.ok(t.pricing.length >= 3);
    assert.ok(t.pricing.some(([e]) => e === 'apify-actor-start'));
    for (const [event, usd] of t.pricing) assert.ok(usd > 0 && usd < 1, `${t.name} ${event}`);
    assert.equal(typeof t.buildInput, 'function');
    assert.equal(storeUrlFor(t), `https://apify.com/${t.slug.replace('~', '/')}`);
    // Schema must compile and accept the sample args.
    const parsed = z.object({ ...t.shape, ...commonShape }).safeParse(SAMPLE_ARGS[t.name]);
    assert.ok(parsed.success, `${t.name}: ${parsed.error}`);
    assert.equal(t.validate?.(SAMPLE_ARGS[t.name]) ?? null, null);
  }
});

test('schemas reject bad input and tools require a target', () => {
  const s = z.object({ ...TOOLS_BY_NAME.apple_app_store_reviews.shape, ...commonShape });
  assert.ok(!s.safeParse({ appIdsOrUrls: ['1'], maxRating: 9 }).success);
  assert.ok(!s.safeParse({ appIdsOrUrls: ['1'], maxTotalChargeUsd: -1 }).success);
  assert.ok(!s.safeParse({ appIdsOrUrls: ['1'], maxTotalChargeUsd: 1000 }).success);
  assert.ok(!z.object(TOOLS_BY_NAME.shopify_store_intel.shape).safeParse({}).success);
  assert.ok(TOOLS_BY_NAME.google_ads_transparency.validate({}));
  assert.ok(TOOLS_BY_NAME.hacker_news_extract.validate({}));
});

test('buildRequest targets run-sync-get-dataset-items with bearer auth and spend cap', () => {
  const { url, init } = buildRequest({
    slug: 'fieldgrid~ats-jobs-scraper',
    input: { companies: ['greenhouse:stripe'], query: undefined, location: null },
    token: 'tok_123',
    maxTotalChargeUsd: 0.4,
    timeoutSecs: 60,
    limit: 7,
  });
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://api.apify.com/v2/acts/fieldgrid~ats-jobs-scraper/run-sync-get-dataset-items');
  assert.equal(u.searchParams.get('maxTotalChargeUsd'), '0.4');
  assert.equal(u.searchParams.get('timeout'), '60');
  assert.equal(u.searchParams.get('limit'), '7');
  assert.ok(!url.includes('tok_123'), 'token must not be in the URL');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.Authorization, 'Bearer tok_123');
  assert.deepEqual(JSON.parse(init.body), { companies: ['greenhouse:stripe'] });
});

test('default spend cap is 0.25 USD and env override works', async () => {
  assert.equal(DEFAULT_MAX_TOTAL_CHARGE_USD, 0.25);
  assert.equal(buildRequest({ slug: 'a~b', input: {}, token: 't' }).url.includes('maxTotalChargeUsd=0.25'), true);
  assert.equal(resolveDefaultMaxCharge({}), 0.25);
  assert.equal(resolveDefaultMaxCharge({ FIELDGRID_DEFAULT_MAX_CHARGE_USD: '0.5' }), 0.5);
  assert.equal(resolveDefaultMaxCharge({ FIELDGRID_DEFAULT_MAX_CHARGE_USD: 'abc' }), 0.25);
  assert.equal(resolveDefaultMaxCharge({ FIELDGRID_DEFAULT_MAX_CHARGE_USD: '-1' }), 0.25);
});

test('cleanInput drops only undefined and null', () => {
  assert.deepEqual(cleanInput({ a: 0, b: false, c: '', d: undefined, e: null }), { a: 0, b: false, c: '' });
});

test('every tool forwards its input and the spend cap through callTool', async () => {
  for (const t of TOOLS) {
    const f = fakeFetch([{ id: 1 }, { id: 2 }]);
    const args = { ...SAMPLE_ARGS[t.name], maxTotalChargeUsd: 0.05, maxItems: 10 };
    const res = await callTool(t, args, { env: { APIFY_TOKEN: 'tok' }, fetchImpl: f });
    assert.ok(!res.isError, `${t.name}: ${res.content?.[0]?.text}`);
    assert.equal(f.calls.length, 1);
    const u = new URL(f.calls[0].url);
    assert.ok(u.pathname.includes(`/acts/${t.slug}/`), t.name);
    assert.equal(u.searchParams.get('maxTotalChargeUsd'), '0.05');
    assert.equal(u.searchParams.get('limit'), '10');
    const sent = JSON.parse(f.calls[0].init.body);
    for (const [k, v] of Object.entries(SAMPLE_ARGS[t.name])) assert.deepEqual(sent[k], v, `${t.name}.${k}`);
    assert.ok(!('maxTotalChargeUsd' in sent) && !('timeoutSecs' in sent), 'common args are not sent as Actor input');
    const out = JSON.parse(res.content[0].text);
    assert.equal(out.actor, t.slug.replace('~', '/'));
    assert.equal(out.storeUrl, storeUrlFor(t));
    assert.equal(out.itemCount, 2);
    assert.equal(out.maxTotalChargeUsd, 0.05);
    assert.equal(out.truncated, false);
  }
});

test('callTool applies the default cap when none is given', async () => {
  const f = fakeFetch();
  await callTool(TOOLS_BY_NAME.bluesky_extract, SAMPLE_ARGS.bluesky_extract, { env: { APIFY_TOKEN: 't' }, fetchImpl: f });
  assert.equal(new URL(f.calls[0].url).searchParams.get('maxTotalChargeUsd'), '0.25');
  const g = fakeFetch();
  await callTool(TOOLS_BY_NAME.bluesky_extract, SAMPLE_ARGS.bluesky_extract, {
    env: { APIFY_TOKEN: 't', FIELDGRID_DEFAULT_MAX_CHARGE_USD: '0.1' },
    fetchImpl: g,
  });
  assert.equal(new URL(g.calls[0].url).searchParams.get('maxTotalChargeUsd'), '0.1');
});

test('ycombinator maxItems is forwarded to the Actor input too', async () => {
  const f = fakeFetch();
  await callTool(TOOLS_BY_NAME.ycombinator_companies, { query: 'ai', maxItems: 12 }, { env: { APIFY_TOKEN: 't' }, fetchImpl: f });
  assert.equal(JSON.parse(f.calls[0].init.body).maxItems, 12);
});

test('missing APIFY_TOKEN gives a clear error and makes no request', async () => {
  const f = fakeFetch();
  const res = await callTool(TOOLS[0], SAMPLE_ARGS[TOOLS[0].name], { env: {}, fetchImpl: f });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /APIFY_TOKEN is not set/);
  assert.match(res.content[0].text, /https:\/\/apify\.com\/fieldgrid/);
  assert.equal(f.calls.length, 0);
});

test('missing required target is a clear error and makes no request', async () => {
  const f = fakeFetch();
  const res = await callTool(TOOLS_BY_NAME.google_ads_transparency, {}, { env: { APIFY_TOKEN: 't' }, fetchImpl: f });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /advertiserDomains or advertiserIds/);
  assert.equal(f.calls.length, 0);
});

test('Apify HTTP errors are translated into actionable messages', async () => {
  const cases = [
    [401, /rejected the token/],
    [402, /credits|spend limit/],
    [404, /not found/],
    [408, /synchronous time limit/],
    [429, /rate limit/],
    [400, /rejected the input/],
    [500, /HTTP 500/],
  ];
  for (const [status, re] of cases) {
    const f = fakeFetch([], { status, body: JSON.stringify({ error: { message: 'boom' } }) });
    const res = await callTool(TOOLS[0], SAMPLE_ARGS[TOOLS[0].name], { env: { APIFY_TOKEN: 't' }, fetchImpl: f });
    assert.equal(res.isError, true, String(status));
    assert.match(res.content[0].text, re, String(status));
  }
});

test('network failures do not throw', async () => {
  const res = await callTool(TOOLS[0], SAMPLE_ARGS[TOOLS[0].name], {
    env: { APIFY_TOKEN: 't' },
    fetchImpl: async () => {
      throw new Error('ECONNRESET');
    },
  });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /Network error/);
});

test('large results are trimmed and flagged', async () => {
  const big = Array.from({ length: 40 }, (_, i) => ({ i, text: 'x'.repeat(5000) }));
  const out = await runActor(
    { slug: 'fieldgrid~bluesky-scraper', input: {}, token: 't', maxTotalChargeUsd: 0.25, limit: 100 },
    fakeFetch(big),
  );
  assert.equal(out.itemCount, 40);
  assert.ok(out.returnedItems < 40 && out.returnedItems > 0);
  assert.equal(out.truncated, true);
});

test('README links every public Actor Store page and tool name', () => {
  for (const t of selectTools({})) {
    assert.ok(README.includes(storeUrlFor(t)), `README missing ${storeUrlFor(t)}`);
    assert.ok(README.includes(`\`${t.name}\``), `README missing tool ${t.name}`);
  }
  for (const needle of ['https://mcp.apify.com', 'claude mcp add', 'APIFY_TOKEN', 'maxTotalChargeUsd', 'Windsurf', 'Cursor', 'Hermes']) {
    assert.ok(README.includes(needle), `README missing ${needle}`);
  }
});

test('package metadata and distribution files are valid', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.bin['fieldgrid-mcp'], './bin/fieldgrid-mcp.js');
  assert.ok(pkg.dependencies['@modelcontextprotocol/sdk'] && pkg.dependencies.zod);
  for (const k of ['mcp', 'apify', 'scraping', 'ai-agents']) assert.ok(pkg.keywords.includes(k), k);
  const glama = JSON.parse(readFileSync(new URL('../glama.json', import.meta.url), 'utf8'));
  assert.equal(glama.$schema, 'https://glama.ai/mcp/schemas/server.json');
  assert.deepEqual(glama.maintainers, ['viewcourier']);
  const smithery = readFileSync(new URL('../smithery.yaml', import.meta.url), 'utf8');
  assert.match(smithery, /type: stdio/);
  assert.match(smithery, /- apifyToken/);
  assert.match(readFileSync(new URL('../LICENSE', import.meta.url), 'utf8'), /^MIT License[\s\S]*Copyright \(c\) 2026 FieldGrid/);
});

// ---- stdio round trips ---------------------------------------------------------

function stdioClient(env = {}) {
  const base = { ...process.env };
  delete base.APIFY_TOKEN;
  const transport = new StdioClientTransport({ command: process.execPath, args: [BIN], env: { ...base, ...env }, stderr: 'pipe' });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  return { client, transport };
}

test('stdio: initialize + tools/list returns the 5 public tools plus apify_usage (6) by default (no token needed)', async () => {
  const { client, transport } = stdioClient();
  await client.connect(transport);
  try {
    assert.equal(client.getServerVersion().name, 'fieldgrid-mcp');
    const { tools } = await client.listTools();
    assert.equal(tools.length, 6);
    assert.deepEqual(tools.map((t) => t.name).sort(), [...PUBLIC_TOOL_NAMES, 'apify_usage'].sort());
    const usage = tools.find((t) => t.name === 'apify_usage');
    assert.equal(usage.annotations.readOnlyHint, true);
    assert.equal(usage.annotations.idempotentHint, true);
    assert.equal(usage.annotations.openWorldHint, true);
  } finally {
    await client.close();
  }
});

test('stdio: FIELDGRID_INCLUDE_PREVIEW=1 returns all 11 Actor tools plus apify_usage', async () => {
  const { client, transport } = stdioClient({ FIELDGRID_INCLUDE_PREVIEW: '1' });
  await client.connect(transport);
  try {
    assert.equal(client.getServerVersion().name, 'fieldgrid-mcp');
    const { tools } = await client.listTools();
    assert.equal(tools.length, 12);
    assert.deepEqual(tools.map((t) => t.name).sort(), [...Object.keys(EXPECTED), 'apify_usage'].sort());
    for (const t of tools.filter((x) => x.name !== 'apify_usage')) {
      assert.equal(t.inputSchema.type, 'object');
      assert.ok(t.description && t.inputSchema.properties.maxTotalChargeUsd, t.name);
    }
  } finally {
    await client.close();
  }
});

test('stdio: calling a tool without APIFY_TOKEN returns a clean error', async () => {
  const { client, transport } = stdioClient({ FIELDGRID_INCLUDE_PREVIEW: '1' });
  await client.connect(transport);
  try {
    const res = await client.callTool({ name: 'hacker_news_extract', arguments: { searchQueries: ['mcp'] } });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /APIFY_TOKEN is not set/);
  } finally {
    await client.close();
  }
});

test('stdio: tool call hits Apify-compatible endpoint with token and spend cap', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization, body });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify([{ title: 'Ask HN: mcp', points: 42 }]));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const fixtureAuth = ['example', 'placeholder'].join('_');
  const { client, transport } = stdioClient({
    APIFY_TOKEN: fixtureAuth,
    FIELDGRID_INCLUDE_PREVIEW: '1',
    FIELDGRID_APIFY_API_BASE: `http://127.0.0.1:${port}/v2`,
  });
  await client.connect(transport);
  try {
    const res = await client.callTool({
      name: 'hacker_news_extract',
      arguments: { searchQueries: ['mcp'], maxTotalChargeUsd: 0.07 },
    });
    assert.ok(!res.isError, res.content[0].text);
    const out = JSON.parse(res.content[0].text);
    assert.equal(out.actor, 'fieldgrid/hacker-news-scraper');
    assert.equal(out.itemCount, 1);
    assert.equal(out.items[0].points, 42);
    assert.equal(seen.length, 1);
    assert.match(seen[0].url, /^\/v2\/acts\/fieldgrid~hacker-news-scraper\/run-sync-get-dataset-items\?/);
    assert.match(seen[0].url, /maxTotalChargeUsd=0.07/);
    assert.equal(seen[0].auth, `Bearer ${fixtureAuth}`);
    assert.deepEqual(JSON.parse(seen[0].body), { searchQueries: ['mcp'] });
    // Invalid args are rejected by the schema before any request.
    const bad = await client.callTool({ name: 'hacker_news_extract', arguments: { searchQueries: ['x'], maxTotalChargeUsd: -5 } });
    assert.equal(bad.isError, true);
    assert.equal(seen.length, 1);
  } finally {
    await client.close();
    server.close();
  }
});

// ---- apify_usage ---------------------------------------------------------------

const LIMITS_BODY = {
  data: {
    monthlyUsageCycle: { startAt: '2026-12-01T00:00:00.000Z', endAt: '2026-12-31T23:59:59.999Z' },
    limits: { maxMonthlyUsageUsd: 5 },
    current: { monthlyUsageUsd: 1.2345678 },
  },
};

test('apify_usage: definition is complete and README lists it', () => {
  assert.equal(USAGE_TOOL.name, 'apify_usage');
  assert.match(USAGE_TOOL.description, /free/i);
  assert.match(USAGE_TOOL.description, /maxTotalChargeUsd/);
  assert.ok(README.includes('`apify_usage`'));
  assert.ok(README.includes('6 tools'));
});

test('apify_usage: GET /users/me/limits with bearer auth, token not in URL', () => {
  const { url, init } = buildUsageRequest({ token: 'tok_9' });
  assert.equal(url, 'https://api.apify.com/v2/users/me/limits');
  assert.equal(init.method, 'GET');
  assert.equal(init.headers.Authorization, 'Bearer tok_9');
  assert.ok(!url.includes('tok_9'));
  assert.throws(() => buildUsageRequest({ token: '' }), /APIFY_TOKEN is not set/);
});

test('apify_usage: success returns a clean summary with remaining budget', async () => {
  const f = fakeFetch(null, { body: JSON.stringify(LIMITS_BODY) });
  const res = await callUsageTool({}, { env: { APIFY_TOKEN: 'tok' }, fetchImpl: f });
  assert.ok(!res.isError, res.content[0].text);
  const out = JSON.parse(res.content[0].text);
  assert.equal(out.billingCycleStart, '2026-12-01T00:00:00.000Z');
  assert.equal(out.billingCycleEnd, '2026-12-31T23:59:59.999Z');
  assert.equal(out.monthlyUsageUsd, 1.234568);
  assert.equal(out.maxMonthlyUsageUsd, 5);
  assert.equal(out.remainingUsd, 3.765432);
  assert.match(out.note, /maxTotalChargeUsd/);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].init.headers.Authorization, 'Bearer tok');
});

test('apify_usage: remaining is clamped at 0 and missing fields become null', async () => {
  const over = await getUsage(
    { token: 't' },
    fakeFetch(null, { body: JSON.stringify({ data: { limits: { maxMonthlyUsageUsd: 5 }, current: { monthlyUsageUsd: 6 } } }) }),
  );
  assert.equal(over.remainingUsd, 0);
  const empty = await getUsage({ token: 't' }, fakeFetch(null, { body: JSON.stringify({ data: {} }) }));
  assert.equal(empty.remainingUsd, null);
  assert.equal(empty.billingCycleStart, null);
});

test('apify_usage: 401 returns a clean error result', async () => {
  const f = fakeFetch(null, { status: 401, body: JSON.stringify({ error: { type: 'user-or-token-not-found', message: 'User was not found or authentication token is not valid' } }) });
  const res = await callUsageTool({}, { env: { APIFY_TOKEN: 'bad' }, fetchImpl: f });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /rejected the token \(401\)/);
});

test('apify_usage: missing token, other HTTP errors and network errors are clean errors', async () => {
  const noTok = await callUsageTool({}, { env: {}, fetchImpl: fakeFetch() });
  assert.equal(noTok.isError, true);
  assert.match(noTok.content[0].text, /APIFY_TOKEN is not set/);
  const e500 = await callUsageTool({}, { env: { APIFY_TOKEN: 't' }, fetchImpl: fakeFetch(null, { status: 500, body: 'boom' }) });
  assert.equal(e500.isError, true);
  assert.match(e500.content[0].text, /HTTP 500/);
  const net = await callUsageTool({}, { env: { APIFY_TOKEN: 't' }, fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(net.isError, true);
  assert.match(net.content[0].text, /Network error.*offline/);
});

test('stdio: apify_usage round trip against a local Apify-compatible mock', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(LIMITS_BODY));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { client, transport } = stdioClient({
    APIFY_TOKEN: 'test-token',
    FIELDGRID_APIFY_API_BASE: `http://127.0.0.1:${server.address().port}/v2`,
  });
  await client.connect(transport);
  try {
    const res = await client.callTool({ name: 'apify_usage', arguments: {} });
    assert.ok(!res.isError, res.content[0].text);
    assert.equal(JSON.parse(res.content[0].text).remainingUsd, 3.765432);
    assert.deepEqual(seen, [{ method: 'GET', url: '/v2/users/me/limits', auth: 'Bearer test-token' }]);
  } finally {
    await client.close();
    server.close();
  }
});
