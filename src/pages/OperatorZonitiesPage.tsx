import { ProviderPaymentsPage } from "../workspaces/payments/Payments";
import { useState } from "react";
import { ActionFeedback, ResourceState } from "../platform/components/AsyncFeedback";
import { WorkspacePageHeading } from "../platform/components/WorkspacePageHeading";
import { WorkspaceNavigation } from "../platform/components/WorkspaceNavigation";
import { MoreZonities } from "../platform/components/ZonityPicker";
import { useAction, useResource } from "../platform/useResource";
import { operatorClient } from "../workspaces/operator/api";
import { OperatorZonityAdministrators } from "../workspaces/operator/ZonityAdministrators";
import { UnitDirectoryEditor } from "../workspaces/units/UnitDirectoryEditor";

const sections = [
  { path: "/operator/zonities", label: "Units" },
  { path: "/operator/zonities/administrators", label: "Administrators" },
  { path: "/operator/zonities/requests", label: "Creation requests" }
];

export function OperatorZonitiesPage({ pathname }: { pathname: string }) {
  const query = new URLSearchParams(window.location.search);
  if (pathname === "/operator/zonities/collections" && query.get("zonity_id")) return <ProviderPaymentsPage operator zonity={query.get("zonity_id")!} contextID={query.get("context_id") ?? undefined} canManage />;
  return <section className="workspace-page">
    <WorkspacePageHeading title="Zonities" />
    <WorkspaceNavigation label="Zonity settings" placement="inline" pathname={pathname} destinations={sections} />
    {pathname === "/operator/zonities/administrators" ? <OperatorZonityAdministrators /> : pathname === "/operator/zonities/requests" ? <OperatorZonityCreationRequests /> : <OperatorUnits />}
  </section>;
}

function OperatorUnits() {
  const [selected, setSelected] = useState(() => new URLSearchParams(window.location.search).get("zonity_id") ?? "");
  const zonities = useResource(signal => operatorClient.listZonityAdministrators("", 0, signal), { key: ["operator", "unit-zonities"] });
  const pageAction = useAction();
  const next = zonities.data?.next_offset;
  return <div className="workspace-section">
    <ResourceState {...zonities} label="Zonities" empty={zonities.data && !zonities.data.zonities.length ? "No Zonities available." : undefined} />
    {!!zonities.data?.zonities.length && <label className="workspace-field">Zonity
      <select className="workspace-input" value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">Choose a Zonity</option>
        {zonities.data.zonities.map(zone => <option key={zone.id} value={zone.id}>{zone.name}</option>)}
      </select>
    </label>}
    {next !== undefined && <MoreZonities disabled={pageAction.working} onClick={() => void pageAction.run(
      () => operatorClient.listZonityAdministrators("", next),
      page => zonities.update(current => ({ ...page, zonities: [...current.zonities, ...page.zonities] })), ""
    )} />}
    <ActionFeedback {...pageAction} workingLabel="Loading more Zonities…" />
    {selected && <UnitDirectoryEditor key={selected} zonity={selected} audience="operator" />}
  </div>;
}

function OperatorZonityCreationRequests() {
  const requests = useResource(signal => operatorClient.listZonityCreationRequests(signal), { key: ["operator", "zonity-creation-requests"] });
  const action = useAction();
  return <section className="workspace-section">
    <h2>Creation requests</h2>
    <ResourceState {...requests} label="Zonity creation requests" empty={requests.data && !requests.data.requests.length ? "No creation requests." : undefined} />
    <ul className="workspace-list">{(requests.data?.requests ?? []).map(item => <li key={item.id} className="workspace-section">
      <strong>{item.name}</strong><span>{item.status === "approved" ? "Accepted for Geo creation" : item.status === "pending" ? "Awaiting operator review" : "Rejected"}</span>
      {item.status === "pending" && <div className="workspace-actions">{(["approved", "rejected"] as const).map(status => <button key={status} className={`button ${status === "approved" ? "button--primary" : "button--secondary"}`} disabled={action.working} onClick={() => void action.run(() => operatorClient.decideZonityCreationRequest({request_id:item.id,decision:{status,version:item.version}}), requests.reconcile, status === "approved" ? "Proposal accepted for Geo creation." : "Proposal rejected.", requests.retry, item.id)}>{status === "approved" ? "Accept proposal" : "Reject proposal"}</button>)}</div>}
    </li>)}</ul>
    <ActionFeedback {...action} />
  </section>;
}
