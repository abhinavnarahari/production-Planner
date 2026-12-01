"""Production Planner API — a thin read-only proxy over a Frappe/ERPNext site.

The browser never sees the ERP API key/secret; they live in this service's
environment (backend/.env locally, env vars on the host in production).
"""
import json
import os
from concurrent.futures import ThreadPoolExecutor
from typing import Optional

import requests
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

load_dotenv()

ERP_BASE_URL = os.getenv("ERP_BASE_URL", "").rstrip("/")
ERP_API_KEY = os.getenv("ERP_API_KEY", "")
ERP_API_SECRET = os.getenv("ERP_API_SECRET", "")
# Comma-separated list of allowed frontend origins; "*" while developing.
ALLOWED_ORIGINS = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "*").split(",") if o.strip()]
# Optional extra Work Order fields (e.g. custom fields like "custom_batch") to return.
WO_EXTRA_FIELDS = [f.strip() for f in os.getenv("WO_EXTRA_FIELDS", "").split(",") if f.strip()]

REQUEST_TIMEOUT = 30

app = FastAPI(title="Production Planner API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET"],
    allow_headers=["*"],
)


def _headers():
    return {
        "Authorization": f"token {ERP_API_KEY}:{ERP_API_SECRET}",
        "Accept": "application/json",
        "Expect": "",
    }


def erp_list(doctype: str, fields: list, filters: Optional[list] = None, order_by: Optional[str] = None):
    """Fetch every matching record of a doctype (limit_page_length=0 means no limit)."""
    if not ERP_BASE_URL:
        raise HTTPException(status_code=500, detail="ERP_BASE_URL is not configured on the backend")
    params = {"fields": json.dumps(fields), "limit_page_length": 0}
    if filters:
        params["filters"] = json.dumps(filters)
    if order_by:
        params["order_by"] = order_by
    try:
        res = requests.get(
            f"{ERP_BASE_URL}/api/resource/{doctype}",
            headers=_headers(),
            params=params,
            timeout=REQUEST_TIMEOUT,
        )
    except requests.exceptions.RequestException as e:
        raise HTTPException(status_code=502, detail=f"Could not reach ERP: {e}")
    if not res.ok:
        # Frappe puts the useful message in "exception"/"_server_messages"; pass a trimmed version on.
        raise HTTPException(status_code=502, detail=f"ERP returned {res.status_code} for {doctype}: {res.text[:500]}")
    return res.json().get("data", [])


def date_overlap_filters(start_field: str, end_field: str, from_date: Optional[str], to_date: Optional[str]):
    """Records whose [start, end] window overlaps [from_date, to_date]."""
    filters = []
    if to_date:
        filters.append([start_field, "<=", to_date])
    if from_date:
        filters.append([end_field, ">=", from_date])
    return filters


@app.get("/")
def health():
    return {"status": "ok", "erp_configured": bool(ERP_BASE_URL and ERP_API_KEY and ERP_API_SECRET)}


@app.get("/api/get_work_order_data")
def get_work_order_data(
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    item: Optional[str] = None,
    status: Optional[str] = None,
):
    # docstatus < 2 → Draft + Submitted, excludes Cancelled.
    filters = [["docstatus", "<", 2]]
    filters += date_overlap_filters("planned_start_date", "planned_end_date", from_date, to_date)
    if item:
        filters.append(["production_item", "=", item])
    if status:
        filters.append(["status", "=", status])

    fields = [
        "name", "status", "production_item", "item_name", "qty", "produced_qty",
        "planned_start_date", "planned_end_date", "actual_start_date", "actual_end_date",
    ] + WO_EXTRA_FIELDS
    return erp_list("Work Order", fields, filters, order_by="planned_start_date asc")


@app.get("/api/get_job_card_data")
def get_job_card_data(
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    work_order: Optional[str] = None,
    operation: Optional[str] = None,
    status: Optional[str] = None,
    workstation: Optional[str] = None,
):
    filters = [["docstatus", "<", 2]]
    filters += date_overlap_filters("expected_start_date", "expected_end_date", from_date, to_date)
    if work_order:
        filters.append(["work_order", "=", work_order])
    if operation:
        filters.append(["operation", "=", operation])
    if status:
        filters.append(["status", "=", status])
    if workstation:
        filters.append(["workstation", "=", workstation])

    fields = [
        "name", "work_order", "operation", "workstation", "status",
        "expected_start_date", "expected_end_date", "actual_start_date", "actual_end_date",
    ]
    return erp_list("Job Card", fields, filters, order_by="expected_start_date asc")


@app.get("/api/get_filter_options")
def get_filter_options():
    jobs = {
        "work_orders": ("Work Order", ["name", "production_item", "item_name"] + WO_EXTRA_FIELDS, [["docstatus", "<", 2]]),
        "operations": ("Operation", ["name"], None),
        "workstations": ("Workstation", ["name"], None),
    }
    with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        futures = {key: pool.submit(erp_list, dt, fields, filters) for key, (dt, fields, filters) in jobs.items()}

    result, errors = {}, {}
    for key, fut in futures.items():
        try:
            result[key] = fut.result()
        except HTTPException as e:
            # One failing list shouldn't blank the whole filter bar; report it instead of hiding it.
            result[key] = []
            errors[key] = e.detail
    # Only offer items that actually have work orders, not the whole item master.
    items = {}
    for wo in result["work_orders"]:
        code = wo.get("production_item")
        if code and code not in items:
            items[code] = {"item": code, "item_name": wo.get("item_name") or code}
    result["items"] = sorted(items.values(), key=lambda i: i["item_name"])

    if errors:
        result["errors"] = errors
    return result
