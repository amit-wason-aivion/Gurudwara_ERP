import React, { useEffect, useState } from 'react';
import './paymentHistory.css';
import SearchableFamilySelect from './SearchableFamilySelect.jsx';

const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));
const methods = ['cash', 'bank transfer', 'UPI', 'cheque', 'other'];
const statuses = ['collected', 'handed_over', 'reversed'];

export default function PaymentHistory({ api, user }) {
  const [families, setFamilies] = useState([]), [users, setUsers] = useState([]);
  const [filters, setFilters] = useState({ month: '', family: '', status: '', method: '', user: '' });
  const [page, setPage] = useState(0), [result, setResult] = useState({ rows: [], total: 0, limit: 50 }), [error, setError] = useState('');
  useEffect(() => {
    api('/families').then(setFamilies).catch(() => setFamilies([]));
    if (!['member', 'granthi'].includes(user.role)) api('/directory/users').then(setUsers).catch(() => setUsers([]));
  }, []);
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ limit: String(result.limit), offset: String(page * result.limit) });
    Object.entries(filters).forEach(([key, value]) => { if (value) params.set(key, value); });
    api(`/payment-history?${params}`).then(data => { if (active) { setResult(data); setError(''); } }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [filters, page]);
  const update = (key, value) => { setPage(0); setFilters(current => ({ ...current, [key]: value })); };
  const pageCount = Math.max(1, Math.ceil(result.total / result.limit));
  const monthLabel = month => new Date(`${month.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  return <>
    <div className="filter-bar payment-history-filters">
      <label>Month <input type="month" value={filters.month} onChange={e => update('month', e.target.value)} /></label>
      <label>Family <SearchableFamilySelect families={families} value={filters.family} onChange={value => update('family', value)} emptyLabel="All families" /></label>
      <label>Status <select value={filters.status} onChange={e => update('status', e.target.value)}><option value="">All statuses</option>{statuses.map(s => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</select></label>
      <label>Payment method <select value={filters.method} onChange={e => update('method', e.target.value)}><option value="">All methods</option>{methods.map(m => <option key={m} value={m}>{m}</option>)}</select></label>
      {!['member', 'granthi'].includes(user.role) && <label>Recorded by <select value={filters.user} onChange={e => update('user', e.target.value)}><option value="">All users</option>{users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>}
    </div>
    {error && <div className="alert error">{error}</div>}
    <section className="panel payment-history-panel">
      <div className="panel-heading"><div><h3>Family payments received</h3><p>{result.total} payment records across all months</p></div></div>
      <div className="table-wrap"><table><thead><tr><th>Family</th><th>Received month</th><th>Date received</th><th>Amount received</th><th>Method</th><th>Status</th>{!['member', 'granthi'].includes(user.role) && <th>Recorded by</th>}</tr></thead>
        <tbody>{result.rows.map(row => <tr key={row.id}><td><b>{row.family_name}</b></td><td>{monthLabel(row.month)}</td><td>{new Date(row.paid_at).toLocaleDateString()}</td><td>{money(row.amount)}</td><td>{row.method}</td><td><span className={`status ${row.status === 'reversed' ? 'pending' : 'paid'}`}>{row.status.replaceAll('_', ' ')}</span></td>{!['member', 'granthi'].includes(user.role) && <td>{row.collected_by_name || '—'}</td>}</tr>)}
          {!result.rows.length && <tr><td colSpan={['member', 'granthi'].includes(user.role) ? 6 : 7} className="empty">No family payments match these filters.</td></tr>}
        </tbody></table></div>
      <div className="history-pagination"><span>Page {page + 1} of {pageCount}</span><div><button className="secondary" disabled={page===0} onClick={() => setPage(p => Math.max(0, p - 1))}>Previous</button><button className="secondary" disabled={page + 1 >= pageCount} onClick={() => setPage(p => p + 1)}>Next</button></div></div>
    </section>
  </>;
}
