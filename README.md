# Production Planner

Gantt-chart views of **Work Orders** and **Job Cards** from a Frappe / ERPNext site — planned vs. actual timelines, delay highlighting, filters and Excel export.

```
ERPNext  ←(API key, server-side)→  /api/*  Netlify Function  ←same origin→  React + Vite UI
                                   frontend/netlify/functions/api.mjs        frontend/src/
```

The ERP API key/secret only live in the function's environment variables; the browser never sees them.

## Run locally

Create `frontend/.env.local` (gitignored — these are **not** `VITE_` vars, so they never reach the browser):

```
ERP_BASE_URL=http://<erp-host>
ERP_API_KEY=<key>
ERP_API_SECRET=<secret>
WO_EXTRA_FIELDS=custom_batch,custom_stage
```

Optionally set `VITE_ERP_BASE_URL=http://<erp-host>` in `frontend/.env.development` for "open in ERP" links. Then:

```powershell
cd frontend
npm install
npm run dev        # http://localhost:5173 — the dev server also serves /api/* from the Netlify Function
```

## Deploy to Netlify (free)

Build settings live in `frontend/netlify.toml` (build `npm run build`, publish `dist`, functions `netlify/functions`).

**From the CLI** (how the demo is deployed): `cd frontend` → `netlify deploy --prod`. The folder is linked to the site via the gitignored `.netlify/state.json`; on a new machine run `netlify link` first.

**Or Git-connected:** Netlify → *Add new project → Import an existing project → GitHub* → pick this repo and set **Base directory = `frontend`**.

Either way, the site needs these environment variables (*Site configuration → Environment variables*, or `netlify env:import <file>`):

   | Key | Value |
   |---|---|
   | `ERP_BASE_URL` | `http://<erp-host>` |
   | `ERP_API_KEY` | API key |
   | `ERP_API_SECRET` | API secret |
   | `WO_EXTRA_FIELDS` | `custom_batch,custom_stage` (optional) |
   | `JC_BATCH_FIELD` | Job Card batch field for the Batch filter (optional; default `custom_batch`, `none` to disable) |
   | `VITE_ERP_BASE_URL` | `http://<erp-host>` (optional, for "open in ERP" links) |

After adding or changing variables, deploy again so they take effect. Then check `https://production-planner-demo-823.netlify.app/api/health` → `{"status":"ok","erp_configured":true}`.

Notes: Netlify's free plan stops a function after 10 s, so the function gives up on the ERP after 9 s. The API has no login of its own — anyone with the site URL can read the work-order and job-card data it exposes.

## API

| Endpoint | Query params |
|---|---|
| `GET /api/health` | — |
| `GET /api/get_work_order_data` | `from_date`, `to_date` (YYYY-MM-DD), `item`, `status` |
| `GET /api/get_job_card_data` | `from_date`, `to_date`, `batch`, `work_order`, `operation`, `status`, `workstation` |
| `GET /api/get_filter_options` | — |

## Opening from ERPNext

Deep links: `?work_order=<name>` opens that work order's Job Card Gantt (no date limit); `?tab=work_orders|job_cards` picks a tab.

**Button on every Work Order** — ERPNext → *Client Script* → New, DocType `Work Order`, Apply To `Form`:

```js
frappe.ui.form.on('Work Order', {
  refresh(frm) {
    if (frm.is_new()) return;
    frm.add_custom_button(__('Gantt Chart'), () => {
      window.open(
        'https://production-planner-demo-823.netlify.app/?work_order=' + encodeURIComponent(frm.doc.name),
        '_blank'
      );
    });
  }
});
```

**One button for the whole planner** — edit a Workspace (e.g. Manufacturing) → add *Shortcut* → Type `URL` → `https://production-planner-demo-823.netlify.app/`.
