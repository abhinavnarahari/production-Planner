import axios from 'axios';
import { useEffect, useRef, useState } from 'react';
import GanttSection from './components/GanttSection';
import JobCardGanttSection from './components/JobCardGanttSection';
import { API_BASE_URL, APP_TITLE, toLocalISODate } from './config';

const CustomSelect = ({ value, onChange, options, placeholder }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapperRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(event) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [wrapperRef]);

  const filteredOptions = options.filter(opt => String(opt.label).toLowerCase().includes(search.toLowerCase()));
  const selectedOption = options.find(opt => opt.value === value);

  return (
    <div ref={wrapperRef} className="custom-select-wrapper" style={{ position: 'relative', width: '100%' }}>
      <div className="custom-select-trigger" onClick={() => setIsOpen(!isOpen)}>
        <span>{selectedOption ? selectedOption.label : placeholder}</span>
        <i className={`fa-solid fa-chevron-down ${isOpen ? 'open' : ''}`}></i>
      </div>
      {isOpen && (
        <div className="custom-select-menu">
          <div className="custom-select-search">
            <i className="fa-solid fa-search"></i>
            <input
              type="text"
              placeholder="Search..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              autoFocus
            />
          </div>
          <div className="custom-select-options">
            <div className={`custom-select-option ${value === '' ? 'selected' : ''}`} onClick={() => { onChange(''); setIsOpen(false); setSearch(''); }}>
              {placeholder}
            </div>
            {filteredOptions.map(opt => (
              <div
                key={opt.value}
                className={`custom-select-option ${value === opt.value ? 'selected' : ''}`}
                onClick={() => { onChange(opt.value); setIsOpen(false); setSearch(''); }}
              >
                {opt.label}
              </div>
            ))}
            {filteredOptions.length === 0 && (
              <div className="custom-select-empty">No results found</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const MONTH_OPTIONS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
].map((label, i) => ({ value: String(i + 1), label }));

const WO_STATUS_OPTIONS = ['Draft', 'Not Started', 'In Process', 'Completed', 'Stopped', 'Closed']
  .map(s => ({ value: s, label: s }));

const JC_STATUS_OPTIONS = [
  { value: 'Open', label: 'Open' },
  { value: 'Work In Progress', label: 'In Progress' },
  { value: 'On Hold', label: 'On Hold' },
  { value: 'Completed', label: 'Completed' },
];

// Default window: 30 days back to 30 days ahead, so upcoming planned work is visible too.
const defaultRange = () => {
  const from = new Date(); from.setDate(from.getDate() - 30);
  const to = new Date(); to.setDate(to.getDate() + 30);
  return { from_date: toLocalISODate(from), to_date: toLocalISODate(to) };
};

const monthRange = (year, month) => ({
  from_date: toLocalISODate(new Date(year, month - 1, 1)),
  to_date: toLocalISODate(new Date(year, month, 0)),
});

const TABS = [
  { key: 'work_orders', label: 'Work Order Schedule' },
  { key: 'job_cards', label: 'Job Card Schedule' },
];

// Deep links, e.g. from an ERPNext button:
//   ?work_order=MFG-WO-0001  → Job Card tab filtered to that work order (no date limit)
//   ?tab=job_cards | work_orders
const readUrlParams = () => {
  const p = new URLSearchParams(window.location.search);
  const workOrder = p.get('work_order') || '';
  const tab = p.get('tab');
  return {
    workOrder,
    tab: TABS.some(t => t.key === tab) ? tab : (workOrder ? 'job_cards' : 'work_orders'),
  };
};

const Dashboard = () => {
  const [urlParams] = useState(readUrlParams);
  const [activeTab, setActiveTab] = useState(urlParams.tab);
  const thisYear = new Date().getFullYear().toString();

  const [filters, setFilters] = useState({
    ...defaultRange(), item: '', status: '', month: '', year: thisYear
  });
  const [jcFilters, setJcFilters] = useState({
    ...(urlParams.workOrder ? { from_date: '', to_date: '' } : defaultRange()),
    batch: '', work_order: urlParams.workOrder, operation: '', status: '', workstation: '', month: '', year: thisYear
  });

  const [filterOptions, setFilterOptions] = useState({ items: [], batches: [], work_orders: [], operations: [], workstations: [] });
  const [ganttData, setGanttData] = useState([]);
  const [jobCards, setJobCards] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const describeError = (err) =>
    err?.response?.data?.detail || err?.message || 'Request failed';

  const fetchFilterOptions = async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/api/get_filter_options`);
      setFilterOptions(res.data);
      if (res.data?.errors) console.warn('Some filter lists failed to load', res.data.errors);
    } catch (err) {
      console.error('Error fetching filter options', err);
    }
  };

  const fetchWorkOrders = async (f) => {
    setLoading(true); setError('');
    try {
      const { from_date, to_date, item, status } = f;
      const res = await axios.get(`${API_BASE_URL}/api/get_work_order_data`, { params: { from_date, to_date, item, status } });
      setGanttData(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setError(`Could not load work orders: ${describeError(err)}`);
      setGanttData([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchJobCards = async (f) => {
    setLoading(true); setError('');
    try {
      const { from_date, to_date, batch, work_order, operation, status, workstation } = f;
      const res = await axios.get(`${API_BASE_URL}/api/get_job_card_data`, { params: { from_date, to_date, batch, work_order, operation, status, workstation } });
      setJobCards(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setError(`Could not load job cards: ${describeError(err)}`);
      setJobCards([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchFilterOptions();
    fetchWorkOrders(filters);
    fetchJobCards(jcFilters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isWO = activeTab === 'work_orders';
  const current = isWO ? filters : jcFilters;
  const setCurrent = isWO ? setFilters : setJcFilters;

  const handleApplyFilters = () => {
    if (isWO) fetchWorkOrders(filters);
    else fetchJobCards(jcFilters);
  };

  const handleMonthChange = (month) => {
    const range = month && current.year ? monthRange(Number(current.year), Number(month)) : {};
    setCurrent({ ...current, month, ...range });
  };

  const handleYearChange = (year) => {
    const range = year && current.month ? monthRange(Number(year), Number(current.month)) : {};
    setCurrent({ ...current, year, ...range });
  };

  const handleReset = () => {
    const reset = isWO
      ? { ...filters, item: '', status: '', month: '', year: thisYear, ...defaultRange() }
      : { ...jcFilters, batch: '', work_order: '', operation: '', status: '', workstation: '', month: '', year: thisYear, ...defaultRange() };
    setCurrent(reset);
    if (isWO) fetchWorkOrders(reset); else fetchJobCards(reset);
  };

  const currentYear = new Date().getFullYear();
  const yearOptions = Array.from({ length: 10 }, (_, i) => ({
    value: (currentYear - 2 + i).toString(),
    label: (currentYear - 2 + i).toString()
  }));

  const tabStyle = (key) => ({
    padding: '8px 16px', border: 'none', borderRadius: '6px',
    background: activeTab === key ? '#fff' : 'transparent',
    color: activeTab === key ? '#b35520' : '#8c8a86',
    fontWeight: 700, fontSize: '13px', cursor: 'pointer', transition: '0.2s',
    boxShadow: activeTab === key ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
    fontFamily: 'Inter, sans-serif'
  });

  return (
    <div className="ref-dash-root">
      <div className="ref-header">
        <div className="ref-header-left">
          <div className="ref-header-title">
            <i className="fa-solid fa-industry" style={{ color: '#b35520', marginRight: '10px' }}></i>
            <span style={{ color: '#27231e' }}>{APP_TITLE}</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', background: '#e7e5df', padding: '4px', borderRadius: '8px', marginLeft: '40px' }}>
          {TABS.map(t => (
            <button key={t.key} onClick={() => setActiveTab(t.key)} style={tabStyle(t.key)}>{t.label}</button>
          ))}
        </div>
        <div className="ref-header-actions" style={{ marginLeft: 'auto' }}>
          <button className="ref-icon-btn" onClick={handleApplyFilters} title="Refresh">
            <i className={`fa-solid fa-rotate-right ${loading ? 'fa-spin' : ''}`}></i>
          </button>
        </div>
      </div>

      <div className="ref-dash-content">
        <div className="ref-filter-card">
          <div className="ref-filter-group" style={{ minWidth: '100px', flex: '0.5' }}>
            <label>Month</label>
            <CustomSelect value={current.month} onChange={handleMonthChange} placeholder="All Months" options={MONTH_OPTIONS} />
          </div>
          <div className="ref-filter-group" style={{ minWidth: '80px', flex: '0.5' }}>
            <label>Year</label>
            <CustomSelect value={current.year} onChange={handleYearChange} placeholder="Year" options={yearOptions} />
          </div>

          {isWO ? (
            <>
              <div className="ref-filter-group">
                <label>Item</label>
                <CustomSelect
                  value={filters.item}
                  onChange={v => setFilters({ ...filters, item: v })}
                  placeholder="All Items"
                  options={(filterOptions.items || []).map(i => ({ value: i.item, label: i.item_name }))}
                />
              </div>
              <div className="ref-filter-group">
                <label>Status</label>
                <CustomSelect
                  value={filters.status}
                  onChange={v => setFilters({ ...filters, status: v })}
                  placeholder="All Statuses"
                  options={WO_STATUS_OPTIONS}
                />
              </div>
            </>
          ) : (
            <>
              <div className="ref-filter-group">
                <label>Batch</label>
                <CustomSelect
                  value={jcFilters.batch}
                  onChange={v => setJcFilters({ ...jcFilters, batch: v })}
                  placeholder="All Batches"
                  options={(filterOptions.batches || []).map(b => ({ value: b, label: b }))}
                />
              </div>
              <div className="ref-filter-group">
                <label>Work Order</label>
                <CustomSelect
                  value={jcFilters.work_order}
                  onChange={v => setJcFilters({ ...jcFilters, work_order: v })}
                  placeholder="All Work Orders"
                  options={(filterOptions.work_orders || []).map(w => ({ value: w.name, label: w.custom_batch || w.name }))}
                />
              </div>
              <div className="ref-filter-group">
                <label>Operation</label>
                <CustomSelect
                  value={jcFilters.operation}
                  onChange={v => setJcFilters({ ...jcFilters, operation: v })}
                  placeholder="All Operations"
                  options={(filterOptions.operations || []).map(o => ({ value: o.name, label: o.name }))}
                />
              </div>
              <div className="ref-filter-group">
                <label>Workstation</label>
                <CustomSelect
                  value={jcFilters.workstation}
                  onChange={v => setJcFilters({ ...jcFilters, workstation: v })}
                  placeholder="All Workstations"
                  options={(filterOptions.workstations || []).map(w => ({ value: w.name, label: w.name }))}
                />
              </div>
              <div className="ref-filter-group">
                <label>Status</label>
                <CustomSelect
                  value={jcFilters.status}
                  onChange={v => setJcFilters({ ...jcFilters, status: v })}
                  placeholder="All Statuses"
                  options={JC_STATUS_OPTIONS}
                />
              </div>
            </>
          )}

          <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end' }}>
            <button className="ref-btn-apply" onClick={handleApplyFilters}><i className="fa-solid fa-filter"></i> Apply</button>
            <button className="ref-btn-reset" onClick={handleReset}>Reset</button>
          </div>
        </div>

        {error && (
          <div style={{ margin: '0 0 16px', padding: '12px 16px', borderRadius: '8px', background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: '13px', fontWeight: 600 }}>
            <i className="fa-solid fa-triangle-exclamation" style={{ marginRight: '8px' }}></i>{error}
          </div>
        )}

        {isWO ? (
          <GanttSection tasks={ganttData} filters={filters} setFilters={setFilters} onApply={handleApplyFilters} />
        ) : (
          <JobCardGanttSection jobCards={jobCards} filters={jcFilters} setFilters={setJcFilters} onApply={handleApplyFilters} workOrders={filterOptions.work_orders} />
        )}
      </div>
    </div>
  );
};
export default Dashboard;
