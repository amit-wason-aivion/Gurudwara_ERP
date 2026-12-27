import React, { useEffect, useMemo, useState } from 'react';
import SearchableFamilySelect from './SearchableFamilySelect.jsx';

const months = Array.from({ length: 12 }, (_, index) => new Intl.DateTimeFormat('en', { month: 'long' }).format(new Date(2020, index, 1)));
const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));
const dateLabel = value => value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '';
const monthKey = value => String(value || '').slice(0, 7);

export default function FamilyCalendar({ api }) {
  const [families, setFamilies] = useState([]);
  const [familyId, setFamilyId] = useState('');
  const [year, setYear] = useState(new Date().getFullYear());
  const [monthly, setMonthly] = useState([]);
  const [trackingStartMonth, setTrackingStartMonth] = useState('2026-11');
  const [loadingFamilies, setLoadingFamilies] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api('/family-calendar/families')
      .then(result => { if (active) setFamilies(result); })
      .catch(e => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoadingFamilies(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!familyId) { setMonthly([]); return; }
    let active = true;
    setLoading(true);
    setError('');
    api(`/family-calendar?family=${encodeURIComponent(familyId)}&year=${year}`)
      .then(result => {
        if (!active) return;
        setMonthly(result.months || []);
        setTrackingStartMonth(result.tracking_start_month || '2026-11');
      })
      .catch(e => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [familyId, year]);

  const totals = useMemo(() => monthly.reduce((sum, item) => sum + Number(item.amount_received || 0), 0), [monthly]);
  const calendar = useMemo(() => new Map(monthly.map(item => [Number(item.month_number), item])), [monthly]);
  const selectedFamily = families.find(item => item.id === familyId);
  const selectedFamilyIndex = families.findIndex(item => String(item.id) === String(familyId));
  const moveFamily = direction => {
    if (!families.length) return;
    const nextIndex = selectedFamilyIndex < 0
      ? (direction > 0 ? 0 : families.length - 1)
      : (selectedFamilyIndex + direction + families.length) % families.length;
    setFamilyId(families[nextIndex].id);
  };
  const familyStartMonth = monthKey(selectedFamily?.ugrahi_start_month);

  return <section className="family-calendar panel">
    <div className="family-calendar-toolbar">
      <label className="family-calendar-family">Family
        <div className="family-select-navigation">
          <button type="button" className="secondary family-step" aria-label="Previous family" title="Previous family" disabled={loadingFamilies || !families.length} onClick={() => moveFamily(-1)}>‹</button>
          <SearchableFamilySelect families={families} value={familyId} onChange={setFamilyId} emptyLabel={loadingFamilies ? 'Loading families…' : families.length ? 'Select a family' : 'No families available'} disabled={loadingFamilies || !families.length} />
          <button type="button" className="secondary family-step" aria-label="Next family" title="Next family" disabled={loadingFamilies || !families.length} onClick={() => moveFamily(1)}>›</button>
        </div>
      </label>
      <div className="calendar-year">
        <button className="secondary" aria-label="Previous year" onClick={() => setYear(value => value - 1)}>‹</button>
        <label>Year<input aria-label="Calendar year" type="number" min="1900" max="2200" value={year} onChange={event => setYear(Number(event.target.value) || new Date().getFullYear())} /></label>
        <button className="secondary" aria-label="Next year" onClick={() => setYear(value => value + 1)}>›</button>
      </div>
    </div>
    {error && <div className="alert error">{error}</div>}
    {!familyId ? <div className="family-calendar-empty">Choose a family to view payments across the year.</div> : <>
      <div className="family-calendar-summary">
        <div><span>{selectedFamily?.name || 'Family'} · {year}</span><strong>{loading ? 'Loading…' : money(totals)}</strong><small>Total received for this year</small></div>
        <span className="count-pill">12 months</span>
      </div>
      <div className="family-calendar-legend"><span><i className="paid" />Paid</span><span><i className="partial" />Partially paid</span><span><i className="unpaid" />Unpaid</span><span><i className="not-recorded" />Not recorded</span></div>
      <div className={`family-month-grid${loading ? ' is-loading' : ''}`}>
        {months.map((month, index) => {
          const entry = calendar.get(index + 1);
          const key = `${year}-${String(index + 1).padStart(2, '0')}`;
          const received = Number(entry?.amount_received || 0);
          const allocated = Number(entry?.allocated_amount || 0);
          const expected = Number(entry?.expected_amount || 0);
          const count = Number(entry?.payment_count || 0);
          const advanceAmount = Number(entry?.advance_amount || 0);
          const beforeTracking = key < trackingStartMonth;
          const beforeFamilyStart = familyStartMonth && key < familyStartMonth;
          const status = beforeTracking ? 'not-recorded' : beforeFamilyStart ? 'not-started' : allocated >= expected ? 'paid' : allocated > 0 ? 'partial' : 'unpaid';
          const label = status === 'not-recorded' ? 'Not recorded' : status === 'not-started' ? 'Not started' : status === 'paid' ? 'Paid' : status === 'partial' ? 'Partially paid' : 'Unpaid';
          const receiptDate = dateLabel(entry?.last_received_at);
          const advanceDate = dateLabel(entry?.advance_last_received_at);
          const advanceDetail = advanceAmount > 0
            ? `Covered by ${money(advanceAmount)} advance${advanceDate ? ` received ${advanceDate}` : ''}`
            : 'No receipt this month';
          const monthName = months[index];
          const receiptDetail = count === 0
            ? `No receipt in ${monthName}`
            : `Received ${money(received)} · ${count} ${count === 1 ? 'receipt' : 'receipts'}${receiptDate ? ` · last ${receiptDate.replace(/\s+\d{4}$/, '')}` : ''}`;
          const detailLines = status === 'not-recorded'
            ? [`App records begin ${new Date(`${trackingStartMonth}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}`, ...(count ? [receiptDetail] : [])]
            : status === 'not-started'
              ? [`Ugrahi begins ${new Date(`${familyStartMonth}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}`]
              : status === 'paid'
                ? [`Due ${money(expected)} · paid in full`, count ? receiptDetail : advanceDetail]
                : status === 'partial'
                  ? [`Due ${money(expected)} · balance ${money(Math.max(0, expected - allocated))}`, count ? receiptDetail : advanceDetail]
                  : [`Due ${money(expected)} · unpaid`, count ? receiptDetail : `No receipt in ${monthName}`];
          return <article className={`family-month-card ${status}`} key={month}>
            <div className="family-month-card-top"><div className="family-month-name">{month}</div><span className={`family-month-status ${status}`}>{label}</span></div>
            <strong>{loading ? '…' : money(received)}</strong>
            {loading ? <small>Loading month…</small> : detailLines.map((line, lineIndex) => <small key={lineIndex}>{line}</small>)}
          </article>;
        })}
      </div>
    </>}
  </section>;
}
