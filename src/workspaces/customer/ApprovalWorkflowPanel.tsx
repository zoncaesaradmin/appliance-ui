import { randomUUID } from "../../lib/randomUUID";
import { useRef, useState } from "react";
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
  if (workflow.status === "approved") return workflow.activation === "closed" ? "No longer active" : "Approved, awaiting prerequisites";
  if (workflow.activation === "closed" && workflow.status === "pending") return "Closed";
  if (workflow.status === "pending") return workflow.review_required ? "Awaiting review" : "Pending";
  return workflow.status[0].toUpperCase() + workflow.status.slice(1);
}

type Props = { zonity?: string; parent?: boolean; resident?: boolean; onChanged?: () => unknown };
type WorkflowConfirmation = { kind: string; zonity?: string; unit_id?: string; target_id?: string; reference_id?: string; version?: number; membership_type?: string };

export function ApprovalWorkflowPanel({ zonity, parent = false, resident = false, onChanged }: Props) {
  const base = `${parent ? "/api/provider/v1/office" : "/api/app/v1/onboarding"}/workflows`;
  const pathFor = (zoneID?: string) => zoneID ? `${base}?${new URLSearchParams({ zonity_id: zoneID })}` : base;
  const resourceKey = [parent ? "provider" : "customer", "approval-workflows"];
  const requests = useResource(signal => requestJSON<WorkflowList>("", pathFor(zonity), { credentials: "same-origin", signal }),
    { key: [...resourceKey, zonity ?? null] });
  const action = useAction();
  const [confirm, setConfirm] = useState<WorkflowConfirmation>();
  const attempt = useRef<{ payload: string; requestID: string } | undefined>(undefined);
  const [reason, setReason] = useState("Requested correction");
  const workflows = requests.data?.workflows ?? [];
  // The customer queue contains their own Zonity admission and requests they
  // may review at a unit scope. The API independently checks every decision.
  const isOwnZoneAdmin = (w: ApprovalWorkflow) => w.personal && ["zone-admin-appointment", "zone-admin-recovery"].includes(w.kind);
  const ownAdmin = workflows.some(w => isOwnZoneAdmin(w) && w.activation === "effective");
  const ownAdminPending = workflows.some(w => isOwnZoneAdmin(w) && w.activation === "waiting");
  const busy = action.working || requests.loading || requests.refreshing || !!requests.error;
  function refresh() {
    return Promise.all([requests.invalidate([resourceKey]), onChanged?.()]);
  }
  function decide(w: ApprovalWorkflow, status: "approved" | "rejected") {
    if (!zonity) return;
    void action.run(() => requestJSON<ApprovalWorkflow>("", pathFor(zonity), {
      method: "PATCH", credentials: "same-origin", body: { request_id: w.id, scope: w.scope, decision: { status, version: w.version } }
    }), refresh, status === "approved" ? "Request approved." : "Request rejected.", refresh, w.id);
  }
  function submit(kind: string, unitID?: string, fields: Record<string, unknown> = {}, zoneID = zonity) {
    if (!zoneID) return;
    const command = { kind, ...(unitID ? { unit_id: unitID } : {}), ...fields };
    const payload = JSON.stringify([zoneID, command]);
    if (attempt.current?.payload !== payload) attempt.current = { payload, requestID: randomUUID() };
    const requestID = attempt.current.requestID;
    void action.run(() => requestJSON<WorkflowList>("", pathFor(zoneID), {
      method: "POST", credentials: "same-origin", body: { ...command, request_id: requestID }
    }), () => { attempt.current = undefined; setConfirm(undefined); return refresh(); }, result => result.workflows.every(w => w.activation === "effective") ? "Change completed." : "Request submitted.", refresh);
  }
  function transition(w: ApprovalWorkflow, kind: string) {
    setConfirm({ kind, zonity: w.zonity_id, reference_id: w.id, version: w.version });
  }
  function correct(w: ApprovalWorkflow, kind: string) {
    setConfirm({ kind, unit_id: w.unit_id, target_id: w.target_id, ...(kind === "unit-admin-recovery" && w.activation === "closed" ? {} : { reference_id: w.id }) });
  }
  function confirmChange() {
    if (!confirm) return;
    const {kind, zonity: zoneID, unit_id, ...fields} = confirm;
    submit(kind, unit_id, { ...fields, ...(confirm.reference_id || confirm.target_id ? { reason } : {}) }, zoneID ?? zonity);
  }


  const active = new Map<string, ApprovalWorkflow>();
  const fact = (kind: string) => kind.startsWith("unit-membership") ? "occupancy" : kind.startsWith("unit-ownership") ? "ownership" : kind.startsWith("unit-admin") ? "admin" : kind;
  if (zonity && !parent) for (const w of workflows) {
    if (!w.personal || w.activation !== "effective" || w.scope !== "unit" || !["unit-membership", "unit-membership-amendment", "unit-ownership-claim", "unit-admin-appointment", "unit-admin-recovery"].includes(w.kind)) continue;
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
    <h2>{parent ? "Zonity approval requests" : zonity ? "Your associations and requests" : "Your requests"}</h2>
    <ResourceState {...requests} label="approval requests" empty={requests.data && !workflows.length ? "No requests yet." : undefined} />
    {!!active.size && <div className="workspace-section">
      {Array.from(active.values()).filter(w => removal[w.kind]).map(w =>
        <div key={w.id} className="workspace-row">
          <span>{w.unit_name ?? "Zonity Unit"} · {workflowTitle(w)}</span>
          <button type="button" className="button button--secondary" disabled={busy}
            onClick={() => setConfirm({ kind: removal[w.kind], unit_id: w.unit_id })}>{titles[removal[w.kind]]}</button>
          {["unit-membership", "unit-membership-amendment"].includes(w.kind) && !workflows.some(item => item.personal && item.unit_id === w.unit_id && ["unit-admin-appointment", "unit-admin-recovery"].includes(item.kind) && item.activation !== "closed") && <button type="button" className="button button--secondary" disabled={busy}
            onClick={() => submit("unit-admin-appointment", w.unit_id)}>Request Unit Admin access</button>}
        </div>)}
    </div>}
    {!parent && zonity && <div className="workspace-actions">
      {resident && requests.data?.can_request_zonity_admin === true && !ownAdmin && !ownAdminPending && <button className="button button--secondary" type="button" disabled={busy} onClick={() => submit("zone-admin-appointment")}>Request Zonity Admin access</button>}
      {ownAdmin && <button className="button button--secondary" type="button" disabled={busy} onClick={() => setConfirm({ kind: "zone-admin-resignation" })}>Resign Zonity Admin access</button>}
      <button className="button button--secondary" type="button" disabled={busy} onClick={() => setConfirm({ kind: "zone-membership-amendment", membership_type: resident ? "non_resident" : "resident" })}>Change to {resident ? "non-resident" : "resident"} membership</button>
      <button className="button button--secondary" type="button" disabled={busy} onClick={() => setConfirm({ kind: "zone-membership-withdrawal" })}>Leave Zonity</button>
    </div>}
    {confirm && <div className="workspace-section">
      <p>{confirm.kind === "zone-membership-withdrawal" ? "Leaving the Zonity closes your active unit associations and Admin access." : "Confirm the requested change to your association."}</p>
      {(confirm.reference_id || confirm.target_id) && <label className="workspace-field">Reason<select className="workspace-input" value={reason} onChange={event => setReason(event.target.value)}>
        {["Requested correction", "Association no longer applies", "Confirmed association", "Ownership is disputed", "Incorrect information", "Policy review"].map(value => <option key={value}>{value}</option>)}
      </select></label>}
      <div className="workspace-actions">
        <button className="button button--primary" type="button" disabled={busy} onClick={confirmChange}>Confirm {titles[confirm.kind].toLowerCase()}</button>
        <button className="button button--secondary" type="button" disabled={action.working} onClick={() => setConfirm(undefined)}>Cancel</button>
      </div>
    </div>}
    {!!workflows.length && <ul className="workspace-list">{workflows.map(w => {
      const canReview = zonity && w.can_review;
      const other = !!zonity && !!w.target_id && !w.personal;
      const activeFact = w.activation === "effective";
      const actionable = !!zonity || (w.personal && w.activation === "waiting");
      return <li key={w.id} className="workspace-section">
        <strong>{!zonity && `${w.zonity_name ?? "Unavailable Zonity"} · `}{workflowTitle(w)}{w.unit_name ? ` · ${w.unit_name}` : ""}</strong>
        <span>{(w.activation === "waiting" && w.pending_reason) || workflowStatus(w)}{other ? ` · User ${w.target_id.slice(-8)}` : ""}</span>
        {canReview && <div className="workspace-actions">
          <button type="button" className="button button--primary" disabled={busy} onClick={() => decide(w, "approved")}>Approve</button>
          <button type="button" className="button button--secondary" disabled={busy} onClick={() => decide(w, "rejected")}>Reject</button>
        </div>}
        {actionable && <div className="workspace-actions">
          {w.can_accept && <button type="button" className="button button--primary" disabled={busy} onClick={() => transition(w, "accept-invitation")}>Accept invitation</button>}
          {w.can_cancel && <button type="button" className="button button--secondary" disabled={busy} onClick={() => transition(w, "withdraw-request")}>Withdraw request</button>}
          {w.can_submit_evidence && <>{!parent && <button type="button" className="button button--secondary" disabled={busy} onClick={() => transition(w, "endorse-ownership")}>Endorse ownership claim</button>}<button type="button" className="button button--secondary" disabled={busy} onClick={() => transition(w, "contest-ownership")}>Contest ownership claim</button></>}
          {w.can_report_concern && <button type="button" className="button button--secondary" disabled={busy} onClick={() => transition(w, "report-concern")}>Report concern</button>}
          {w.can_reevaluate && <button type="button" className="button button--secondary" disabled={busy} onClick={() => transition(w, "reevaluate-policy")}>Reevaluate policy</button>}
          {other && !parent && w.can_manage && activeFact && ["unit-membership", "unit-membership-amendment"].includes(w.kind) && !workflows.some(item => item.target_id === w.target_id && item.unit_id === w.unit_id && ["unit-admin-appointment", "unit-admin-recovery"].includes(item.kind) && item.activation !== "closed") && <button type="button" className="button button--secondary" disabled={busy} onClick={() => correct(w, "unit-admin-appointment")}>Nominate Unit Admin</button>}
          {other && parent && w.can_manage && activeFact && ["zone-membership", "zone-membership-amendment"].includes(w.kind) && <button type="button" className="button button--secondary" disabled={busy} onClick={() => correct(w, "zone-membership-correction")}>Correct Zonity membership</button>}
          {other && parent && w.can_manage && activeFact && ["zone-admin-appointment", "zone-admin-recovery"].includes(w.kind) && <button type="button" className="button button--secondary" disabled={busy} onClick={() => correct(w, "zone-admin-revocation")}>Revoke Zonity Admin access</button>}
          {other && parent && w.can_manage && activeFact && w.kind === "unit-ownership-claim" && <button type="button" className="button button--secondary" disabled={busy} onClick={() => correct(w, "unit-ownership-correction")}>Correct ownership</button>}
          {other && w.can_manage && activeFact && ["unit-membership", "unit-membership-amendment"].includes(w.kind) && <button type="button" className="button button--secondary" disabled={busy} onClick={() => correct(w, "unit-membership-correction")}>Correct unit association</button>}
          {other && w.can_manage && activeFact && ["unit-admin-appointment", "unit-admin-recovery"].includes(w.kind) && <button type="button" className="button button--secondary" disabled={busy} onClick={() => correct(w, "unit-admin-revocation")}>Revoke Unit Admin access</button>}
          {other && parent && w.activation === "closed" && w.kind === "unit-admin-appointment" && w.can_manage && <button type="button" className="button button--secondary" disabled={busy} onClick={() => correct(w, "unit-admin-recovery")}>Restore Unit Admin access</button>}
        </div>}
      </li>;
    })}</ul>}
    {!!requests.data?.notifications?.length && <details className="workspace-section"><summary>Approval notifications ({requests.data.notifications.length})</summary>
      <ul className="workspace-list">{requests.data.notifications.map(n => <li key={n.id}>{titles[n.kind] ?? n.kind} · {n.status} · {new Date(n.created_at).toLocaleString()}</li>)}</ul>
    </details>}
    <ActionFeedback {...action} />
  </section>;
}
