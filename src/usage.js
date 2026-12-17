// apify_usage: free utility tool that reports the caller's Apify spend for the current billing cycle.
// Docs: https://docs.apify.com/api/v2/user-limits-get
import {
  APIFY_API_BASE,
  FieldGridError,
  STORE_URL,
  explainHttpError,
  missingTokenError,
  readError,
} from './apify.js';

export const USAGE_TOOL = {
  name: 'apify_usage',
  title: 'Apify Usage & Budget',
  summary: 'Current Apify billing-cycle spend, monthly limit and remaining budget',
  description:
    "Check how much of your Apify monthly usage limit you have spent in the current billing cycle. Use it before or after running other FieldGrid tools to confirm there is budget left. Returns JSON with the billing cycle start/end, monthly usage in USD, your maximum monthly usage in USD and the remaining USD, plus a note that each FieldGrid tool call is additionally capped by maxTotalChargeUsd. Read-only and free: it calls Apify's account-limits endpoint, starts no Actor run and costs nothing. Takes no arguments; needs the same APIFY_TOKEN as the other tools.",
  shape: {},
};

const round = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 1e6) / 1e6 : null);

/** Build the HTTP request for GET /v2/users/me/limits. The token goes in the header only. */
export function buildUsageRequest({ token }) {
  if (!token) throw missingTokenError();
  return {
    url: `${process.env.FIELDGRID_APIFY_API_BASE || APIFY_API_BASE}/users/me/limits`,
    init: {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'fieldgrid-mcp' },
    },
  };
}

/** Fetch the account limits and return a clean summary. `fetchImpl` is injectable for tests. */
export async function getUsage({ token, defaultMaxChargeUsd }, fetchImpl = globalThis.fetch) {
  const { url, init } = buildUsageRequest({ token });
  let res;
  try {
    res = await fetchImpl(url, init);
  } catch (err) {
    throw new FieldGridError(`Network error calling Apify: ${err?.message ?? err}`, { code: 'NETWORK' });
  }
  if (!res.ok) {
    const detail = await readError(res);
    const message =
      res.status === 401 || res.status === 429
        ? explainHttpError(res.status, detail, 'users/me/limits')
        : `Apify returned HTTP ${res.status} when reading account usage: ${detail || 'no details'}`;
    throw new FieldGridError(message, { status: res.status, code: 'HTTP' });
  }
  let body;
  try {
    body = await res.json();
  } catch {
    throw new FieldGridError('Apify returned a non-JSON response.', { code: 'BAD_RESPONSE' });
  }
  const data = body?.data ?? {};
  const used = round(data.current?.monthlyUsageUsd);
  const max = round(data.limits?.maxMonthlyUsageUsd);
  const remaining = used !== null && max !== null ? Math.max(0, round(max - used)) : null;
  return {
    billingCycleStart: data.monthlyUsageCycle?.startAt ?? null,
    billingCycleEnd: data.monthlyUsageCycle?.endAt ?? null,
    monthlyUsageUsd: used,
    maxMonthlyUsageUsd: max,
    remainingUsd: remaining,
    note:
      'Each FieldGrid tool call is additionally capped by maxTotalChargeUsd' +
      (defaultMaxChargeUsd !== undefined ? ` (default ${defaultMaxChargeUsd} USD)` : '') +
      ', so a single call cannot spend more than that. This tool is free. Details: ' + STORE_URL,
  };
}
