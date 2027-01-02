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
  "unit-membership-amendment": "Move unit association",
  "unit-membership-correction": "Correct unit association",
  "unit-ownership-correction": "Correct ownership",
  "unit-admin-revocation": "Revoke Unit Admin access",
  "unit-admin-recovery": "Restore Unit Admin access",
  "zone-membership-amendment": "Change Zonity membership",
  "zone-membership-correction": "Correct Zonity membership",
  "zone-admin-resignation": "Resign Zonity Admin access",
  "zone-admin-revocation": "Revoke Zonity Admin access",
  "zone-admin-recovery": "Restore Zonity Admin access",
  "zone-staff-appointment": "Zonity Staff appointment",
  "zone-staff-removal": "Remove Zonity Staff access",
  "unit-directory-correction": "Missing unit report",
  "unit-association-concern": "Unit association concern",
  "zone-association-concern": "Zonity association concern",
  "withdraw-request": "Withdraw request",
  "supersede-request": "Replace request",
  "accept-invitation": "Accept invitation",
  "endorse-ownership": "Endorse ownership claim",
  "contest-ownership": "Contest ownership claim",
  "report-concern": "Report concern",
  "reevaluate-policy": "Reevaluate policy",
};

export function workflowTitle(workflow: ApprovalWorkflow): string {
  return titles[workflow.kind] ?? workflow.kind;
}

export function workflowStatus(workflow: ApprovalWorkflow): string {
  if (workflow.activation === "effective") return "Approved";
  if (workflow.status === "approved" && workflow.activation === "waiting" && workflow.acceptance_required && !workflow.accepted) return "Awaiting invitation acceptance";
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
  const [confirm, setConfirm] = useState<{ kind: string; unit_id?: string; target_id?: string; reference_id?: string; version?: number; membership_type?: string }>();
  const [reason, setReason] = useState("Requested correction");
  const workflows = requests.data?.workflows ?? [];
  // The customer queue contains their own Zonity admission and requests they
  // may review at a unit scope. The API independently checks every decision.
  const ownID = parent ? undefined : workflows.find(w => w.personal)?.target_id ?? workflows.find(w => w.scope === "zonity" && w.kind === "zone-membership")?.target_id;
  function refresh() {
    void onChanged?.();
    return requests.reconcile();
  }
  function decide(w: ApprovalWorkflow, status: "approved" | "rejected") {
    void action.run(() => requestJSON<ApprovalWorkflow>("", path, {
      method: "PATCH", credentials: "same-origin", body: { request_id: w.id, scope: w.scope, decision: { status, version: w.version } }
    }), refresh, status === "approved" ? "Request approved." : "Request rejected.", requests.retry, w.id);
  }
  function submit(kind: string, unitID?: string, fields: Record<string, unknown> = {}) {
    void action.run(() => requestJSON<WorkflowList>("", path, {
      method: "POST", credentials: "same-origin", body: { kind, request_id: crypto.randomUUID(), ...(unitID ? { unit_id: unitID } : {}), ...fields }
    }), () => { setConfirm(undefined); return refresh(); }, result => result.workflows.every(w => w.activation === "effective") ? "Change completed." : "Request submitted.", requests.retry);
  }
  function transition(w: ApprovalWorkflow, kind: string) {
    setConfirm({ kind, reference_id: w.id, version: w.version });
  }
  function correct(w: ApprovalWorkflow, kind: string) {
    setConfirm({ kind, unit_id: w.unit_id, target_id: w.target_id, ...(kind === "unit-admin-recovery" && w.activation === "closed" ? {} : { reference_id: w.id }) });
  }
  function confirmChange() {
    if (!confirm) return;
    const {kind, unit_id, ...fields} = confirm;
    submit(kind, unit_id, { ...fields, ...(confirm.reference_id || confirm.target_id ? { reason } : {}) });
  }


  const active = new Map<string, ApprovalWorkflow>();
  const fact = (kind: string) => kind.startsWith("unit-membership") ? "occupancy" : kind.startsWith("unit-ownership") ? "ownership" : kind.startsWith("unit-admin") ? "admin" : kind;
  if (ownID) for (const w of workflows) {
    if (w.target_id !== ownID || w.activation !== "effective" || w.scope !== "unit" || !["unit-membership", "unit-membership-amendment", "unit-ownership-claim", "unit-admin-appointment", "unit-admin-recovery"].includes(w.kind)) continue;
    const key = `${w.unit_id}:${fact(w.kind)}`;
    if (!active.has(key)) active.set(key, w);
  }
  const removal: Record<string, string> = {
    "unit-membership": "unit-membership-withdrawal",
    "unit-ownership-claim": "unit-ownership-withdrawal",
    "unit-admin-appointment": "unit-admin-resignation",
    "unit-admin-recovery": "unit-admin-resignation",
    "unit-membership-amendment": "unit-membership-withdrawal",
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
          {["unit-membership", "unit-membership-amendment"].includes(w.kind) && !active.has(`${w.unit_id}:admin`) && <button type="button" className="button button--secondary" disabled={action.working}
            onClick={() => submit("unit-admin-appointment", w.unit_id)}>Request Unit Admin access</button>}
        </div>)}
    </div>}
    {!parent && <div className="workspace-actions">
      {resident && !workflows.some(w => w.target_id === ownID && w.kind === "zone-admin-appointment" && w.activation === "effective") && <button className="button button--secondary" type="button" disabled={action.working} onClick={() => submit("zone-admin-appointment")}>Request Zonity Admin access</button>}
      {workflows.some(w => w.target_id === ownID && ["zone-admin-appointment", "zone-admin-recovery"].includes(w.kind) && w.activation === "effective") && <button className="button button--secondary" type="button" disabled={action.working} onClick={() => setConfirm({ kind: "zone-admin-resignation" })}>Resign Zonity Admin access</button>}
      <button className="button button--secondary" type="button" disabled={action.working} onClick={() => setConfirm({ kind: "zone-membership-amendment", membership_type: resident ? "non_resident" : "resident" })}>Change to {resident ? "non-resident" : "resident"} membership</button>
      <button className="button button--secondary" type="button" disabled={action.working} onClick={() => setConfirm({ kind: "zone-membership-withdrawal" })}>Leave Zonity</button>
    </div>}
    {confirm && <div className="workspace-section">
      <p>{confirm.kind === "zone-membership-withdrawal" ? "Leaving the Zonity closes your active unit associations and Admin access." : "Confirm the requested change to your association."}</p>
      {(confirm.reference_id || confirm.target_id) && <label className="workspace-field">Reason<select className="workspace-input" value={reason} onChange={event => setReason(event.target.value)}>
        {["Requested correction", "Association no longer applies", "Confirmed association", "Ownership is disputed", "Incorrect information", "Policy review"].map(value => <option key={value}>{value}</option>)}
      </select></label>}
      <div className="workspace-actions">
        <button className="button button--primary" type="button" disabled={action.working} onClick={confirmChange}>Confirm {titles[confirm.kind].toLowerCase()}</button>
        <button className="button button--secondary" type="button" disabled={action.working} onClick={() => setConfirm(undefined)}>Cancel</button>
      </div>
    </div>}
    {!!workflows.length && <ul className="workspace-list">{workflows.map(w => {
      const canReview = w.can_review;
      const other = !!w.target_id && !w.personal && w.target_id !== ownID;
      const activeFact = w.activation === "effective";
      return <li key={w.id} className="workspace-section">
        <strong>{workflowTitle(w)}{w.unit_name ? ` · ${w.unit_name}` : ""}</strong>
        <span>{w.pending_reason || workflowStatus(w)}{other ? ` · User ${w.target_id.slice(-8)}` : ""}</span>
        {canReview && <div className="workspace-actions">
          <button type="button" className="button button--primary" disabled={action.working} onClick={() => decide(w, "approved")}>Approve</button>
          <button type="button" className="button button--secondary" disabled={action.working} onClick={() => decide(w, "rejected")}>Reject</button>
        </div>}
        <div className="workspace-actions">
          {w.can_accept && <button type="button" className="button button--primary" disabled={action.working} onClick={() => transition(w, "accept-invitation")}>Accept invitation</button>}
          {w.can_cancel && <button type="button" className="button button--secondary" disabled={action.working} onClick={() => transition(w, "withdraw-request")}>Withdraw request</button>}
          {w.can_submit_evidence && <>{!parent && <button type="button" className="button button--secondary" disabled={action.working} onClick={() => transition(w, "endorse-ownership")}>Endorse ownership claim</button>}<button type="button" className="button button--secondary" disabled={action.working} onClick={() => transition(w, "contest-ownership")}>Contest ownership claim</button></>}
          {w.can_report_concern && <button type="button" className="button button--secondary" disabled={action.working} onClick={() => transition(w, "report-concern")}>Report concern</button>}
          {w.can_reevaluate && <button type="button" className="button button--secondary" disabled={action.working} onClick={() => transition(w, "reevaluate-policy")}>Reevaluate policy</button>}
          {other && !parent && w.can_manage && activeFact && ["unit-membership", "unit-membership-amendment"].includes(w.kind) && !workflows.some(item => item.target_id === w.target_id && item.unit_id === w.unit_id && ["unit-admin-appointment", "unit-admin-recovery"].includes(item.kind) && item.activation !== "closed") && <button type="button" className="button button--secondary" disabled={action.working} onClick={() => correct(w, "unit-admin-appointment")}>Nominate Unit Admin</button>}
          {other && parent && w.can_manage && activeFact && ["zone-membership", "zone-membership-amendment"].includes(w.kind) && <button type="button" className="button button--secondary" disabled={action.working} onClick={() => correct(w, "zone-membership-correction")}>Correct Zonity membership</button>}
          {other && parent && w.can_manage && activeFact && ["zone-admin-appointment", "zone-admin-recovery"].includes(w.kind) && <button type="button" className="button button--secondary" disabled={action.working} onClick={() => correct(w, "zone-admin-revocation")}>Revoke Zonity Admin access</button>}
          {other && parent && activeFact && w.kind === "unit-ownership-claim" && <button type="button" className="button button--secondary" disabled={action.working} onClick={() => correct(w, "unit-ownership-correction")}>Correct ownership</button>}
          {other && w.can_manage && activeFact && ["unit-membership", "unit-membership-amendment"].includes(w.kind) && <button type="button" className="button button--secondary" disabled={action.working} onClick={() => correct(w, "unit-membership-correction")}>Correct unit association</button>}
          {other && w.can_manage && activeFact && ["unit-admin-appointment", "unit-admin-recovery"].includes(w.kind) && <button type="button" className="button button--secondary" disabled={action.working} onClick={() => correct(w, "unit-admin-revocation")}>Revoke Unit Admin access</button>}
          {other && parent && w.activation === "closed" && w.kind === "unit-admin-appointment" && w.can_manage && <button type="button" className="button button--secondary" disabled={action.working} onClick={() => correct(w, "unit-admin-recovery")}>Restore Unit Admin access</button>}
        </div>
      </li>;
    })}</ul>}
    {!!requests.data?.notifications?.length && <details className="workspace-section"><summary>Approval notifications ({requests.data.notifications.length})</summary>
      <ul className="workspace-list">{requests.data.notifications.map(n => <li key={n.id}>{titles[n.kind] ?? n.kind} · {n.status} · {new Date(n.created_at).toLocaleString()}</li>)}</ul>
    </details>}
    <ActionFeedback {...action} />
  </section>;
}
