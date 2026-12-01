import React, { useState, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import { openInERP, toLocalISODate } from '../config';

// ERPNext Job Card statuses: Open, Work In Progress, Material Transferred, On Hold, Submitted, Completed, Cancelled
const isInProgress = (s) => ['work in progress', 'in progress', 'in process', 'material transferred'].includes(String(s || '').toLowerCase());
const isNotStartedStatus = (s) => !s || ['open', 'draft', 'not started'].includes(String(s).toLowerCase());
const isClosedStatus = (s) => s === 'Completed' || s === 'Cancelled';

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
  if (isInProgress(status)) return '#eab308'; // Yellow
  if (isNotStartedStatus(status)) return '#ef4444'; // Red
  if (status === 'Cancelled' || status === 'Stopped' || status === 'On Hold') return '#64748b'; // Gray
  return '#e2e8f0';
};

const JobCardGanttSection = ({ jobCards, filters, setFilters, onApply, workOrders }) => {
  const headerScrollRef = useRef(null);
  const bodyScrollRef = useRef(null);
  const scrollContainerRef = useRef(null);

  const handleOpenERP = (jcName) => openInERP('job-card', jcName);

  const [filter, setFilter] = useState('all');
  const [viewScale, setViewScale] = useState('day');
  const [hoveredRow, setHoveredRow] = useState(-1);
  const [tooltip, setTooltip] = useState(null);
  const [collapsedWOs, setCollapsedWOs] = useState({});

  const allCards = jobCards || [];
  const today = new Date();
  today.setHours(0,0,0,0);

  const isOverdue = (t) => {
    if (isClosedStatus(t.status)) return false;
    const endD = parseDateSafe(t.expected_end_date);
    return !!endD && today > endD;
  };

  // Group by Work Order
  const groupedTasks = useMemo(() => {
    let result = allCards;
    if (filter === 'delayed') {
      result = allCards.filter(isOverdue);
    } else if (filter === 'Not Started') {
      result = allCards.filter(t => isNotStartedStatus(t.status));
    } else if (filter === 'in_progress') {
      result = allCards.filter(t => isInProgress(t.status));
    } else if (filter !== 'all') {
      result = allCards.filter(t => t.status === filter);
    }

    const groups = {};
    result.forEach(jc => {
      const wo = jc.work_order || 'Unknown Work Order';
      let batch = wo;
      if (workOrders && workOrders.length) {
          const woDoc = workOrders.find(w => w.name === wo);
          if (woDoc && woDoc.custom_batch) batch = woDoc.custom_batch;
      }

      if (!groups[wo]) {
        groups[wo] = { isWoRow: true, id: wo, name: wo, batch: batch, children: [], status: 'In Progress' };
      }
      
      let tStart = parseDateSafe(jc.expected_start_date) || new Date(today);
      let tEnd = parseDateSafe(jc.expected_end_date) || new Date(today);
      if (tStart.getTime() === tEnd.getTime()) tEnd.setDate(tEnd.getDate() + 1);
      
      let aStart = parseDateSafe(jc.actual_start_date) || null;
      let aEnd = parseDateSafe(jc.actual_end_date) || null;
      if (!aStart && (jc.status === 'Completed' || isInProgress(jc.status) || aEnd)) aStart = new Date(tStart);
      if (aStart && aEnd && aStart.getTime() === aEnd.getTime()) aEnd.setDate(aEnd.getDate() + 1);

      let delayLabel = '';
      if (!isClosedStatus(jc.status)) {
        const diff = dateDiffDays(tEnd, today);
        if (diff > 0) delayLabel = `+${diff}d overdue`;
      }
      groups[wo].children.push({ ...jc, _start: tStart, _end: tEnd, _aStart: aStart, _aEnd: aEnd, _delayLabel: delayLabel });
    });
    
    // Sort children by start date
    Object.values(groups).forEach(g => {
        g.children.sort((a,b) => a._start - b._start);
    });

    return Object.values(groups).sort((a,b) => a.name.localeCompare(b.name));
  }, [allCards, filter]);

  // Flatten based on collapse state
  const displayRows = useMemo(() => {
      const rows = [];
      groupedTasks.forEach(g => {
          rows.push(g); // Add parent row
          if (!collapsedWOs[g.name]) {
              g.children.forEach(c => rows.push(c)); // Add children
          }
      });
      return rows;
  }, [groupedTasks, collapsedWOs]);


  // Calculate timeline range using all available children dates
  const { ganttStart, totalDays, dates } = useMemo(() => {
    let minDate = new Date(today);
    let maxDate = new Date(today);
    let hasData = false;

    groupedTasks.forEach(g => {
        g.children.forEach(c => {
            hasData = true;
            if (c._start < minDate) minDate = new Date(c._start);
            if (c._end > maxDate) maxDate = new Date(c._end);
        });
    });
    
    if (!hasData) return { ganttStart: today, ganttEnd: today, totalDays: 0, dates: [] };

    minDate.setDate(minDate.getDate() - 3);
    maxDate.setDate(maxDate.getDate() + 3);
    const days = dateDiffDays(minDate, maxDate);
    const dateArr = [];
    for (let i = 0; i <= days; i++) { const d = new Date(minDate); d.setDate(d.getDate() + i); dateArr.push(d); }
    return { ganttStart: minDate, ganttEnd: maxDate, totalDays: days, dates: dateArr };
  }, [groupedTasks]);

  const colWidth = viewScale === 'week' ? DAY_WIDTH * 7 : DAY_WIDTH;
  const displayDates = viewScale === 'week' ? dates.filter((d, i) => d.getDay() === 1 || i === 0) : dates;
  const chartWidth = Math.max(displayDates.length * colWidth, 800);
  
  const todayOffset = dateDiffDays(ganttStart, today);
  const todayX = viewScale === 'week' ? (todayOffset / 7) * colWidth : todayOffset * colWidth;

  const handleExportXLSX = () => {
    const headers = ['Job Card ID', 'Work Order', 'Operation', 'Workstation', 'Status', 'Expected Start', 'Expected End', 'Duration (Days)'];
    const rows = allCards.map(t => [
      t.name || t.id, t.work_order || '', t.operation || '', t.workstation || '', t.status || '',
      fmtFull(parseDateSafe(t.expected_start_date)), fmtFull(parseDateSafe(t.expected_end_date)),
      dateDiffDays(parseDateSafe(t.expected_start_date)||today, parseDateSafe(t.expected_end_date)||today)
    ]);
    const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    // Auto column widths
    worksheet['!cols'] = headers.map((h, i) => ({ wch: Math.max(h.length, ...rows.map(r => String(r[i] ?? '').length)) + 2 }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Job Cards');
    XLSX.writeFile(workbook, `job_cards_${toLocalISODate(new Date())}.xlsx`);
  };

  const getOffset = (date) => {
    const off = dateDiffDays(ganttStart, date);
    return viewScale === 'week' ? (off / 7) * colWidth : off * colWidth;
  };

  const handleBodyScroll = (e) => {
    if (headerScrollRef.current) {
      headerScrollRef.current.scrollLeft = e.target.scrollLeft;
    }
  };

  const toggleCollapse = (woName) => {
      setCollapsedWOs(prev => ({...prev, [woName]: !prev[woName]}));
  };

  // KPI counts
  const totalCount = allCards.length;
  const completedCount = allCards.filter(t => t.status === 'Completed').length;
  const inProcessCount = allCards.filter(t => isInProgress(t.status)).length;
  const notStartedCount = allCards.filter(t => isNotStartedStatus(t.status)).length;
  const delayedCount = allCards.filter(isOverdue).length;

  return (
    <div className="ref-gantt-content">
        {/* KPI Cards */}
        <div style={{display:'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px', marginBottom: '20px'}}>
            {[
              { label: 'TOTAL JOB CARDS', count: totalCount, bg: '#27231e', f: 'all' },
              { label: 'COMPLETED', count: completedCount, bg: '#637b69', f: 'Completed' },
              { label: 'IN PROGRESS', count: inProcessCount, bg: '#b35520', f: 'in_progress' },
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
                    <div className="ref-panel-title" style={{fontSize: '20px', marginBottom: '4px'}}>Job Card Schedule</div>
                    <div className="ref-panel-sub" style={{marginBottom:'0'}}>Execution schedule of Operations grouped by Work Order</div>
                </div>
                
                <div style={{display:'flex', gap:'10px', alignItems:'center', flexWrap:'wrap'}}>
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

            {displayRows.length === 0 ? (
              <div style={{textAlign:'center', padding:'60px 20px', color:'#a3aed1', fontSize:'15px'}}>
                  <i className="fa-solid fa-bars-staggered" style={{fontSize:'40px', marginBottom:'12px', display:'block', opacity:0.4}}></i>
                  No Job Cards match this filter
              </div>
            ) : (
              <div style={{margin:'0 20px', border:'2px solid #e7e5df', borderRadius: '8px', background:'#fff', height:'600px', display:'flex', flexDirection:'column', overflow:'hidden'}} ref={scrollContainerRef}>
                  
                  {/* STICKY HEADER */}
                  <div style={{display:'flex', flexShrink:0, borderBottom:'2px solid #e7e5df', background:'#fbfaf9', zIndex:10}}>
                      {/* Sidebar Header */}
                      <div style={{width:'260px', flexShrink:0, padding:'0 14px', display:'flex', alignItems:'center', height: HEADER_HEIGHT, fontWeight:700, fontSize:'12px', color:'#8c8a86', textTransform:'uppercase', borderRight:'2px solid #e7e5df', letterSpacing:'0.5px'}}>
                          Job Card / Operation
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
                              {displayRows.map((row, i) => {
                                if (row.isWoRow) {
                                    // Parent Row
                                    return (
                                        <div key={row.name} onClick={() => toggleCollapse(row.name)} style={{height: ROW_HEIGHT, display:'flex', alignItems:'center', padding:'0 12px', borderBottom:'1px solid #e7e5df', background: '#f5f5f4', cursor:'pointer', fontWeight: 700}}>
                                            <i className={`fa-solid fa-chevron-${collapsedWOs[row.name] ? 'right' : 'down'}`} style={{fontSize:'12px', marginRight:'8px', color:'#8c8a86'}}></i>
                                            <div style={{fontSize:'12px', color:'#27231e', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis'}} title={row.batch}>{row.batch}</div>
                                        </div>
                                    );
                                } else {
                                    // Child Row (Job Card)
                                    let dotColor = getStatusColor(row.status);
                                    return (
                                        <div key={row.name} style={{height: ROW_HEIGHT, display:'flex', alignItems:'center', padding:'0 12px 0 32px', borderBottom:'1px solid #e7e5df', gap:'8px', background: hoveredRow === i ? '#fbfaf9' : '#fff', transition:'background 0.15s'}} onMouseEnter={() => setHoveredRow(i)} onMouseLeave={() => setHoveredRow(-1)}>
                                            <span style={{width:'8px', height:'8px', borderRadius:'50%', background: dotColor, flexShrink:0}}></span>
                                            <div style={{overflow:'hidden', flex:1}}>
                                                <div 
                                                    onClick={() => handleOpenERP(row.name)}
                                                    style={{fontSize:'11px', fontWeight:700, color:'#b35520', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', cursor:'pointer', textDecoration:'none'}}
                                                    onMouseEnter={(e) => e.target.style.textDecoration = 'underline'}
                                                    onMouseLeave={(e) => e.target.style.textDecoration = 'none'}
                                                >
                                                    {row.operation || row.name}
                                                </div>
                                                <div style={{fontSize:'9px', color:'#94a3b8', fontWeight:500}}>
                                                    {row.status}{row.workstation ? ` · ${row.workstation}` : ''}{row._delayLabel ? ` · ${row._delayLabel}` : ''}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                }
                              })}
                          </div>

                          {/* RIGHT TIMELINE SVG */}
                          <div style={{width: chartWidth}}>
                              <svg width={chartWidth} height={displayRows.length * ROW_HEIGHT + 20} style={{display:'block'}}>
                              
                              {/* Background grid */}
                              {displayDates.map((d, i) => {
                                const x = i * colWidth;
                                const isWeekend = d.getDay() === 0 || d.getDay() === 6;
                                const isToday = d.toDateString() === today.toDateString();
                                return (
                                  <g key={i}>
                                    <rect x={x} y={0} width={colWidth} height={displayRows.length * ROW_HEIGHT + 20} fill={isToday ? '#fcedea' : isWeekend ? '#fbfaf9' : '#fff'} />
                                    <line x1={x} y1={0} x2={x} y2={displayRows.length * ROW_HEIGHT + 20} stroke="#e7e5df" strokeWidth="1" />
                                  </g>
                                );
                              })}

                              {/* Row lines */}
                              {displayRows.map((row, i) => (
                                <g key={i}>
                                  {hoveredRow === i && !row.isWoRow && <rect x={0} y={i * ROW_HEIGHT} width={chartWidth} height={ROW_HEIGHT} fill="#fbfaf9" />}
                                  {row.isWoRow && <rect x={0} y={i * ROW_HEIGHT} width={chartWidth} height={ROW_HEIGHT} fill="#f5f5f4" />}
                                  <line x1={0} y1={(i+1) * ROW_HEIGHT} x2={chartWidth} y2={(i+1) * ROW_HEIGHT} stroke="#e7e5df" strokeWidth="1" />
                                </g>
                              ))}

                              {/* Task bars */}
                              {displayRows.map((t, i) => {
                                if (t.isWoRow) return null; // Don't render bars for parent rows

                                const rowY = i * ROW_HEIGHT;
                                const pDuration = Math.max(dateDiffDays(t._start, t._end), 0);
                                const pX = getOffset(t._start);
                                const pW = Math.max(viewScale === 'week' ? (pDuration / 7) * colWidth : pDuration * colWidth, 8);
                                const barHeight = 18;
                                const pY = rowY + 6;

                                let hasActual = false;
                                let aX = 0, aW = 0, aY = rowY + 24;
                                let delayX = 0, delayW = 0;
                                let missedX = 0, missedW = 0;

                                if (t._aStart) {
                                  hasActual = true;
                                  const aEndToUse = t._aEnd || (t.status === 'Completed' ? t._end : today);
                                  const onTimeEnd = (aEndToUse > t._end) ? t._end : aEndToUse;
                                  if (t._aStart <= onTimeEnd) {
                                    const onTimeDuration = dateDiffDays(t._aStart, onTimeEnd);
                                    aX = getOffset(t._aStart);
                                    aW = Math.max(viewScale === 'week' ? (onTimeDuration / 7) * colWidth : onTimeDuration * colWidth, 0);
                                    if (aW === 0 && onTimeDuration === 0) aW = 8;
                                  }
                                  if (aEndToUse > t._end) {
                                    const delayDuration = dateDiffDays(t._end, aEndToUse);
                                    delayX = getOffset(t._end);
                                    delayW = Math.max(viewScale === 'week' ? (delayDuration / 7) * colWidth : delayDuration * colWidth, 0);
                                    if (delayW === 0 && delayDuration === 0) delayW = 8;
                                  }
                                } else if (t.status !== 'Completed' && t._end < today) {
                                  hasActual = true;
                                  const delayDuration = dateDiffDays(t._end, today);
                                  delayX = getOffset(t._end);
                                  delayW = Math.max(viewScale === 'week' ? (delayDuration / 7) * colWidth : delayDuration * colWidth, 8);
                                }

                                const isNotStarted = isNotStartedStatus(t.status) && !t._aStart;
                                if (isNotStarted && t._start < today) {
                                  const missedEnd = (t._end < today) ? t._end : today;
                                  missedX = getOffset(t._start);
                                  const mDur = dateDiffDays(t._start, missedEnd);
                                  missedW = Math.max(viewScale === 'week' ? (mDur / 7) * colWidth : mDur * colWidth, 0);
                                  if (missedW === 0 && mDur === 0) missedW = 8;
                                }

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

                                let outlineColor = '#8c8a86'; 
                                if (hasActual && aW > 0 && delayW === 0) outlineColor = '#2d5c24'; 
                                else if (delayW > 0) outlineColor = '#b91c1c'; 
                                else if (missedW > 0) outlineColor = '#6e6b66';
                                else outlineColor = '#ca8a04'; 

                                const showTip = (e, text) => {
                                  setTooltip({ x: e.clientX + 15, y: e.clientY - 35, text });
                                };
                                const hideTip = () => setTooltip(null);

                                return (
                                  <g key={t.id || i} onMouseEnter={() => setHoveredRow(i)} onMouseLeave={() => { setHoveredRow(-1); hideTip(); }} onClick={() => handleOpenERP(t.name)}>
                                    <rect x={pX} y={pY} width={pW} height={barHeight} fill="#fef08a" strokeWidth="0" 
                                      onMouseMove={e => showTip(e, `Planned: ${fmtFull(t._start)} → ${fmtFull(t._end)}  (${dateDiffDays(t._start, t._end)}d)`)}
                                      onMouseLeave={hideTip} style={{cursor:'pointer'}} />

                                    {hasActual && aW > 0 && (
                                      <rect x={aX} y={aY} width={aW} height={barHeight} fill="#458739" strokeWidth="0" 
                                        onMouseMove={e => showTip(e, `Actual: ${fmtFull(t._aStart)} → ${fmtFull(t._aEnd || (t.status==='Completed'?t._end:today))}  ✓ On Time`)}
                                        onMouseLeave={hideTip} style={{cursor:'pointer'}} />
                                    )}
                                    {hasActual && delayW > 0 && (
                                      <rect x={delayX} y={aY} width={delayW} height={barHeight} fill="#ef4444" strokeWidth="0" 
                                        onMouseMove={e => showTip(e, `Delayed: ${t._delayLabel || 'Overdue'}`)}
                                        onMouseLeave={hideTip} style={{cursor:'pointer'}} />
                                    )}
                                    {missedW > 0 && (
                                      <rect x={missedX} y={aY} width={missedW} height={barHeight} fill="#cbd5e1" strokeWidth="0" 
                                        onMouseMove={e => showTip(e, `Missed: ${fmtFull(t._start)} → ${fmtFull((today > t._end) ? t._end : today)} (Not Started)`)}
                                        onMouseLeave={hideTip} style={{cursor:'pointer'}} />
                                    )}

                                    <path d={combinedPath} fill="none" stroke={outlineColor} strokeWidth="2" strokeLinejoin="round" pointerEvents="none" />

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
                                <line x1={todayX} y1={0} x2={todayX} y2={displayRows.length * ROW_HEIGHT + 20} stroke="#b35520" strokeWidth="2" strokeDasharray="4 3" />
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
export default JobCardGanttSection;
