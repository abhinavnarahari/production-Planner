// The API is served from the same origin (/api/*): a Netlify Function in production, the Vite dev
// server locally. Set VITE_API_BASE_URL only to point the UI at an API hosted elsewhere.
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

// ERP site used for "open in ERP" links. Leave empty to disable those links.
export const ERP_BASE_URL = (import.meta.env.VITE_ERP_BASE_URL || '').replace(/\/+$/, '');

export const APP_TITLE = 'Production Planner';

export const openInERP = (route, name) => {
  if (!ERP_BASE_URL || !name) return;
  window.open(`${ERP_BASE_URL}/app/${route}/${encodeURIComponent(name)}`, '_blank', 'noopener');
};

// YYYY-MM-DD in the user's local timezone (toISOString() would shift to UTC and can land on the previous day).
export const toLocalISODate = (d) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
