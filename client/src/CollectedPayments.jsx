import React, { useState } from 'react';
import { Modal } from './Extra.jsx';

const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));

export default function CollectedPayments({ payments = [], user, submit, onChanged }) {
  const [payment, setPayment] = useState(null);
  const [reason, setReason] = useState('');
  const member = user.role === 'member';
  const reverse = async event => {
    event.preventDefault();
    if (!payment || !reason.trim()) return;
    const ok = await submit(`/payments/${payment.id}/reverse`, { reason: reason.trim() }, 'POST', 'Payment reversed');
    if (ok) { setPayment(null); setReason(''); await onChanged?.(); }
  };

  return <>
    <div className="table-wrap"><table>
      <thead><tr><th>Family</th><th>Received</th><th>Date</th><th>Method</th>{!member && <th>Collector</th>}{member && <th>Status</th>}{user.role === 'admin' && <th>Correction</th>}</tr></thead>
      <tbody>{payments.map(row => <tr key={row.id}>
        <td>{row.family_name}</td><td>{money(row.amount)}</td><td>{new Date(row.paid_at).toLocaleDateString()}</td><td>{row.method}</td>
        {!member && <td>{row.collected_by_name}</td>}{member && <td>{row.status}</td>}
        {user.role === 'admin' && <td><button className="text-btn" onClick={() => { setPayment(row); setReason(''); }}>Reverse</button></td>}
      </tr>)}{!payments.length && <tr><td colSpan={member || user.role === 'admin' ? 5 : 5} className="empty">{member ? 'No family payments recorded for this month.' : 'No payments are waiting for handover.'}</td></tr>}</tbody>
    </table></div>
    {payment && <Modal title="Reverse collected payment" onClose={() => setPayment(null)}>
      <p className="form-intro">Only collected payments that have not been handed over can be reversed. The original record stays in the audit history.</p>
      <div className="hint-box">{payment.family_name} · {money(payment.amount)} · {new Date(payment.paid_at).toLocaleDateString()}</div>
      <form onSubmit={reverse}>
        <label className="block-label">Reason for reversal<textarea required rows="3" value={reason} onChange={event => setReason(event.target.value)} placeholder="Explain why this payment is being reversed" /></label>
        <div className="form-actions"><button type="button" className="secondary" onClick={() => setPayment(null)}>Cancel</button><button className="danger-button">Reverse payment</button></div>
      </form>
    </Modal>}
  </>;
}
