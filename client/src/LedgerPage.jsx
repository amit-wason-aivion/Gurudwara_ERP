import React, { useState } from 'react';
import { Modal } from './Extra.jsx';

const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));

export default function LedgerPage({ rows = [], submit, month, user }) {
  const canWriteIncome = user.role === 'admin' || user.permissions?.['ledger.write'] === true;
  const canWriteExpense = canWriteIncome || user.permissions?.['ledger.expense.write'] === true;
  const canAdd = canWriteIncome || canWriteExpense;
  const canReverse = user.role === 'admin' || user.permissions?.['ledger.reverse'] === true;
  const [open, setOpen] = useState(false);
  const [reverseEntry, setReverseEntry] = useState(null);
  const [reason, setReason] = useState('');
  const [kind, setKind] = useState(canWriteIncome ? 'income' : 'expense');
  const [form, setForm] = useState({ category: '', amount: '', entry_date: new Date().toISOString().slice(0, 10), method: 'cash', description: '', reference: '' });

  const addEntry = async event => {
    event.preventDefault();
    const ok = await submit('/ledger', { ...form, kind }, 'POST', `${kind} recorded`);
    if (ok) setOpen(false);
  };
  const reverse = async event => {
    event.preventDefault();
    if (!reverseEntry || !reason.trim()) return;
    const ok = await submit(`/ledger/${reverseEntry.id}/reverse`, { reason: reason.trim() }, 'POST', 'Entry reversed');
    if (ok) { setReverseEntry(null); setReason(''); }
  };

  return <>
    <div className="toolbar"><div><span className="toolbar-title">Other income and expenses</span><span className="toolbar-hint">Separate from family ugrahi · {month}</span></div>{canAdd && <button className="primary" onClick={() => setOpen(true)}>＋ Add entry</button>}</div>
    <section className="panel"><div className="table-wrap"><table>
      <thead><tr><th>Type</th><th>Date</th><th>Category</th><th>Description</th><th>Method</th><th>Amount</th><th>Entered by</th><th>Status</th>{canReverse && <th>Correction</th>}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <td><span className={`status ${row.kind === 'income' ? 'paid' : 'disputed'}`}>{row.kind}</span></td>
        <td>{new Date(row.entry_date).toLocaleDateString()}</td><td>{row.category}</td><td>{row.description}</td><td>{row.method}</td><td>{money(row.amount)}</td><td>{row.entered_by_name}</td>
        <td><span className={`status ${row.reversed_at ? 'pending' : row.handed_over ? 'submitted' : 'paid'}`}>{row.reversed_at ? 'Reversed' : row.handed_over ? 'Handed over' : 'Active'}</span>{row.reversal_reason && <small className="sub-cell">{row.reversal_reason}</small>}</td>
        {canReverse && <td>{!row.reversed_at && !row.handed_over && <button className="text-btn" onClick={() => { setReverseEntry(row); setReason(''); }}>Reverse</button>}</td>}
      </tr>)}{!rows.length && <tr><td colSpan={canReverse ? 9 : 8} className="empty">No entries for this month.</td></tr>}</tbody>
    </table></div></section>
    {open && <Modal title="Add income or expense" onClose={() => setOpen(false)}>
      <div className="segmented">{canWriteIncome && <button type="button" className={kind === 'income' ? 'chosen' : ''} onClick={() => setKind('income')}>Income</button>}{canWriteExpense && <button type="button" className={kind === 'expense' ? 'chosen' : ''} onClick={() => setKind('expense')}>Expense</button>}</div>
      <form className="form-grid modal-form" onSubmit={addEntry}>
        <label>Category<input required value={form.category} onChange={event => setForm({ ...form, category: event.target.value })} /></label>
        <label>Amount (₹)<input type="number" min="0.01" step="0.01" required value={form.amount} onChange={event => setForm({ ...form, amount: event.target.value })} /></label>
        <label>Date<input type="date" required value={form.entry_date} onChange={event => setForm({ ...form, entry_date: event.target.value })} /></label>
        <label>Method<select value={form.method} onChange={event => setForm({ ...form, method: event.target.value })}>{['cash', 'bank transfer', 'UPI', 'cheque', 'other'].map(method => <option key={method}>{method}</option>)}</select></label>
        <label className="span-two">Description<input required value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} /></label>
        <label className="span-two">Reference <span className="optional">Optional</span><input value={form.reference} onChange={event => setForm({ ...form, reference: event.target.value })} /></label>
        <div className="form-actions span-two"><button type="button" className="secondary" onClick={() => setOpen(false)}>Cancel</button><button className="primary">Save entry</button></div>
      </form>
    </Modal>}
    {reverseEntry && <Modal title="Reverse ledger entry" onClose={() => setReverseEntry(null)}>
      <p className="form-intro">This keeps the original entry in the audit history and removes it from totals. Add a corrected entry separately.</p>
      <form onSubmit={reverse}>
        <label className="block-label">Reason for reversal<textarea required rows="3" value={reason} onChange={event => setReason(event.target.value)} placeholder="Explain why this entry is being reversed" /></label>
        <div className="form-actions"><button type="button" className="secondary" onClick={() => setReverseEntry(null)}>Cancel</button><button className="danger-button">Reverse entry</button></div>
      </form>
    </Modal>}
  </>;
}
