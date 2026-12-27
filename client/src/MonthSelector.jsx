import React from 'react';

function shiftMonth(value, amount) {
  const [year, month] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + amount, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export default function MonthSelector({ value, onChange, className = '' }) {
  return <label className={`month-selector ${className}`.trim()}>
    <span>Collection month</span>
    <div className="month-selector-controls">
      <button type="button" aria-label="Previous month" title="Previous month" onClick={() => onChange(shiftMonth(value, -1))}>‹</button>
      <input type="month" value={value} onChange={event => event.target.value && onChange(event.target.value)} />
      <button type="button" aria-label="Next month" title="Next month" onClick={() => onChange(shiftMonth(value, 1))}>›</button>
    </div>
  </label>;
}
