import { useEffect, useRef } from "react";
import { ArrowRight, Bell, Plane, Target, Trash2, X } from "lucide-react";
import { groupAlerts } from "./workspace.js";

export type ZoneAlert = {
  id: string;
  itemId: string;
  kind: string;
  title: string;
  lat: number;
  lon: number;
  fenceName: string;
  fenceId: string;
  time?: string | number | null;
  receivedAt?: number;
  read?: boolean;
};

type Props = {
  alerts: ZoneAlert[];
  onClose: () => void;
  onSelect: (item: ZoneAlert) => void;
  onManage: () => void;
  onChange: (alerts: ZoneAlert[]) => void;
};
export default function AlertPanel({alerts, onClose, onSelect, onManage, onChange}:Props) {
  const panel = useRef<HTMLElement>(null);
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.querySelector("button")?.focus();
    function outside(event: PointerEvent) {
      if (event.target instanceof Element && !panel.current?.contains(event.target) && !event.target.closest(".alerts-button")) ref.current();
    }
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      if (before?.isConnected) before.focus({preventScroll:true});
    };
  }, []);
  function row(item: ZoneAlert) {
    const time = item.receivedAt ?? item.time;
    return <div className="zone-alert-row" key={item.id}>
      <button onClick={() => onSelect(item)}>
        <Target size={16}/>
        <span><b>{item.title}</b><small>{item.fenceName}{time ? " · " + new Date(time).toLocaleString() : ""}</small></span>
      </button>
      <button aria-label={`Delete alert for ${item.title}`} onClick={() => onChange(alerts.filter(a => a.id !== item.id))}><Trash2 size={16}/></button>
    </div>;
  }
  return <section className="alerts-popover" aria-label="Area observations" ref={panel}>
    <header><h3>Area observations · {alerts.length}</h3>
      <button className="icon-button" aria-label="Close alerts" onClick={onClose}><X size={18}/></button>
    </header>
    {alerts.length ? <div className="zone-alert-list">
      {groupAlerts(alerts).map((group: ZoneAlert[]) => group.length === 1 ? row(group[0]) :
        <details key={`flights-${group[0].fenceId}`}>
          <summary><Plane size={16}/> {group.length} aircraft · {group[0].fenceName}</summary>
          {group.map(row)}
        </details>)}
    </div> : <div className="empty-state"><Bell size={24}/><p>No matches yet. Zones use reports received while TurboWorld is open.</p></div>}
    <footer>
      <button onClick={onManage}>Manage geofences <ArrowRight size={14}/></button>
      {!!alerts.length && <button onClick={() => onChange([])}>Clear history</button>}
    </footer>
  </section>;
}
