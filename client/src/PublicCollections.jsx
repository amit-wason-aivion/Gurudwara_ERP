import React, { useEffect, useMemo, useState } from 'react';
import MonthSelector from './MonthSelector.jsx';

const localMonth = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
};
const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));

export default function PublicCollections() {
  const [month, setMonth] = useState(localMonth);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [rows, setRows] = useState([]);
  const [trackingStartMonth, setTrackingStartMonth] = useState('2026-11');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetch(`/api/public/collections?month=${encodeURIComponent(month)}`)
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not load collections');
        return result;
      })
      .then(result => {
        if (!active) return;
        setRows(result.rows || []);
        setTrackingStartMonth(result.tracking_start_month || '2026-11');
      })
      .catch(reason => { if (active) setError(reason.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [month]);

  const notRecorded = month < trackingStartMonth;
  const visibleRows = useMemo(() => rows.filter(row => {
    const matchesName = row.family_name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
    const status = notRecorded ? 'not-recorded' : String(row.status || '').toLocaleLowerCase().replaceAll(' ', '-');
    const matchesStatus = statusFilter === 'all' || status === statusFilter || (statusFilter === 'partial' && status === 'partially-paid');
    return matchesName && matchesStatus;
  }), [rows, search, statusFilter, notRecorded]);
  const monthLabel = new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

  return <main className="public-collections-page">
    <header className="public-collections-header">
      <div className="public-brand"><span className="brand-mark">ੴ</span><span><b>Singh Sabha</b><small>Gurudwara, Chudiala · Public collections</small></span></div>
      <span className="public-readonly-badge">Read only</span>
    </header>
    <section className="public-collections-content">
      <div className="public-title-row"><div><div className="eyebrow">MONTHLY TRANSPARENCY</div><h1>Collections</h1><p>View family contributions and balances for the selected month.</p></div><MonthSelector className="public-month-picker" value={month} onChange={setMonth}/></div>
      <section className="panel public-collections-panel">
        <div className="public-table-toolbar"><div><h2>{monthLabel}</h2><p>{loading ? 'Loading family records…' : `${visibleRows.length} ${visibleRows.length === 1 ? 'family' : 'families'}`}</p></div><div className="public-table-filters"><label className="public-status-filter">Status<select value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="paid">Paid</option><option value="partial">Partially paid</option><option value="unpaid">Unpaid</option><option value="not-started">Not started</option><option value="not-recorded">Not recorded</option></select></label><label className="public-search"><span className="sr-only">Search family name</span><input type="search" placeholder="Search family name" aria-label="Search family name" value={search} onChange={event => setSearch(event.target.value)}/>{search&&<button type="button" onClick={() => setSearch('')} aria-label="Clear family search">Clear</button>}</label></div></div>
        {error ? <div className="alert error">{error}</div> : <div className="table-wrap"><table className="public-collections-table"><thead><tr><th>Family</th><th>Expected</th><th>Received</th><th>Balance</th><th>Status</th><th>Last payment</th></tr></thead><tbody>{visibleRows.map(row => {
          const status = notRecorded ? 'Not recorded' : row.status;
          const statusClass = status.toLowerCase().replaceAll(' ', '-');
          const date = row.last_payment ? new Date(row.last_payment).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—';
          return <tr key={row.family_name}><td data-label="Family"><b>{row.family_name}</b></td><td data-label="Expected">{notRecorded ? '—' : money(row.expected_amount)}</td><td data-label="Received">{notRecorded ? '\u2014' : money(row.received)}</td><td data-label="Balance" className={!notRecorded && Number(row.balance) > 0 ? 'due' : 'paid'}>{notRecorded ? '—' : money(row.balance)}</td><td data-label="Status"><span className={`status ${statusClass}`}>{status}</span></td><td data-label="Last payment">{notRecorded ? '\u2014' : date}</td></tr>;
        })}{!loading && !visibleRows.length && <tr><td colSpan="6" className="empty">{search.trim() ? 'No family matches that name.' : 'No family records are available.'}</td></tr>}</tbody></table></div>}
        {!error && notRecorded && <p className="public-recording-note">Records begin {new Date(`${trackingStartMonth}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}.</p>}
      </section>
      <p className="public-privacy-note">This page is public. It shows family names and monthly collection amounts only.</p>
    </section>
  </main>;
}
