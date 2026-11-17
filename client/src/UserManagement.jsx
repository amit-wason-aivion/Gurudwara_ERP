import React, { useState } from 'react';
import { Modal } from './Extra.jsx';

const roles = { admin: 'Administrator', pradhan: 'Pradhan', treasurer: 'Treasurer', granthi: 'Granthi', member: 'Member' };
const emptyForm = { name: '', email: '', password: '', role: 'member', family_id: '' };

export default function UserManagement({ rows = [], submit, families = [] }) {
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [open, setOpen] = useState(false);

  const close = () => { setOpen(false); setEditing(null); setForm(emptyForm); };
  const create = () => { setEditing(null); setForm(emptyForm); setOpen(true); };
  const edit = user => {
    setEditing(user);
    setForm({ name: user.name, email: user.email, password: '', role: user.role, family_id: user.family_id || '' });
    setOpen(true);
  };
  const toggle = user => submit(`/admin/users/${user.id}`, { active: !user.active }, 'PATCH', user.active ? 'Account disabled' : 'Account enabled');
  const save = async event => {
    event.preventDefault();
    const payload = { ...form };
    if (!payload.password) delete payload.password;
    const ok = await submit(editing ? `/admin/users/${editing.id}` : '/admin/users', payload, editing ? 'PATCH' : 'POST', editing ? 'User updated' : 'User created');
    if (ok) close();
  };

  return <>
    <div className="toolbar">
      <div><span className="toolbar-title">User accounts</span><span className="toolbar-hint">Create and update committee and member access</span></div>
      <button className="primary" onClick={create}>＋ Add user</button>
    </div>
    <section className="panel"><div className="table-wrap"><table>
      <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Family</th><th>Status</th><th></th></tr></thead>
      <tbody>{rows.map(user => <tr key={user.id}>
        <td><b>{user.name}</b></td><td>{user.email}</td><td>{roles[user.role] || user.role}</td>
        <td>{families.find(family => family.id === user.family_id)?.name || '—'}</td>
        <td><span className={`status ${user.active ? 'paid' : 'pending'}`}>{user.active ? 'Active' : 'Disabled'}</span></td>
        <td><button className="text-btn" onClick={() => edit(user)}>Edit</button> <button className="text-btn" onClick={() => toggle(user)}>{user.active ? 'Disable' : 'Enable'}</button></td>
      </tr>)}{!rows.length && <tr><td colSpan="6" className="empty">No user accounts yet.</td></tr>}</tbody>
    </table></div></section>
    {open && <Modal title={editing ? `Edit ${editing.name}` : 'Create user account'} onClose={close}>
      <form className="form-grid modal-form" onSubmit={save}>
        <label>Full name<input required value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></label>
        <label>Email<input required type="email" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} /></label>
        <label>Role<select value={form.role} onChange={event => setForm({ ...form, role: event.target.value })}>{Object.entries(roles).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
        <label>Family<select value={form.family_id} onChange={event => setForm({ ...form, family_id: event.target.value })}><option value="">Not linked</option>{families.map(family => <option value={family.id} key={family.id}>{family.name}</option>)}</select></label>
        <label className="span-two">{editing ? 'Reset password (optional)' : 'Temporary password'} <small className="optional">{editing ? 'Leave blank to keep the current password' : 'At least 12 characters'}</small><input required={!editing} minLength="12" type="password" autoComplete="new-password" value={form.password} onChange={event => setForm({ ...form, password: event.target.value })} /></label>
        <div className="form-actions span-two"><button type="button" className="secondary" onClick={close}>Cancel</button><button className="primary">{editing ? 'Save changes' : 'Create account'}</button></div>
      </form>
    </Modal>}
  </>;
}
