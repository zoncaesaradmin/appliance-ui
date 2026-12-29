import { useState } from "react";
import type { components } from "../../openapi-types";
import { ActionFeedback, ResourceState } from "../../platform/components/AsyncFeedback";
import { useAction, useResource } from "../../platform/useResource";
import { workspaceApps } from "../../offerings/MiniAppLinks";
import { operatorClient } from "./api";
import { operatorResources } from "./resources";

export function OperatorZonityAdministrators() {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [offset, setOffset] = useState(0);
  const [selected, select] = useState(() => new URLSearchParams(window.location.search).get("zonity_id") ?? "");
  const resource = useResource(signal => operatorClient.listZonityAdministrators(term, offset, signal),
    { key: operatorResources.zonityAdministratorPage(term, offset) });
  const { zonities = [], previous_offset: previous, next_offset: next } = resource.data ?? {};
  return <section className="workspace-section" aria-labelledby="operator-assignments-heading">
    <h2 id="operator-assignments-heading">Zonity administrators</h2>
    <form className="workspace-form" onSubmit={event => {
      event.preventDefault();
      setOffset(0);
      setTerm(search.trim());
      if (term === search.trim() && offset === 0) void resource.retry();
    }}>
      <label className="workspace-field">Find a Zonity
        <input className="workspace-input" type="search" value={search} onChange={event => setSearch(event.target.value)} />
      </label>
      <button className="button button--secondary">Search</button>
    </form>
    <ResourceState {...resource} label="Zonities" empty={resource.data && !zonities.length ? "No matching Zonities." : undefined} />
    {!!zonities.length && <label className="workspace-field">Zonity
      <select className="workspace-input" value={selected} onChange={event => select(event.target.value)}>
        <option value="">Choose a Zonity</option>
        {zonities.map(zone => <option key={zone.id} value={zone.id}>{zone.name}</option>)}
      </select>
    </label>}
    {(previous !== undefined || next !== undefined) && <nav className="workspace-actions" aria-label="Zonity result pages">
      {previous !== undefined && <button className="button button--secondary" onClick={() => setOffset(previous)}>Previous Zonities</button>}
      {next !== undefined && <button className="button button--secondary" onClick={() => setOffset(next)}>More Zonities</button>}
    </nav>}
    {selected && <OfficeTeam key={selected} zonity={selected} />}
  </section>;
}

function OfficeTeam({ zonity }: { zonity: string }) {
  const team = useResource(signal => operatorClient.getOfficeTeam(zonity, signal),
    { key: ["operator", "office-team", zonity] });
  const action = useAction();
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<"admin" | "staff">("admin");
  const data = team.data;
  const working = action.working || team.refreshing;
  function manage(body: components["schemas"]["OperatorOfficeAction"], message: string) {
    void action.run(() => operatorClient.manageOfficeTeam(zonity, body), result => {
      team.setData(result);
      if (body.action === "appoint") setPhone("");
      return team.reconcile();
    }, message, team.retry);
  }
  return <>
    <ResourceState {...team} label="Admin Team" />
    {data && <section className="workspace-resource">
      <h2>{data.zonity.name}</h2>
      <div className="workspace-actions">
        <a className="button button--secondary" href={`/operator/zonities?${new URLSearchParams({ zonity_id: zonity })}`}>Units</a>
        {workspaceApps("provider").filter(app => data.apps.includes(app.id)).map(app =>
          <a key={app.id} className="button button--secondary" href={`/operator/mini-apps/${app.id}/?${new URLSearchParams({ zonity_id: zonity })}`}>{app.title}</a>)}
        {data.apps.includes("bills") && <a className="button button--secondary" href={`/operator/zonities/collections?${new URLSearchParams({ zonity_id: zonity })}`}>Collections</a>}
      </div>
      <h3>Appointment requests</h3>
      {!data.requests.length && <p>No pending requests.</p>}
      {data.requests.map(request => <article key={request.id} className="workspace-resource">
        <p>{request.phone} · {request.requester_audience === "member" ? "Resident request" : "Admin nomination"}</p>
        <div className="workspace-actions">
          <button className="button button--primary" disabled={working} onClick={() => manage({ action: "approve", request_id: request.id }, "Appointment approved.")}>Approve</button>
          <button className="button button--secondary" disabled={working} onClick={() => manage({ action: "reject", request_id: request.id }, "Appointment rejected.")}>Reject</button>
        </div>
      </article>)}
      <h3>Admin Team</h3>
      {!data.members.some(member => member.role === "admin" && member.eligible) && <p>No active Admin. Operator controls remain available.</p>}
      {data.members.map(member => <article key={member.user_id} className="workspace-resource">
        <p>{member.phone} · {member.role === "admin" ? "Admin" : "Staff"}{!member.eligible && " · Ineligible"}</p>
        <button className="button button--secondary" disabled={working} onClick={() => {
          if (window.confirm(`Remove team access for ${member.phone}?`)) manage({ action: "revoke", user_id: member.user_id }, "Team access removed.");
        }}>Remove access</button>
      </article>)}
      <form className="workspace-form" onSubmit={event => {
        event.preventDefault();
        manage({ action: "appoint", phone: phone.trim(), role }, "Team member appointed.");
      }}>
        <h3>Appoint team member</h3>
        <label className="workspace-field">Verified mobile number with country code
          <input className="workspace-input" type="tel" required pattern="\+[1-9][0-9]{7,14}" value={phone} onChange={event => setPhone(event.target.value)} />
        </label>
        <label className="workspace-field">Role
          <select className="workspace-input" value={role} onChange={event => setRole(event.target.value === "staff" ? "staff" : "admin")}>
            <option value="admin">Admin</option><option value="staff">Staff</option>
          </select>
        </label>
        <button className="button button--primary" disabled={working}>Appoint</button>
      </form>
      <ActionFeedback {...action} resourceReportsRefresh />
    </section>}
  </>;
}
