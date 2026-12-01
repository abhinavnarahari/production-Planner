import React, { useState, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import { openInERP, toLocalISODate } from '../config';

const DAY_WIDTH = 40;
const ROW_HEIGHT = 58;
const HEADER_HEIGHT = 60;

function dateDiffDays(a, b) {
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

function formatDate(d) {
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${d.getDate()} ${months[d.getMonth()]}`;
}

function fmtFull(d) {
  if (!d) return '—';
  return `${d.getDate().toString().padStart(2,'0')}/${(d.getMonth()+1).toString().padStart(2,'0')}/${d.getFullYear()}`;
}

const parseDateSafe = (dateString) => {
  if (!dateString || dateString === 'undefined' || dateString === 'null') return null;
  const dStr = String(dateString).split(' ')[0];
  if (dStr === 'undefined' || dStr === 'null') return null;
  let d;
  if (/^\d{2}-\d{2}-\d{4}$/.test(dStr)) {
    const parts = dStr.split('-');
    d = new Date(`${parts[2]}-${parts[1]}-${parts[0]}`);
  } else {
    d = new Date(dStr);
  }
  if (isNaN(d.getTime())) return null;
  return d;
};

const getStatusColor = (status) => {
  if (status === 'Completed') return '#10b981'; // Green
  if (status === 'In Process' || status === 'In Progress') return '#eab308'; // Yellow
  if (status === 'Draft' || status === 'Not Started') return '#ef4444'; // Red
  if (status === 'Stopped') return '#64748b'; // Gray
  return '#e2e8f0';
};

const GanttSection = ({ tasks, onExport, filters, setFilters, onApply }) => {
  const headerScrollRef = useRef(null);
  const bodyScrollRef = useRef(null);
  const scrollContainerRef = useRef(null);

  const handleOpenERP = (workOrderName) => openInERP('work-order', workOrderName);

  const [filter, setFilter] = useState('all');
  const [viewScale, setViewScale] = useState('day');
  const [sortBy, setSortBy] = useState('default');
  const [hoveredRow, setHoveredRow] = useState(-1);
  const [tooltip, setTooltip] = useState(null);

  const allTasks = tasks || [];
  const today = new Date();
  today.setHours(0,0,0,0);

  // KPI counts
  const totalCount = allTasks.length;
  const completedCount = allTasks.filter(t => t.status === 'Completed').length;
  const inProcessCount = allTasks.filter(t => t.status === 'In Process').length;
  const notStartedCount = allTasks.filter(t => t.status === 'Draft' || t.status === 'Not Started').length;
  const delayedCount = allTasks.filter(t => {
    if (t.status === 'Completed' || t.status === 'Stopped') return false;
    const endD = parseDateSafe(t.planned_end_date || t.end);
    return endD && today > endD;
  }).length;

  // Filter tasks
  const filteredTasks = useMemo(() => {
    let result = allTasks;
    if (filter === 'delayed') {
      result = allTasks.filter(t => {
        if (t.status === 'Completed' || t.status === 'Stopped') return false;
        const endD = parseDateSafe(t.planned_end_date || t.end);
        return endD && today > endD;
      });
    } else if (filter !== 'all') {
      if (filter === 'Not Started') {
        result = allTasks.filter(t => t.status === 'Draft' || t.status === 'Not Started');
      } else {
        result = allTasks.filter(t => t.status === filter);
      }
    }

    return result.map(t => {
      let tStart = parseDateSafe(t.planned_start_date || t.start) || new Date(today);
      let tEnd = parseDateSafe(t.planned_end_date || t.end) || new Date(today);
      if (tStart.getTime() === tEnd.getTime()) tEnd.setDate(tEnd.getDate() + 1);

      let delayLabel = '';
      let delayDays = 0;
      if ((t.status === 'Completed' || t.status === 'Closed') && (t.actual_end_date || t.actual_end)) {
        const aEnd = parseDateSafe(t.actual_end_date || t.actual_end) || new Date(today);
        const diff = dateDiffDays(tEnd, aEnd);
        if (diff > 0) { delayLabel = `+${diff}d late`; delayDays = diff; }
        else if (diff < 0) delayLabel = `${Math.abs(diff)}d early ✓`;
        else delayLabel = 'On Time ✓';
      } else if (t.status !== 'Completed' && t.status !== 'Closed' && t.status !== 'Stopped') {
        const diff = dateDiffDays(tEnd, today);
        if (diff > 0) { delayLabel = `+${diff}d overdue`; delayDays = diff; }
        else if (diff === 0) delayLabel = 'Due Today';
        else delayLabel = `${Math.abs(diff)}d remaining`;
      }
      return { ...t, _start: tStart, _end: tEnd, _delayLabel: delayLabel, _delayDays: delayDays };
    });
  }, [allTasks, filter]);

  // Sort
  const sortedTasks = useMemo(() => {
    const arr = [...filteredTasks];
    if (sortBy === 'delay') arr.sort((a,b) => (b._delayDays||0) - (a._delayDays||0));
    else if (sortBy === 'status') arr.sort((a,b) => (a.status||'').localeCompare(b.status||''));
    else if (sortBy === 'name') arr.sort((a,b) => (a.custom_batch||a.name||a.id||'').localeCompare(b.custom_batch||b.name||b.id||''));
    return arr;
  }, [filteredTasks, sortBy]);

  // Calculate timeline range
  const { ganttStart, totalDays, dates } = useMemo(() => {
    if (sortedTasks.length === 0) return { ganttStart: today, ganttEnd: today, totalDays: 0, dates: [] };
    let minDate = new Date(today);
    let maxDate = new Date(today);

    sortedTasks.forEach(t => {
      const pS = parseDateSafe(t.planned_start_date || t.start);
      const pE = parseDateSafe(t.planned_end_date || t.end);
      let aS = parseDateSafe(t.actual_start_date || t.actual_start);
      let aE = parseDateSafe(t.actual_end_date || t.actual_end);
      const ePS = pS || new Date(today);
      const ePE = pE || new Date(today);
      if (!aS && (t.status === 'Completed' || t.status === 'In Process' || aE)) aS = new Date(ePS);
      if (ePS.getTime() === ePE.getTime()) ePE.setDate(ePE.getDate() + 1);
      if (aS && aE && aS.getTime() === aE.getTime()) aE.setDate(aE.getDate() + 1);
      t._pStart = ePS; t._pEnd = ePE; t._aStart = aS; t._aEnd = aE;
      // IMPORTANT: Copy dates (new Date(...)) when assigning to minDate/maxDate
      // to avoid mutating t._pStart / t._aStart when we later call minDate.setDate()
      if (ePS < minDate) minDate = new Date(ePS);
      if (ePE > maxDate) maxDate = new Date(ePE);
      if (aS && aS < minDate) minDate = new Date(aS);
      if (aE && aE > maxDate) maxDate = new Date(aE);
    });
    minDate.setDate(minDate.getDate() - 3);
    maxDate.setDate(maxDate.getDate() + 3);
    const days = dateDiffDays(minDate, maxDate);
    const dateArr = [];
    for (let i = 0; i <= days; i++) { const d = new Date(minDate); d.setDate(d.getDate() + i); dateArr.push(d); }
    return { ganttStart: minDate, ganttEnd: maxDate, totalDays: days, dates: dateArr };
  }, [sortedTasks]);

  const colWidth = viewScale === 'week' ? DAY_WIDTH * 7 : DAY_WIDTH;
  const displayDates = viewScale === 'week' ? dates.filter((d, i) => d.getDay() === 1 || i === 0) : dates;
  const chartWidth = Math.max(displayDates.length * colWidth, 800);
  
  const todayOffset = dateDiffDays(ganttStart, today);
  const todayX = viewScale === 'week' ? (todayOffset / 7) * colWidth : todayOffset * colWidth;

  const handleExportXLSX = () => {
    const headers = ['Work Order','Item','Status','Qty','Produced Qty','Planned Start','Planned End','Actual Start','Actual End','Delay'];
    const rows = sortedTasks.map(t => [
      t.custom_batch || t.name || t.id, t.item_name || t.production_item || '—', t.status || '',
      t.qty || 0, t.produced_qty || 0,
      fmtFull(t._pStart), fmtFull(t._pEnd), fmtFull(t._aStart), fmtFull(t._aEnd),
      t._delayLabel || '—'
    ]);
    const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    // Auto column widths
    worksheet['!cols'] = headers.map((h, i) => ({ wch: Math.max(h.length, ...rows.map(r => String(r[i] ?? '').length)) + 2 }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Work Orders');
    XLSX.writeFile(workbook, `work_orders_${toLocalISODate(new Date())}.xlsx`);
  };

  const getOffset = (date) => {
    const off = dateDiffDays(ganttStart, date);
    return viewScale === 'week' ? (off / 7) * colWidth : off * colWidth;
  };

  // Sync scroll
  const handleBodyScroll = (e) => {
    if (headerScrollRef.current) {
      headerScrollRef.current.scrollLeft = e.target.scrollLeft;
    }
  };

  return (
    <div className="ref-gantt-content">
        {/* KPI Cards */}
        <div style={{display:'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px', marginBottom: '20px'}}>
            {[
              { label: 'TOTAL ORDERS', count: totalCount, bg: '#27231e', f: 'all' },
              { label: 'COMPLETED', count: completedCount, bg: '#637b69', f: 'Completed' },
              { label: 'IN PROCESS', count: inProcessCount, bg: '#b35520', f: 'In Process' },
              { label: 'NOT STARTED', count: notStartedCount, bg: '#5a5753', f: 'Not Started' },
              { label: 'DELAYED', count: delayedCount, bg: '#ef4444', f: 'delayed' },
            ].map(kpi => (
              <div key={kpi.f} className="ref-solid-card" style={{background: kpi.bg, cursor:'pointer', border: filter === kpi.f ? '3px solid #fff' : '3px solid transparent', outline: filter === kpi.f ? `2px solid ${kpi.bg}` : 'none', transition: 'all 0.2s', padding:'16px 20px', borderRadius:'12px', color:'#fff'}} onClick={() => setFilter(kpi.f)}>
                  <div style={{fontSize:'10px', fontWeight:700, opacity:0.8, letterSpacing:'0.5px', marginBottom:'4px'}}>{kpi.label}</div>
                  <div style={{fontSize:'32px', fontWeight:800}}>{kpi.count}</div>
              </div>
            ))}
        </div>

        {/* Main Panel */}
        <div className="ref-panel" style={{padding:'20px 0'}}>
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'flex-end', marginBottom: '20px', flexWrap:'wrap', gap:'16px', padding:'0 20px'}}>
                <div>
                    <div className="ref-panel-title" style={{fontSize: '20px', marginBottom: '4px'}}>Work Order Schedule</div>
                    <div className="ref-panel-sub" style={{marginBottom:'0'}}>Planned vs Actual timeline of all active manufacturing orders</div>
                </div>
                
                <div style={{display:'flex', gap:'10px', alignItems:'center', flexWrap:'wrap'}}>
                    {filters && (
                        <div style={{display:'flex', gap:'10px', alignItems:'center', background:'#f8f6f0', padding:'6px 12px', borderRadius:'8px', border:'1px solid #e7e5df'}}>
                            <div style={{display:'flex', alignItems:'center', gap:'6px'}}>
                                <span style={{fontSize:'11px', fontWeight:600, color:'#8c8a86'}}>FROM</span>
                                <input type="date" value={filters.from_date} onChange={e => setFilters({...filters, from_date: e.target.value})} style={{padding:'4px 8px', border:'1px solid #e7e5df', borderRadius:'6px', outline:'none', fontFamily:'Inter, sans-serif', fontSize:'12px', fontWeight:600, color:'#27231e'}} />
                            </div>
                            <div style={{display:'flex', alignItems:'center', gap:'6px'}}>
                                <span style={{fontSize:'11px', fontWeight:600, color:'#8c8a86'}}>TO</span>
                                <input type="date" value={filters.to_date} onChange={e => setFilters({...filters, to_date: e.target.value})} style={{padding:'4px 8px', border:'1px solid #e7e5df', borderRadius:'6px', outline:'none', fontFamily:'Inter, sans-serif', fontSize:'12px', fontWeight:600, color:'#27231e'}} />
                            </div>
                            <button onClick={onApply} style={{padding:'5px 12px', background:'#b35520', color:'#fff', border:'none', borderRadius:'6px', fontSize:'11px', fontWeight:700, cursor:'pointer', fontFamily:'Inter, sans-serif'}}><i className="fa-solid fa-rotate-right" style={{marginRight:'4px'}}></i>Load</button>
                        </div>
                    )}

                    <select value={sortBy} onChange={e => setSortBy(e.target.value)} style={{padding:'6px 10px', borderRadius:'8px', border:'1px solid #e7e5df', fontSize:'12px', fontWeight:600, color:'#27231e', fontFamily:'Inter, sans-serif', background:'#fff', cursor:'pointer', height:'34px'}}>
                      <option value="default">Default Sort</option>
                      <option value="delay">Most Delayed</option>
                      <option value="status">By Status</option>
                      <option value="name">By Name</option>
                    </select>
                    
                    <div className="gantt-btn-group" style={{display:'flex', background:'#f8f6f0', padding:'2px', borderRadius:'8px', border:'1px solid #e7e5df'}}>
                        {[{k:'day',l:'Day'},{k:'week',l:'Week'}].map(m => (
                          <button key={m.k} className={`gantt-filter-btn ${viewScale === m.k ? 'active' : ''}`} onClick={() => setViewScale(m.k)} style={{padding:'4px 12px', background: viewScale === m.k ? '#fff' : 'transparent', border: 'none', borderRadius:'6px', fontSize:'12px', fontWeight:600, color: viewScale === m.k ? '#b35520' : '#8c8a86', cursor:'pointer', transition:'all 0.2s', boxShadow: viewScale === m.k ? '0 1px 3px rgba(0,0,0,0.05)' : 'none'}}>{m.l}</button>
                        ))}
                    </div>
                    
                    <button onClick={handleExportXLSX} style={{padding:'0 16px', height:'34px', borderRadius:'8px', border:'none', background:'#27231e', color:'#fff', fontSize:'12px', fontWeight:700, cursor:'pointer', display:'flex', alignItems:'center', gap:'6px', fontFamily:'Inter, sans-serif'}}>
                      <i className="fa-solid fa-file-excel"></i> Export XLSX
                    </button>
                </div>
            </div>

            {/* Legend */}
            <div style={{display:'flex', gap: '18px', marginBottom: '16px', fontSize: '12px', color: '#8c8a86', flexWrap: 'wrap', padding:'0 20px', fontWeight: 600}}>
                {[
                  {c:'#fef08a', b:'#ca8a04', l:'Planned'},
                  {c:'#458739', b:'#2d5c24', l:'Actual (On Time)'},
                  {c:'#ef4444', b:'#b91c1c', l:'Delayed'},
                  {c:'#cbd5e1', b:'#6e6b66', l:'Missed (Not Started)'},
                  {c:'#b35520', b:'#b35520', l:'Today'}
                ].map(legend => (
                  <div key={legend.l} style={{display:'flex', alignItems:'center', gap: '6px'}}>
                    <span style={{width:'16px',height:'10px', borderRadius:'2px', background:legend.c, display:'inline-block', border:`2px solid ${legend.b}`}}></span> {legend.l}
                  </div>
                ))}
            </div>

            {sortedTasks.length === 0 ? (
              <div style={{textAlign:'center', padding:'60px 20px', color:'#a3aed1', fontSize:'15px'}}>
                  <i className="fa-solid fa-bars-staggered" style={{fontSize:'40px', marginBottom:'12px', display:'block', opacity:0.4}}></i>
                  No Work Orders match this filter
              </div>
            ) : (
              <div style={{margin:'0 20px', border:'2px solid #e7e5df', borderRadius: '8px', background:'#fff', height:'600px', display:'flex', flexDirection:'column', overflow:'hidden'}} ref={scrollContainerRef}>
                  
                  {/* STICKY HEADER */}
                  <div style={{display:'flex', flexShrink:0, borderBottom:'2px solid #e7e5df', background:'#fbfaf9', zIndex:10}}>
                      {/* Sidebar Header */}
                      <div style={{width:'260px', flexShrink:0, padding:'0 14px', display:'flex', alignItems:'center', height: HEADER_HEIGHT, fontWeight:700, fontSize:'12px', color:'#8c8a86', textTransform:'uppercase', borderRight:'2px solid #e7e5df', letterSpacing:'0.5px'}}>
                          Work Order
                      </div>
                      {/* Timeline Header SVG */}
                      <div style={{flex:1, overflow:'hidden'}} ref={headerScrollRef}>
                          <svg width={chartWidth} height={HEADER_HEIGHT} style={{display:'block'}}>
                            {displayDates.map((d, i) => {
                              const x = i * colWidth;
                              const isWeekend = d.getDay() === 0 || d.getDay() === 6;
                              const isToday = d.toDateString() === today.toDateString();
                              return (
                                <g key={i}>
                                  <rect x={x} y={0} width={colWidth} height={HEADER_HEIGHT} fill={isToday ? '#fcedea' : isWeekend ? '#f8fafc' : '#fff'} />
                                  <line x1={x} y1={0} x2={x} y2={HEADER_HEIGHT} stroke="#e7e5df" strokeWidth="1" />
                                  <text x={x + colWidth/2} y={26} textAnchor="middle" fontSize="10" fontWeight="700" fill={isToday ? '#b35520' : '#8c8a86'} fontFamily="Inter, sans-serif">
                                    {formatDate(d)}
                                  </text>
                                  {viewScale === 'day' && (
                                    <text x={x + colWidth/2} y={42} textAnchor="middle" fontSize="9" fontWeight="600" fill={isToday ? '#b35520' : '#a3a19c'} fontFamily="Inter, sans-serif">
                                      {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getDay()]}
                                    </text>
                                  )}
                                </g>
                              );
                            })}
                            {/* Today marker top */}
                            {todayX > 0 && todayX < chartWidth && (
                              <g>
                                <rect x={todayX - 22} y={HEADER_HEIGHT - 20} width={44} height={16} rx={4} fill="#b35520" />
                                <text x={todayX} y={HEADER_HEIGHT - 9} textAnchor="middle" fontSize="9" fontWeight="700" fill="#fff" fontFamily="Inter, sans-serif">Today</text>
                              </g>
                            )}
                          </svg>
                      </div>
                  </div>
                  {/* UNIFIED SCROLLABLE BODY */}
                  <div style={{flex:1, overflow:'auto', position:'relative'}} ref={bodyScrollRef} onScroll={handleBodyScroll}>
                      <div style={{width: 260 + chartWidth, display:'flex', position:'relative'}}>
                          
                          {/* STICKY LEFT SIDEBAR */}
                          <div style={{width:'260px', flexShrink:0, borderRight:'2px solid #e7e5df', background:'#fbfaf9', position:'sticky', left:0, zIndex:5}}>
                              {sortedTasks.map((t, i) => {
                                let dotColor = getStatusColor(t.status);
                                const pct = t.qty ? Math.round(((t.produced_qty || 0) / t.qty) * 100) : 0;
                                return (
                                  <div key={t.id || i} style={{height: ROW_HEIGHT, display:'flex', alignItems:'center', padding:'0 12px', borderBottom:'1px solid #e7e5df', gap:'8px', background: hoveredRow === i ? '#fbfaf9' : 'transparent', transition:'background 0.15s'}} onMouseEnter={() => setHoveredRow(i)} onMouseLeave={() => setHoveredRow(-1)}>
                                      <span style={{width:'8px', height:'8px', borderRadius:'50%', background: dotColor, flexShrink:0}}></span>
                                      <div style={{overflow:'hidden', flex:1}}>
                                          <div 
                                              onClick={() => handleOpenERP(t.name || t.id)}
                                              style={{fontSize:'11px', fontWeight:700, color:'#b35520', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', maxWidth:'180px', cursor:'pointer', textDecoration:'none'}}
                                              onMouseEnter={(e) => e.target.style.textDecoration = 'underline'}
                                              onMouseLeave={(e) => e.target.style.textDecoration = 'none'}
                                              title={`${t.name}${t.item_name ? ` · ${t.item_name}` : ''} — click to open in ERP`}
                                          >
                                              {t.custom_batch || t.name || t.id}
                                          </div>
                                          {t.item_name && <div style={{fontSize:'10px', color:'#5a5753', fontWeight:600, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', maxWidth:'180px'}}>{t.item_name}</div>}
                                          <div style={{fontSize:'9px', color:'#94a3b8', fontWeight:500}}>{t.status}{t._delayLabel ? ` · ${t._delayLabel}` : ''}</div>
                                          {t.qty > 0 && (
                                            <div style={{display:'flex', alignItems:'center', gap:'4px', marginTop:'2px'}}>
                                              <div style={{flex:1, height:'3px', background:'#e2e8f0', borderRadius:'2px', overflow:'hidden'}}>
                                                <div style={{width:`${pct}%`, height:'100%', background: pct >= 100 ? '#10b981' : '#eab308', borderRadius:'2px'}}></div>
                                              </div>
                                              <span style={{fontSize:'8px', fontWeight:700, color:'#64748b'}}>{pct}%</span>
                                            </div>
                                          )}
                                      </div>
                                  </div>
                                );
                              })}
                          </div>

                          {/* RIGHT TIMELINE SVG */}
                          <div style={{width: chartWidth}}>
                              <svg width={chartWidth} height={sortedTasks.length * ROW_HEIGHT + 20} style={{display:'block'}}>
                              
                              {/* Background grid */}
                              {displayDates.map((d, i) => {
                                const x = i * colWidth;
                                const isWeekend = d.getDay() === 0 || d.getDay() === 6;
                                const isToday = d.toDateString() === today.toDateString();
                                return (
                                  <g key={i}>
                                    <rect x={x} y={0} width={colWidth} height={sortedTasks.length * ROW_HEIGHT + 20} fill={isToday ? '#fcedea' : isWeekend ? '#fbfaf9' : '#fff'} />
                                    <line x1={x} y1={0} x2={x} y2={sortedTasks.length * ROW_HEIGHT + 20} stroke="#e7e5df" strokeWidth="1" />
                                  </g>
                                );
                              })}

                              {/* Row lines + hover highlight */}
                              {sortedTasks.map((_, i) => (
                                <g key={i}>
                                  {hoveredRow === i && <rect x={0} y={i * ROW_HEIGHT} width={chartWidth} height={ROW_HEIGHT} fill="#fbfaf9" />}
                                  <line x1={0} y1={(i+1) * ROW_HEIGHT} x2={chartWidth} y2={(i+1) * ROW_HEIGHT} stroke="#e7e5df" strokeWidth="1" />
                                </g>
                              ))}

                              {/* Task bars */}
                              {sortedTasks.map((t, i) => {
                                const rowY = i * ROW_HEIGHT;
                                const pDuration = Math.max(dateDiffDays(t._pStart, t._pEnd), 0);
                                const pX = getOffset(t._pStart);
                                const pW = Math.max(viewScale === 'week' ? (pDuration / 7) * colWidth : pDuration * colWidth, 8);
                                const barHeight = 18;
                                const pY = rowY + 6;

                                let hasActual = false;
                                let aX = 0, aW = 0, aY = rowY + 24;
                                let delayX = 0, delayW = 0;
                                let missedX = 0, missedW = 0;

                                if (t._aStart) {
                                  hasActual = true;
                                  const aEndToUse = t._aEnd || (t.status === 'Completed' || t.status === 'Closed' ? t._pEnd : today);
                                  const onTimeEnd = (aEndToUse > t._pEnd) ? t._pEnd : aEndToUse;
                                  if (t._aStart <= onTimeEnd) {
                                    const onTimeDuration = dateDiffDays(t._aStart, onTimeEnd);
                                    aX = getOffset(t._aStart);
                                    aW = Math.max(viewScale === 'week' ? (onTimeDuration / 7) * colWidth : onTimeDuration * colWidth, 0);
                                    if (aW === 0 && onTimeDuration === 0) aW = 8;
                                  }
                                  if (aEndToUse > t._pEnd) {
                                    const delayDuration = dateDiffDays(t._pEnd, aEndToUse);
                                    delayX = getOffset(t._pEnd);
                                    delayW = Math.max(viewScale === 'week' ? (delayDuration / 7) * colWidth : delayDuration * colWidth, 0);
                                    if (delayW === 0 && delayDuration === 0) delayW = 8;
                                  }
                                } else if (t.status !== 'Completed' && t._pEnd < today) {
                                  // Delayed but not started
                                  hasActual = true;
                                  const delayDuration = dateDiffDays(t._pEnd, today);
                                  delayX = getOffset(t._pEnd);
                                  delayW = Math.max(viewScale === 'week' ? (delayDuration / 7) * colWidth : delayDuration * colWidth, 8);
                                }

                                // Handle "Missed" time for Not Started tasks
                                // Trust actual dates over a stale ERP status (WO can stay "Not Started" after work began)
                                const isNotStarted = (!t.status || t.status === 'Not Started' || t.status === 'Draft') && !t._aStart;
                                if (isNotStarted && t._pStart < today) {
                                  const missedEnd = (t._pEnd < today) ? t._pEnd : today;
                                  missedX = getOffset(t._pStart);
                                  const mDur = dateDiffDays(t._pStart, missedEnd);
                                  missedW = Math.max(viewScale === 'week' ? (mDur / 7) * colWidth : mDur * colWidth, 0);
                                  if (missedW === 0 && mDur === 0) missedW = 8;
                                }

                                // Calculate combined boundary
                                let bX = -1, bW = 0;
                                if (hasActual || missedW > 0) {
                                    let minX = -1, maxX = -1;
                                    if (aW > 0) { minX = aX; maxX = aX + aW; }
                                    if (delayW > 0) { 
                                        if (minX === -1 || delayX < minX) minX = delayX; 
                                        if (maxX === -1 || delayX + delayW > maxX) maxX = delayX + delayW; 
                                    }
                                    if (missedW > 0) {
                                        if (minX === -1 || missedX < minX) minX = missedX; 
                                        if (maxX === -1 || missedX + missedW > maxX) maxX = missedX + missedW;
                                    }
                                    if (minX !== -1) { bX = minX; bW = maxX - minX; }
                                }

                                const midY = pY + barHeight;
                                const pRight = pX + pW;
                                const bRight = bX + bW;

                                let combinedPath = '';
                                if (bW > 0) {
                                    combinedPath = `M ${pX} ${pY} L ${pRight} ${pY} L ${pRight} ${midY} L ${bRight} ${midY} L ${bRight} ${midY + barHeight} L ${bX} ${midY + barHeight} L ${bX} ${midY} L ${pX} ${midY} Z`;
                                } else {
                                    combinedPath = `M ${pX} ${pY} L ${pRight} ${pY} L ${pRight} ${midY} L ${pX} ${midY} Z`;
                                }

                                let statusText = t.status ? String(t.status).toUpperCase() : 'NOT STARTED';
                                if (isNotStarted) statusText = 'NOT STARTED';

                                // Determine Outline Color based on status/delays
                                let outlineColor = '#8c8a86'; // default
                                if (hasActual && aW > 0 && delayW === 0) outlineColor = '#2d5c24'; // Actual (On Time)
                                else if (delayW > 0) outlineColor = '#b91c1c'; // Delayed
                                else if (missedW > 0) outlineColor = '#6e6b66'; // Missed
                                else outlineColor = '#ca8a04'; // Planned only



                                const showTip = (e, text) => {
                                  setTooltip({ x: e.clientX + 15, y: e.clientY - 35, text });
                                };
                                const hideTip = () => setTooltip(null);

                                return (
                                  <g key={t.id || i} onMouseEnter={() => setHoveredRow(i)} onMouseLeave={() => { setHoveredRow(-1); hideTip(); }} onClick={() => handleOpenERP(t.name || t.id)}>
                                    {/* PLANNED FILL */}
                                    <rect x={pX} y={pY} width={pW} height={barHeight} fill="#fef08a" strokeWidth="0" 
                                      onMouseMove={e => showTip(e, `Planned: ${fmtFull(t._pStart)} → ${fmtFull(t._pEnd)}  (${dateDiffDays(t._pStart, t._pEnd)}d)`)}
                                      onMouseLeave={hideTip} style={{cursor:'pointer'}} />

                                    {/* ACTUAL / MISSED FILLS */}
                                    {hasActual && aW > 0 && (
                                      <rect x={aX} y={aY} width={aW} height={barHeight} fill="#458739" strokeWidth="0" 
                                        onMouseMove={e => showTip(e, `Actual: ${fmtFull(t._aStart)} → ${fmtFull(t._aEnd || (t.status==='Completed' || t.status==='Closed' ? t._pEnd : today))}  ✓ On Time`)}
                                        onMouseLeave={hideTip} style={{cursor:'pointer'}} />
                                    )}
                                    {hasActual && delayW > 0 && (
                                      <rect x={delayX} y={aY} width={delayW} height={barHeight} fill="#ef4444" strokeWidth="0" 
                                        onMouseMove={e => showTip(e, `Delayed: ${t._delayLabel || 'Overdue'}`)}
                                        onMouseLeave={hideTip} style={{cursor:'pointer'}} />
                                    )}
                                    {missedW > 0 && (
                                      <rect x={missedX} y={aY} width={missedW} height={barHeight} fill="#cbd5e1" strokeWidth="0" 
                                        onMouseMove={e => showTip(e, `Missed: ${fmtFull(t._pStart)} → ${fmtFull((today > t._pEnd) ? t._pEnd : today)} (Not Started)`)}
                                        onMouseLeave={hideTip} style={{cursor:'pointer'}} />
                                    )}

                                    {/* COMBINED THICK BORDER */}
                                    <path d={combinedPath} fill="none" stroke={outlineColor} strokeWidth="2" strokeLinejoin="round" pointerEvents="none" />

                                    {/* TEXT OVERLAYS */}
                                    {hasActual && aW > 60 && (
                                      <text x={aX + aW / 2} y={aY + 13} textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff" fontFamily="Inter, sans-serif" style={{pointerEvents:'none'}}>{statusText}</text>
                                    )}
                                    {hasActual && delayW > 50 && (
                                      <text x={delayX + delayW / 2} y={aY + 13} textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff" fontFamily="Inter, sans-serif" style={{pointerEvents:'none'}}>DELAYED</text>
                                    )}
                                  </g>
                                );
                              })}

                              {/* Today line body */}
                              {todayX > 0 && todayX < chartWidth && (
                                <line x1={todayX} y1={0} x2={todayX} y2={sortedTasks.length * ROW_HEIGHT + 20} stroke="#b35520" strokeWidth="2" strokeDasharray="4 3" />
                              )}
                          </svg>

                      </div>
                  </div>
                  </div>

                  {/* Floating Tooltip */}
                  {tooltip && (
                    <div style={{position:'fixed', left:tooltip.x, top:tooltip.y, background:'#1e293b', color:'#fff', padding:'6px 10px', borderRadius:'6px', fontSize:'11px', fontWeight:600, whiteSpace:'nowrap', pointerEvents:'none', zIndex:99999, boxShadow:'0 4px 12px rgba(0,0,0,0.2)', fontFamily:'Inter, sans-serif'}}>
                      {tooltip.text}
                    </div>
                  )}

              </div>
            )}
        </div>
    </div>
  );
};
export default GanttSection;
