import { useEffect, useRef, useState } from 'react';
import { ChevronDown, MapPin, Search } from 'lucide-react';
import { PLACES, Place } from '../../shared/domain';

type Props = { label: string; value: Place | null; placeholder: string; onChange: (place: Place) => void; kind?: 'pickup' | 'destination' };

export default function PlaceField({ label, value, placeholder, onChange, kind = 'pickup' }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { const close = (event: MouseEvent) => { if (root.current && !root.current.contains(event.target as Node)) setOpen(false); }; document.addEventListener('mousedown', close); return () => document.removeEventListener('mousedown', close); }, []);
  const filtered = PLACES.filter((place) => `${place.name} ${place.address}`.toLowerCase().includes(query.toLowerCase()));
  return <div className={`place-field ${kind}`} ref={root}>
    <span className="place-dot" aria-hidden="true" />
    <div className="place-field-body"><span className="field-label">{label}</span><button className="place-value" onClick={() => { setOpen(!open); setQuery(''); }} aria-expanded={open}>{value?.name ?? placeholder}<ChevronDown size={15} /></button></div>
    {open && <div className="place-popover"><div className="place-search"><Search size={16} /><input autoFocus aria-label={`Search ${label.toLowerCase()}`} placeholder="Search demo places" value={query} onChange={(event) => setQuery(event.target.value)} /></div><div className="place-options">{filtered.length ? filtered.map((place) => <button key={place.id} onClick={() => { onChange(place); setOpen(false); }}><MapPin size={16} /><span><strong>{place.name}</strong><small>{place.address}</small></span></button>) : <p>No demo places found.</p>}</div></div>}
  </div>;
}
