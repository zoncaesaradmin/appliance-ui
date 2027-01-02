import { useState } from "react";
import type { components } from "../../openapi-types";
import { requestJSON } from "../../platform/api/transport";
import { ActionFeedback, ResourceState } from "../../platform/components/AsyncFeedback";
import { useAction, useResource } from "../../platform/useResource";

export type ApprovalWorkflow = components["schemas"]["ZonityApprovalWorkflow"];
type WorkflowList = components["schemas"]["ZonityApprovalWorkflowList"];

const titles: Record<string, string> = {
  "zone-membership": "Zonity membership",
  "zone-membership-withdrawal": "Leave Zonity",
  "zone-admin-appointment": "Zonity Admin access",
  "unit-membership": "Unit association",
  "unit-membership-withdrawal": "Remove unit association",
  "unit-ownership-claim": "Unit ownership",
  "unit-ownership-withdrawal": "Withdraw ownership",
  "unit-admin-appointment": "Unit Admin access",
  "unit-admin-resignation": "Resign Unit Admin access",
};

export function workflowTitle(workflow: ApprovalWorkflow): string {
  return titles[workflow.kind] ?? workflow.kind;
}

export function workflowStatus(workflow: ApprovalWorkflow): string {
  if (workflow.activation === "effective") return "Approved";
  if (workflow.status === "approved") return workflow.activation === "closed" ? "Activation closed" : "Approved, awaiting prerequisites";
  if (workflow.status === "pending") return workflow.review_required ? "Awaiting review" : "Pending";
  return workflow.status[0].toUpperCase() + workflow.status.slice(1);
}

type Props = { zonity: string; parent?: boolean; resident?: boolean; onChanged?: () => unknown };

export function ApprovalWorkflowPanel({ zonity, parent = false, resident = false, onChanged }: Props) {
  const path = `${parent ? "/api/provider/v1/office" : "/api/app/v1/onboarding"}/workflows?${new URLSearchParams({ zonity_id: zonity })}`;
  const requests = useResource(signal => requestJSON<WorkflowList>("", path, { credentials: "same-origin", signal }),
    { key: [parent ? "provider" : "customer", "approval-workflows", zonity] });
  const action = useAction();
  const [confirm, setConfirm] = useState<{ kind: string; unit_id?: string }>();
  const workflows = requests.data?.workflows ?? [];
  // The customer queue contains their own Zonity admission and requests they
  // may review at a unit scope. The API independently checks every decision.
  const ownID = parent ? undefined : workflows.find(w => w.scope === "zonity" && w.kind === "zone-membership")?.target_id;
  function refresh() {
    void onChanged?.();
    return requests.reconcile();
  }
  function decide(w: ApprovalWorkflow, status: "approved" | "rejected") {
    void action.run(() => requestJSON<ApprovalWorkflow>("", path, {
      method: "PATCH", credentials: "same-origin", body: { request_id: w.id, scope: w.scope, decision: { status, version: w.version } }
    }), refresh, status === "approved" ? "Request approved." : "Request rejected.", requests.retry, w.id);
  }
  function submit(kind: string, unitID?: string) {
    void action.run(() => requestJSON<WorkflowList>("", path, {
      method: "POST", credentials: "same-origin", body: { kind, request_id: crypto.randomUUID(), ...(unitID ? { unit_id: unitID } : {}) }
    }), () => { setConfirm(undefined); return refresh(); }, result => result.workflows.every(w => w.activation === "effective") ? "Change completed." : "Request submitted.", requests.retry);
  }

  const active = new Map<string, ApprovalWorkflow>();
  const fact = (kind: string) => kind.startsWith("unit-membership") ? "occupancy" : kind.startsWith("unit-ownership") ? "ownership" : kind.startsWith("unit-admin") ? "admin" : kind;
  if (ownID) for (const w of workflows) {
    if (w.target_id !== ownID || w.activation !== "effective" || w.scope !== "unit") continue;
    const key = `${w.unit_id}:${fact(w.kind)}`;
    if (!active.has(key)) active.set(key, w);
  }
  const removal: Record<string, string> = {
    "unit-membership": "unit-membership-withdrawal",
    "unit-ownership-claim": "unit-ownership-withdrawal",
    "unit-admin-appointment": "unit-admin-resignation",
  };

  return <section className="workspace-resource">
    <h2>{parent ? "Zonity approval requests" : "Your associations and requests"}</h2>
    <ResourceState {...requests} label="approval requests" empty={requests.data && !workflows.length ? "No requests yet." : undefined} />
    {!!active.size && <div className="workspace-section">
      {Array.from(active.values()).filter(w => removal[w.kind]).map(w =>
        <div key={w.id} className="workspace-row">
          <span>{w.unit_name ?? "Zonity Unit"} · {workflowTitle(w)}</span>
          <button type="button" className="button button--secondary" disabled={action.working}
            onClick={() => setConfirm({ kind: removal[w.kind], unit_id: w.unit_id })}>{titles[removal[w.kind]]}</button>
          {w.kind === "unit-membership" && active.get(`${w.unit_id}:admin`)?.kind !== "unit-admin-appointment" && <button type="button" className="button button--secondary" disabled={action.working}
            onClick={() => submit("unit-admin-appointment", w.unit_id)}>Request Unit Admin access</button>}
        </div>)}
    </div>}
    {!parent && <div className="workspace-actions">
      {resident && !workflows.some(w => w.target_id === ownID && w.kind === "zone-admin-appointment" && w.activation === "effective") && <button className="button button--secondary" type="button" disabled={action.working} onClick={() => submit("zone-admin-appointment")}>Request Zonity Admin access</button>}
      <button className="button button--secondary" type="button" disabled={action.working} onClick={() => setConfirm({ kind: "zone-membership-withdrawal" })}>Leave Zonity</button>
    </div>}
    {confirm && <div className="workspace-section">
      <p>{confirm.kind === "zone-membership-withdrawal" ? "Leaving the Zonity closes your active unit associations and Admin access." : "Confirm the requested change to your association."}</p>
      <div className="workspace-actions">
        <button className="button button--primary" type="button" disabled={action.working} onClick={() => submit(confirm.kind, confirm.unit_id)}>Confirm {titles[confirm.kind].toLowerCase()}</button>
        <button className="button button--secondary" type="button" disabled={action.working} onClick={() => setConfirm(undefined)}>Cancel</button>
      </div>
    </div>}
    {!!workflows.length && <ul className="workspace-list">{workflows.map(w => {
      const canReview = w.status === "pending" && (parent || (!!ownID && w.target_id !== ownID && w.scope === "unit" && !w.kind.startsWith("unit-ownership")));
      return <li key={w.id} className="workspace-section">
        <strong>{workflowTitle(w)}{w.unit_name ? ` · ${w.unit_name}` : ""}</strong>
        <span>{workflowStatus(w)}{parent || (ownID && w.target_id !== ownID) ? ` · User ${w.target_id.slice(-8)}` : ""}</span>
        {canReview && <div className="workspace-actions">
          <button type="button" className="button button--primary" disabled={action.working} onClick={() => decide(w, "approved")}>Approve</button>
          <button type="button" className="button button--secondary" disabled={action.working} onClick={() => decide(w, "rejected")}>Reject</button>
        </div>}
      </li>;
    })}</ul>}
    <ActionFeedback {...action} />
  </section>;
}
