import type { components } from "../openapi-types";
import { ProviderPaymentsPage } from "../workspaces/payments/Payments";
import { compareZonityNames } from "../platform/components/ZonityPicker";
import { useState, type ReactNode } from "react";
import { WorkspaceHeader } from "../platform/components/WorkspaceHeader";
import { WorkspaceMain, WorkspaceSkipLink } from "../platform/components/WorkspaceContent";
import { WorkspacePageHeading } from "../platform/components/WorkspacePageHeading";
import { ResourceBoundary } from "../platform/ResourceBoundary";
import { useAction, useResource } from "../platform/useResource";
import { requestJSON } from "../platform/api/transport";
import { customerWorkspaceHref } from "../lib/workspace";
import { workspaceApps } from "../offerings/MiniAppLinks";
import { ActionFeedback, ResourceState } from "../platform/components/AsyncFeedback";
import { ApprovalWorkflowPanel } from "../workspaces/customer/ApprovalWorkflowPanel";
import { UnitDirectoryEditor } from "../workspaces/units/UnitDirectoryEditor";
import "../platform/components/workspace.css";
import "../workspaces/provider/shell.css";

const endpoint = "/api/provider/v1/office";
type Zonity = { id: string; name: string };
type Assignment = Zonity & { role: "admin" | "staff" };
type Office = {
  work_type: "" | "office";
  zonities: Assignment[];
  eligible_zonities: Zonity[];
  apps: string[];
  requests?: components["schemas"]["OfficeAppointmentRequest"][];
  has_active_membership: boolean;
};

function WorkShell({ path, title, onLogout, children }: {
  path: string; title: string; onLogout: () => Promise<void>; children: ReactNode;
}) {
  return <ResourceBoundary audience="provider">
    <div className="provider-shell mobile-workspace">
      <WorkspaceSkipLink />
      <WorkspaceHeader pathname={path}
        home={{ path, logo: "/provider-logo-square.png", label: title }}
        accountLinks={[]} onLogout={onLogout} />
      <WorkspaceMain pathname={path}>{children}</WorkspaceMain>
    </div>
  </ResourceBoundary>;
}

export function OfficeShell({ onLogout }: { onLogout: () => Promise<void> }) {
  return <WorkShell path="/provider/office" title="Zonity Admin Team home" onLogout={onLogout}><OfficePage /></WorkShell>;
}

function OfficePage() {
  const office = useResource(signal => requestJSON<Office>("", endpoint, { signal, credentials: "same-origin" }), { key: ["provider", "zonity-office"] });
  const action = useAction();
  const [selection, choose] = useState(() => new URLSearchParams(window.location.search).get("zonity_id") ?? "");
  const [setupZone, setSetupZone] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<"staff" | "admin">("staff");
  const data = office.data;
  const assigned = data?.zonities ?? [];
  const eligible = data?.eligible_zonities ?? [];
  const selected = assigned.length === 1 ? assigned[0] : assigned.find(zone => zone.id === selection);
  const candidate = eligible.length === 1 ? eligible[0] : eligible.find(zone => zone.id === setupZone);
  const pending = (data?.requests ?? []).filter(request => request.status === "pending");
  const candidatePending = pending.some(request => request.zonity_id === candidate?.id);
  const submit = (path: string, body: object, done: () => void) => {
    void action.run(() => requestJSON<{ status: "pending" | "approved" }>("", endpoint + path, {
      method: "POST", credentials: "same-origin", body
    }), () => { done(); return office.reconcile(); }, result => result.status === "pending" ? "Appointment requested. Awaiting review." : "Admin Team access approved.", () => office.retry());
  };

  if (selected && new URLSearchParams(window.location.search).get("payments") === "1") return <ProviderPaymentsPage key={selected.id} zonity={selected.id} contextID={new URLSearchParams(window.location.search).get("context_id") || undefined} canManage={selected.role === "admin"} />;
  return <section className="workspace-page">
    <WorkspacePageHeading title="Zonity Admin Team" />
    <ResourceState {...office} label="Zonity Admin Team" />
    {data && <>
      {assigned.length > 1 && <label className="workspace-field">Zonity
        <select className="workspace-input" value={selection} onChange={event => choose(event.target.value)}>
          <option value="">Choose a Zonity</option>
          {[...assigned].sort(compareZonityNames).map(zone => <option key={zone.id} value={zone.id}>{zone.name}</option>)}
        </select>
      </label>}
      {selected && <section className="workspace-section workspace-resource">
        <h2>{selected.name}</h2>
        <p>{selected.role === "admin" ? "Admin" : "Staff"}</p>
        {data.apps.includes("bills") && <p><a className="workspace-inline-link" href={`/provider/office?${new URLSearchParams({zonity_id:selected.id,payments:"1"})}`}>Collections</a></p>}
        {workspaceApps("provider").filter(app => data.apps.includes(app.id)).map(app =>
          <p key={app.id}><a className="workspace-inline-link" href={`${app.path}?${new URLSearchParams({ zonity_id: selected.id })}`}>{app.title}</a></p>
        )}
        {selected.role === "admin" && <form className="workspace-form" onSubmit={event => {
          event.preventDefault();
          submit("/members", { zonity_id: selected.id, phone, role }, () => setPhone(""));
        }}>
          <label className="workspace-field">Mobile number with country code
            <input className="workspace-input" type="tel" autoComplete="tel" value={phone}
              required pattern="\+[1-9][0-9]{7,14}" onChange={event => setPhone(event.target.value)} />
          </label>
          <label className="workspace-field">Role
            <select className="workspace-input" value={role} onChange={event => setRole(event.target.value === "admin" ? "admin" : "staff")}>
              <option value="staff">Staff</option><option value="admin">Admin</option>
            </select>
          </label>
          <button className="button button--primary" disabled={action.working}>{role === "admin" ? "Request Admin appointment" : "Add to team"}</button>
        </form>}
      </section>}
      {selected?.role === "admin" && <><ApprovalWorkflowPanel key={`approvals-${selected.id}`} zonity={selected.id} parent onChanged={() => office.reconcile()} /><UnitDirectoryEditor key={selected.id} zonity={selected.id} audience="office" /></>}
      {!!data.requests?.length && <section className="workspace-resource">
        <h2>Admin appointment status</h2>
        {data.requests.map(request => <p key={request.id}>{request.zonity_name ?? [...assigned, ...eligible].find(zone => zone.id === request.zonity_id)?.name ?? "Zonity"} · {request.status === "pending" ? "Awaiting review" : request.status}</p>)}
        <button className="button button--secondary" onClick={() => void office.retry()} disabled={office.refreshing}>Refresh status</button>
      </section>}
      {eligible.length > 0 && <form className="workspace-form workspace-resource" onSubmit={event => {
        event.preventDefault();
        if (candidate) submit("/setup", { zonity_id: candidate.id }, () => choose(candidate.id));
      }}>
        <h2>Set up Zonity Admin Team</h2>
        {eligible.length === 1 ? <p>You are a resident of <strong>{eligible[0].name}</strong>.</p> : <label className="workspace-field">Zonity where you are a resident
          <select className="workspace-input" value={setupZone} required onChange={event => setSetupZone(event.target.value)}>
            <option value="">Choose a Zonity</option>
            {[...eligible].sort(compareZonityNames).map(zone => <option key={zone.id} value={zone.id}>{zone.name}</option>)}
          </select>
        </label>}
        <button className="button button--primary" disabled={action.working || !candidate || candidatePending}>{candidatePending ? "Request pending" : "Request Admin access"}</button>
      </form>}
      {!assigned.length && !eligible.length && <p>To set up an Admin Team, you need an active Resident membership in a Zonity without an active Admin. To join an existing team, ask an Admin to invite you.</p>}
      {!assigned.length && !data.has_active_membership && <p>
        <a className="workspace-inline-link" href={customerWorkspaceHref("/app/discover")} target="_blank" rel="noreferrer">Find and join a Zonity (new tab)</a>
      </p>}
      {!data.work_type && <a className="workspace-inline-link" href="/provider/profile">Continue as a Service Provider</a>}
      <ActionFeedback {...action} resourceReportsRefresh temporarySuccess />
    </>}
  </section>;
}
