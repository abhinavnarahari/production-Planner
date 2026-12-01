# Production Planner

Gantt-chart views of **Work Orders** and **Job Cards** from a Frappe / ERPNext site — planned vs. actual timelines, delay highlighting, filters and Excel export.

```
ERPNext  ←(API key, server-side)→  backend/ (FastAPI proxy)  ←HTTPS→  frontend/ (React + Vite)
```

The ERP API key/secret only ever live in the backend's environment; the browser never sees them.

## Run locally

```powershell
# Backend — copy the template and fill in ERP_BASE_URL, ERP_API_KEY, ERP_API_SECRET
cd backend
copy .env.example .env
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
.\venv\Scripts\python.exe -m uvicorn main:app --reload --port 8000

# Frontend (second terminal) — .env.development points at http://localhost:8000
cd frontend
npm install
npm run dev        # http://localhost:5173
```

## Deploy (Render, free plan)

1. Render → **New → Blueprint** → select this repo. `render.yaml` creates:
   - `production-planner-api` — backend web service (Docker). Free instances sleep after ~15 min idle; the first request after that takes 30–60 s.
   - `production-planner-web` — static frontend (does not sleep).
2. When prompted, enter `ERP_BASE_URL`, `ERP_API_KEY`, `ERP_API_SECRET` (backend) and `VITE_ERP_BASE_URL` (frontend).
3. If Render assigned different `.onrender.com` names, update `ALLOWED_ORIGINS` (backend) and `VITE_API_BASE_URL` (frontend) in the Render dashboard, then redeploy the frontend.

## Backend API

| Endpoint | Query params |
|---|---|
| `GET /` | health check |
| `GET /api/get_work_order_data` | `from_date`, `to_date`, `item`, `status` |
| `GET /api/get_job_card_data` | `from_date`, `to_date`, `work_order`, `operation`, `status`, `workstation` |
| `GET /api/get_filter_options` | — |

Optional backend env vars: `ALLOWED_ORIGINS` (comma-separated CORS origins), `WO_EXTRA_FIELDS` (extra Work Order fields, e.g. `custom_batch`).

## Opening from ERPNext

Deep links: `?work_order=<name>` opens that work order's Job Card Gantt; `?tab=work_orders|job_cards` picks a tab.

**Button on every Work Order** — ERPNext → *Client Script* → New, DocType `Work Order`, Apply To `Form`:

```js
frappe.ui.form.on('Work Order', {
  refresh(frm) {
    if (frm.is_new()) return;
    frm.add_custom_button(__('Gantt Chart'), () => {
      window.open(
        'https://production-planner-web.onrender.com/?work_order=' + encodeURIComponent(frm.doc.name),
        '_blank'
      );
    });
  }
});
```

**One button for the whole planner** — edit a Workspace (e.g. Manufacturing) → add *Shortcut* → Type `URL` → `https://production-planner-web.onrender.com/`.
