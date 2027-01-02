import { randomUUID } from "../../lib/randomUUID";
import { useEffect, useState } from "react";
import { applicationAuth, type UnitAssociationSelection } from "../../lib/applicationAuth";
import type { components } from "../../openapi-types";
import { ResourceState } from "../../platform/components/AsyncFeedback";
import { useResource } from "../../platform/useResource";

type Unit = components["schemas"]["MemberUnitChoice"];
type Props = {
  zoneID: string;
  latitude: number;
  longitude: number;
  selection?: UnitAssociationSelection;
  ready: boolean;
  onChange: (selection: UnitAssociationSelection | undefined, ready: boolean) => void;
  disabled: boolean;
};

export function NearbyUnitFields({ zoneID, latitude, longitude, selection, ready, onChange, disabled }: Props) {
  const [q, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState<Unit>();
  const directory = useResource(signal => applicationAuth.units(zoneID, latitude, longitude, q, offset, signal),
    { key: ["customer", "onboarding-units", zoneID, latitude, longitude, q, offset] });
  const units = directory.data?.units ?? [];
  const total = directory.data?.total ?? units.length;
  const hasUnits = total > 0 || q !== "" || offset > 0 || !!picked;
  const canRequestZonityAdmin = directory.data?.can_request_zonity_admin === true;

  useEffect(() => {
    if (!directory.data || q || offset !== 0 || ready || selection) return;
    if (!directory.data.units.length) {
      onChange(undefined, true);
    }
  }, [directory.data, q, offset, ready, selection, onChange]);

  function choose(unit: Unit) {
    setPicked(unit);
    onChange({ request_id: randomUUID(), unit_id: unit.id, relationship: "occupant" }, true);
  }

  useEffect(() => {
    if (!ready && !selection && !q && offset === 0 && directory.data?.units.length === 1 && (directory.data.total ?? 1) === 1) {
      const unit = directory.data.units[0];
      setPicked(unit);
      onChange({ request_id: randomUUID(), unit_id: unit.id, relationship: "occupant" }, true);
    }
  }, [ready, selection, q, offset, directory.data, onChange]);

  useEffect(() => {
    if (directory.data && !canRequestZonityAdmin && selection?.request_zone_admin) {
      onChange({ ...selection, request_zone_admin: false, request_id: randomUUID() }, true);
    }
  }, [directory.data, canRequestZonityAdmin, selection, onChange]);

  function update(next: Partial<UnitAssociationSelection>) {
    if (!selection) return;
    onChange({ ...selection, ...next, request_id: randomUUID() }, true);
  }

  return <div className="workspace-section">
    <ResourceState {...directory} label="Zonity Units" />
    {directory.error && <button className="button button--secondary" type="button" disabled={disabled} onClick={() => onChange(undefined, true)}>Associate a unit later</button>}
    {directory.data && hasUnits && <>
      <label className="workspace-field">Search Zonity Units
        <input className="workspace-input" value={q} disabled={disabled} onChange={event => { setSearch(event.target.value); setOffset(0); }} />
      </label>
      <label className="workspace-field">Zonity Unit
        <select className="workspace-input" disabled={disabled} value={selection?.unit_id ?? (ready ? "__later__" : "")}
          onChange={event => {
            const id = event.target.value;
            if (id === "__later__") { setPicked(undefined); onChange(undefined, true); return; }
            const unit = units.find(item => item.id === id);
            if (unit) choose(unit);
          }}>
          <option value="" disabled>Choose a published unit</option>
          {picked && !units.some(item => item.id === picked.id) && <option value={picked.id}>{picked.name}</option>}
          {units.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          <option value="__later__">Associate a unit later</option>
        </select>
      </label>
      {(offset > 0 || directory.data.next_offset !== undefined) && <div className="workspace-actions">
        <button className="button button--secondary" type="button" disabled={disabled || offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Previous units</button>
        <button className="button button--secondary" type="button" disabled={disabled || directory.data.next_offset === undefined} onClick={() => setOffset(directory.data!.next_offset!)}>Next units</button>
      </div>}
    </>}
    {selection && <fieldset className="workspace-section">
      <legend className="sr-only">Relationship to this Zonity Unit</legend>
      <label className="workspace-field">Relationship
        <select className="workspace-input" disabled={disabled} value={selection.relationship}
          onChange={event => {
            const relationship = event.target.value as UnitAssociationSelection["relationship"];
            update({ relationship, ...(relationship === "non_occupying_owner" ? { request_zone_admin: false, request_unit_admin: false } : {}) });
          }}>
          <option value="occupant">I occupy this unit</option>
          <option value="occupying_owner">I own and occupy this unit</option>
          <option value="non_occupying_owner">I own this unit and do not occupy it</option>
        </select>
      </label>
      {selection.relationship !== "non_occupying_owner" && <>
        {canRequestZonityAdmin && <>
          <label className="workspace-choice"><input className="workspace-choice__input" type="checkbox" disabled={disabled} checked={!!selection.request_zone_admin} onChange={event => update({ request_zone_admin: event.target.checked })} /> Request Zonity Admin access</label>
          <p className="workspace-muted">{directory.data?.has_zonity_admin ? "The existing Zonity Admin Team reviews requests." : "The first eligible Zonity Admin can be approved automatically."}</p>
        </>}
        <label className="workspace-choice"><input className="workspace-choice__input" type="checkbox" disabled={disabled} checked={!!selection.request_unit_admin} onChange={event => update({ request_unit_admin: event.target.checked })} /> Request Unit Admin access</label>
        <p className="workspace-muted">{picked?.has_admin ? "The existing Unit Admin Team reviews requests." : picked?.has_owner || selection.relationship === "occupying_owner" ? "The first eligible Unit Admin can be approved automatically." : "Unit Admin access awaits an approved owner."}</p>
      </>}
      {selection.relationship !== "occupant" && picked?.has_owner && <p className="workspace-muted">An ownership claim already exists. The Zonity Admin Team reviews additional claims.</p>}
    </fieldset>}
  </div>;
}
