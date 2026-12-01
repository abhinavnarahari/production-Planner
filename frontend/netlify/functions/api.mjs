// Read-only proxy from the dashboard to a Frappe/ERPNext site.
// Runs as a Netlify Function in production and inside the Vite dev server locally (see vite.config.js).
// The ERP API key/secret come from environment variables and never reach the browser.
//
// Env vars: ERP_BASE_URL, ERP_API_KEY, ERP_API_SECRET, WO_EXTRA_FIELDS (optional, comma-separated)

// Netlify's free plan stops synchronous functions at 10 s; give up on the ERP a little before that.
const ERP_TIMEOUT_MS = 9000;

const env = (key) => (process.env[key] ?? '').trim();
const envList = (key) => env(key).split(',').map(s => s.trim()).filter(Boolean);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function erpList(doctype, fields, filters, orderBy) {
  const base = env('ERP_BASE_URL').replace(/\/+$/, '');
  if (!base) throw new HttpError(500, 'ERP_BASE_URL is not configured');

  // limit_page_length=0 → every matching record (no silent truncation)
  const params = new URLSearchParams({ fields: JSON.stringify(fields), limit_page_length: '0' });
  if (filters?.length) params.set('filters', JSON.stringify(filters));
  if (orderBy) params.set('order_by', orderBy);

  let res;
  try {
    res = await fetch(`${base}/api/resource/${encodeURIComponent(doctype)}?${params}`, {
      headers: {
        Authorization: `token ${env('ERP_API_KEY')}:${env('ERP_API_SECRET')}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(ERP_TIMEOUT_MS),
    });
  } catch (e) {
    throw new HttpError(502, `Could not reach ERP: ${e.message}`);
  }
  if (!res.ok) {
    const body = (await res.text()).slice(0, 500);
    throw new HttpError(502, `ERP returned ${res.status} for ${doctype}: ${body}`);
  }
  return (await res.json()).data ?? [];
}

// Records whose [start, end] window overlaps [from, to]
function dateOverlap(startField, endField, from, to) {
  for (const d of [from, to]) {
    if (d && !DATE_RE.test(d)) throw new HttpError(400, `Invalid date "${d}", expected YYYY-MM-DD`);
  }
  const filters = [];
  if (to) filters.push([startField, '<=', to]);
  if (from) filters.push([endField, '>=', from]);
  return filters;
}

const routes = {
  health: async () => ({
    status: 'ok',
    erp_configured: Boolean(env('ERP_BASE_URL') && env('ERP_API_KEY') && env('ERP_API_SECRET')),
  }),

  get_work_order_data: async (q) => {
    // docstatus < 2 → Draft + Submitted, excludes Cancelled
    const filters = [['docstatus', '<', 2], ...dateOverlap('planned_start_date', 'planned_end_date', q.from_date, q.to_date)];
    if (q.item) filters.push(['production_item', '=', q.item]);
    if (q.status) filters.push(['status', '=', q.status]);
    const fields = [
      'name', 'status', 'production_item', 'item_name', 'qty', 'produced_qty',
      'planned_start_date', 'planned_end_date', 'actual_start_date', 'actual_end_date',
      ...envList('WO_EXTRA_FIELDS'),
    ];
    return erpList('Work Order', fields, filters, 'planned_start_date asc');
  },

  get_job_card_data: async (q) => {
    const filters = [['docstatus', '<', 2], ...dateOverlap('expected_start_date', 'expected_end_date', q.from_date, q.to_date)];
    for (const key of ['work_order', 'operation', 'status', 'workstation']) {
      if (q[key]) filters.push([key, '=', q[key]]);
    }
    const fields = [
      'name', 'work_order', 'operation', 'workstation', 'status',
      'expected_start_date', 'expected_end_date', 'actual_start_date', 'actual_end_date',
    ];
    return erpList('Job Card', fields, filters, 'expected_start_date asc');
  },

  get_filter_options: async () => {
    const jobs = {
      work_orders: ['Work Order', ['name', 'production_item', 'item_name', ...envList('WO_EXTRA_FIELDS')], [['docstatus', '<', 2]]],
      operations: ['Operation', ['name'], null],
      workstations: ['Workstation', ['name'], null],
    };
    const keys = Object.keys(jobs);
    const settled = await Promise.allSettled(keys.map(k => erpList(...jobs[k])));

    // One failing list shouldn't blank the whole filter bar; report it instead of hiding it.
    const result = {};
    const errors = {};
    settled.forEach((s, i) => {
      result[keys[i]] = s.status === 'fulfilled' ? s.value : [];
      if (s.status === 'rejected') errors[keys[i]] = s.reason.message;
    });

    // Only offer items that actually have work orders, not the whole item master.
    const items = new Map();
    for (const wo of result.work_orders) {
      if (wo.production_item && !items.has(wo.production_item)) {
        items.set(wo.production_item, { item: wo.production_item, item_name: wo.item_name || wo.production_item });
      }
    }
    result.items = [...items.values()].sort((a, b) => a.item_name.localeCompare(b.item_name));
    if (Object.keys(errors).length) result.errors = errors;
    return result;
  },
};

export default async (req) => {
  if (req.method !== 'GET') return Response.json({ detail: 'Method not allowed' }, { status: 405 });
  const url = new URL(req.url);
  const route = routes[url.pathname.replace(/^\/api\//, '').replace(/\/+$/, '')];
  if (!route) return Response.json({ detail: 'Not found' }, { status: 404 });
  try {
    const body = await route(Object.fromEntries(url.searchParams));
    return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return Response.json({ detail: e.message }, { status });
  }
};

export const config = { path: '/api/*' };
