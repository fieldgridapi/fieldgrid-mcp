// Minimal Apify client: run an Actor synchronously and return its dataset items.
// Docs: https://docs.apify.com/api/v2/act-run-sync-get-dataset-items-post

// FIELDGRID_APIFY_API_BASE overrides the base URL (used by the test suite against a local mock).
export const APIFY_API_BASE = 'https://api.apify.com/v2';
export const STORE_URL = 'https://apify.com/fieldgrid';

/** Per-call spend cap (USD) used when the caller does not pass `maxTotalChargeUsd`. */
export const DEFAULT_MAX_TOTAL_CHARGE_USD = 0.25;
/** Apify closes synchronous runs after 300 s, so that is the useful ceiling. */
export const MAX_TIMEOUT_SECS = 300;
export const DEFAULT_TIMEOUT_SECS = 120;
export const DEFAULT_MAX_ITEMS = 50;
/** Hard cap on characters of item JSON returned to the model in one call. */
export const MAX_RESPONSE_CHARS = 100_000;

export class FieldGridError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = 'FieldGridError';
    this.status = status;
    this.code = code;
  }
}

export function missingTokenError() {
  return new FieldGridError(
    'APIFY_TOKEN is not set. FieldGrid MCP runs Apify Actors on your own Apify account. ' +
      'Create a free account at https://console.apify.com/sign-up, copy your API token from ' +
      'https://console.apify.com/account/integrations, and add it as the APIFY_TOKEN environment ' +
      `variable in your MCP client config. Actor catalogue: ${STORE_URL}`,
    { code: 'MISSING_TOKEN' },
  );
}

/** Resolve the default spend cap: explicit env override, else 0.25 USD. */
export function resolveDefaultMaxCharge(env = process.env) {
  const raw = env.FIELDGRID_DEFAULT_MAX_CHARGE_USD;
  if (raw === undefined || raw === '') return DEFAULT_MAX_TOTAL_CHARGE_USD;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_TOTAL_CHARGE_USD;
}

/** Drop undefined/null so unset optional args fall back to the Actor's own defaults. */
export function cleanInput(input) {
  const out = {};
  for (const [k, v] of Object.entries(input ?? {})) {
    if (v !== undefined && v !== null) out[k] = v;
  }
  return out;
}

/**
 * Build the HTTP request for one synchronous Actor run.
 * The token goes in the Authorization header, never in the URL.
 */
export function buildRequest({
  slug,
  input,
  token,
  maxTotalChargeUsd = DEFAULT_MAX_TOTAL_CHARGE_USD,
  timeoutSecs = DEFAULT_TIMEOUT_SECS,
  limit = DEFAULT_MAX_ITEMS,
}) {
  if (!token) throw missingTokenError();
  if (!slug) throw new FieldGridError('Actor slug is required', { code: 'BAD_REQUEST' });
  const params = new URLSearchParams({
    format: 'json',
    clean: 'true',
    maxTotalChargeUsd: String(maxTotalChargeUsd),
    timeout: String(Math.min(timeoutSecs, MAX_TIMEOUT_SECS)),
    limit: String(limit),
  });
  return {
    url: `${process.env.FIELDGRID_APIFY_API_BASE || APIFY_API_BASE}/acts/${slug}/run-sync-get-dataset-items?${params}`,
    init: {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'fieldgrid-mcp',
      },
      body: JSON.stringify(cleanInput(input)),
    },
  };
}

export async function readError(res) {
  let text = '';
  try {
    text = await res.text();
  } catch {
    /* ignore */
  }
  try {
    const j = JSON.parse(text);
    return j?.error?.message || j?.error?.type || text.slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}

/** Translate Apify HTTP errors into messages an agent (and its user) can act on. */
export function explainHttpError(status, detail, slug) {
  const actorUrl = `${STORE_URL}/${slug.split('~')[1] ?? ''}`;
  switch (status) {
    case 400:
      return `Apify rejected the input for ${slug}: ${detail || 'invalid input'}. See the input fields at ${actorUrl}`;
    case 401:
      return 'Apify rejected the token (401). Check that APIFY_TOKEN is a valid API token from https://console.apify.com/account/integrations';
    case 402:
      return `Apify reports insufficient credits or a spend limit (402): ${detail}. Top up at https://console.apify.com/billing`;
    case 403:
      return `Apify denied access to ${slug} (403): ${detail}. The token may lack permission to run Actors.`;
    case 404:
      return `Actor ${slug} was not found (404). It may be private or renamed. Catalogue: ${STORE_URL}`;
    case 408:
      return `The run did not finish within the synchronous time limit (408). Retry with a smaller job (fewer items/URLs) or a larger timeoutSecs (max ${MAX_TIMEOUT_SECS}). Partial results are not returned by sync runs.`;
    case 429:
      return 'Apify rate limit hit (429). Wait a few seconds and retry.';
    default:
      return `Apify returned HTTP ${status} for ${slug}: ${detail || 'no details'}`;
  }
}

/**
 * Run an Actor and return a clean summary object.
 * `fetchImpl` is injectable for tests.
 */
export async function runActor(
  { slug, input, token, maxTotalChargeUsd, timeoutSecs, limit, storeSlug },
  fetchImpl = globalThis.fetch,
) {
  const { url, init } = buildRequest({ slug, input, token, maxTotalChargeUsd, timeoutSecs, limit });
  const started = Date.now();
  let res;
  try {
    res = await fetchImpl(url, init);
  } catch (err) {
    throw new FieldGridError(`Network error calling Apify: ${err?.message ?? err}`, { code: 'NETWORK' });
  }
  if (!res.ok) {
    const detail = await readError(res);
    throw new FieldGridError(explainHttpError(res.status, detail, slug), { status: res.status, code: 'HTTP' });
  }
  let items;
  try {
    items = await res.json();
  } catch {
    throw new FieldGridError('Apify returned a non-JSON response.', { code: 'BAD_RESPONSE' });
  }
  if (!Array.isArray(items)) items = [items];

  // Keep the payload inside a sane size for the model's context window.
  const kept = [];
  let chars = 0;
  for (const item of items) {
    const size = JSON.stringify(item).length;
    if (chars + size > MAX_RESPONSE_CHARS && kept.length > 0) break;
    kept.push(item);
    chars += size;
  }
  const truncated = kept.length < items.length;
  const requested = limit ?? DEFAULT_MAX_ITEMS;

  return {
    actor: slug.replace('~', '/'),
    storeUrl: `${STORE_URL}/${storeSlug ?? slug.split('~')[1]}`,
    itemCount: items.length,
    returnedItems: kept.length,
    truncated,
    note: truncated
      ? 'Response was trimmed to fit the context limit. Narrow the input or lower maxItems.'
      : items.length >= requested
        ? 'Item limit reached; more data may exist. Raise maxItems (and maxTotalChargeUsd) to fetch more.'
        : undefined,
    maxTotalChargeUsd,
    elapsedSeconds: Math.round((Date.now() - started) / 100) / 10,
    items: kept,
  };
}
