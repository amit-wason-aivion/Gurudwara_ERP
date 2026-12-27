import React, { useEffect, useId, useMemo, useState } from 'react';

export default function SearchableFamilySelect({ families = [], value = '', onChange, emptyLabel = 'Select a family', searchPlaceholder = 'Type a family name', disabled = false }) {
  const listId = useId();
  const selected = families.find(family => String(family.id) === String(value));
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  useEffect(() => { if (!open) setSearch(''); }, [open]);
  const matches = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return term ? families.filter(family => String(family.name || '').toLocaleLowerCase().includes(term)) : families;
  }, [families, search]);
  const choose = id => { onChange(id); setOpen(false); };
  const valueLabel = open && search ? search : selected?.name || '';

  return <div className="family-picker searchable-family-picker">
    <input type="search" role="combobox" aria-label="Search family name" aria-autocomplete="list" aria-expanded={open} aria-controls={listId} autoComplete="off" disabled={disabled} value={valueLabel} placeholder={open ? searchPlaceholder : emptyLabel} onFocus={event => { setOpen(true); event.currentTarget.select(); }} onBlur={() => setTimeout(() => setOpen(false), 120)} onChange={event => { setSearch(event.target.value); setOpen(true); }} onKeyDown={event => {
      if (event.key === 'Escape') { event.currentTarget.blur(); setOpen(false); }
      if (event.key === 'Enter' && open) { event.preventDefault(); if (matches[0]) choose(matches[0].id); else if (!search.trim()) choose(''); }
    }} />
    {open && <div className="family-options" id={listId} role="listbox">
      <button type="button" role="option" aria-selected={!value} onMouseDown={event => event.preventDefault()} onClick={() => choose('')}>{emptyLabel}</button>
      {matches.map(family => <button type="button" role="option" aria-selected={String(value) === String(family.id)} key={family.id} onMouseDown={event => event.preventDefault()} onClick={() => choose(family.id)}>{family.name}</button>)}
      {!matches.length && <div className="family-no-results">No matching families</div>}
    </div>}
  </div>;
}
