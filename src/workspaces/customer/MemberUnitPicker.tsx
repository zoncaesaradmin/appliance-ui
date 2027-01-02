import { useMemo, useState } from "react";
import type { ActiveMembership } from "../../lib/applicationAuth";
import type { components } from "../../openapi-types";
import { requestJSON } from "../../platform/api/transport";
import {
  ActionFeedback,
  ResourceState,
} from "../../platform/components/AsyncFeedback";
import { WorkspaceDialog } from "../../platform/components/WorkspaceDialog";
import { useAction, useResource } from "../../platform/useResource";
import { useResourceClient } from "../../platform/ResourceBoundary";
import { useCustomerMemberships, zonityKey } from "./OfferingContext";
import { ApprovalWorkflowPanel } from "./ApprovalWorkflowPanel";
import "./unit-directory.css";

type Directory = components["schemas"]["MemberUnitDirectory"];
type Unit = components["schemas"]["MemberUnitChoice"];
const tilesPerPage = 24;

export function MemberUnitControl({
  membership,
}: {
  membership: ActiveMembership;
}) {
  const [opener, setOpener] = useState<HTMLButtonElement>();
  const memberships = useCustomerMemberships();

  return (
    <>
      <button
        type="button"
        className="button button--secondary"
        aria-haspopup="dialog"
        aria-label={
          membership.unit_name
            ? `${membership.unit_name}, your unit in ${membership.name}`
            : membership.has_unit_directory ? `Your unit in ${membership.name}` : `Manage membership in ${membership.name}`
        }
        onClick={(event) => setOpener(event.currentTarget)}
      >
        {membership.unit_name ?? (membership.has_unit_directory ? "Your unit" : "Manage membership")}
      </button>
      {opener && !membership.has_unit_directory && (
        <WorkspaceDialog title="Manage Zonity membership" subtitle={membership.name} opener={opener} onDismiss={() => setOpener(undefined)}>
          <ApprovalWorkflowPanel zonity={membership.zone_id} resident={membership.membership_type === "resident"} onChanged={() => memberships.reconcile()} />
        </WorkspaceDialog>
      )}
      {opener && membership.has_unit_directory && (
        <MemberUnitPicker
          membership={membership}
          opener={opener}
          close={() => setOpener(undefined)}
          onSaved={(unit) => {
            memberships.update((current) => ({
              ...current,
              memberships: current.memberships.map((item) =>
                zonityKey(item) === zonityKey(membership)
                  ? { ...item, unit_name: unit.name }
                  : item,
              ),
            }));
            setOpener(undefined);
          }}
        />
      )}
    </>
  );
}

function MemberUnitPicker({
  membership,
  opener,
  close,
  onSaved,
}: {
  membership: ActiveMembership;
  opener: HTMLButtonElement;
  close: () => void;
  onSaved: (unit: Unit) => void;
}) {
  const path = `/api/app/v1/onboarding/units?${new URLSearchParams({ zonity_id: membership.zone_id })}`;
  const [search, setSearch] = useState("");
  const [prefix, setPrefix] = useState("");
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState<Unit>();
  const [reporting, setReporting] = useState(false);
  const [reportPrefix, setReportPrefix] = useState("");
  const [suffix, setSuffix] = useState("");
  const [reportMessage, setReportMessage] = useState("");
  const params = new URLSearchParams({
    q: search,
    prefix,
    offset: String(offset),
    limit: String(tilesPerPage),
  });
  const membershipState = useCustomerMemberships();
  const resources = useResourceClient();
  const directory = useResource(
    (signal) =>
      requestJSON<Directory>("", `${path}&${params}`, {
        signal,
        credentials: "same-origin",
      }),
    {
      key: [
        "customer",
        "unit-directory",
        membership.operator_account_id ?? "",
        membership.zone_id,
        search,
        prefix,
        offset,
      ],
    },
  );
  const action = useAction();
  const units = directory.data?.units ?? [];
  const saved = directory.data?.selected;
  const selected = picked ?? (saved?.retired ? undefined : saved);
  const [relationship, setRelationship] = useState<components["schemas"]["ZonityUnitAssociationSelection"]["relationship"]>("occupant");
  const [requestAdmin, setRequestAdmin] = useState(false);
  const [moveSource, setMoveSource] = useState("");
  const workflowPath = `/api/app/v1/onboarding/workflows?${new URLSearchParams({ zonity_id: membership.zone_id })}`;
  const workflows = useResource(signal => requestJSON<components["schemas"]["ZonityApprovalWorkflowList"]>("", workflowPath, { credentials: "same-origin", signal }),
    { key: ["customer", "approval-workflows", membership.zone_id] });
  const sourceUnits = new Map<string, string>();
  if (saved && !saved.retired) sourceUnits.set(saved.id, saved.name);
  for (const workflow of workflows.data?.workflows ?? []) {
    if (workflow.personal && workflow.activation === "effective" && workflow.unit_id && workflow.unit_name && ["unit-membership", "unit-membership-amendment"].includes(workflow.kind)) {
      sourceUnits.set(workflow.unit_id, workflow.unit_name);
    }
  }
  const availableSources = [...sourceUnits].filter(([id]) => id !== selected?.id);
  const moving = !!(moveSource && sourceUnits.has(moveSource) && selected?.id !== moveSource && relationship === "occupant");
  const requestID = useMemo(() => crypto.randomUUID(), [selected?.id, relationship, requestAdmin, moveSource]);
  const prefixes = directory.data?.prefixes ?? [];
  const canonicalSuffix =
    directory.data?.suffix_format === "numeric" && /^\d+$/.test(suffix.trim())
      ? suffix
          .trim()
          .replace(/^0+(?=\d)/, "")
          .padStart(3, "0")
      : suffix.trim();
  const reportValid =
    !!reportPrefix &&
    !!canonicalSuffix &&
    !canonicalSuffix.includes("-") &&
    (directory.data?.suffix_format !== "numeric" ||
      (/^\d+$/.test(canonicalSuffix) && !/^0+$/.test(canonicalSuffix)));
  function reportMissing() {
    if (!reportValid) return;
    void action.run(
      () =>
        requestJSON<components["schemas"]["MemberUnitReportResult"]>("", path, {
          method: "POST",
          credentials: "same-origin",
          body: { prefix: reportPrefix, suffix: canonicalSuffix },
        }),
      (result) => {
        if (result.unit) {
          setPicked(result.unit);
          setReportMessage(
            `Unit ${result.unit.name} found. Confirm your unit.`,
          );
        } else setReportMessage("Missing unit reported for review.");
        setReporting(false);
        setSuffix("");
      },
      "",
      directory.retry,
    );
  }
  return (
    <WorkspaceDialog
      title="Your unit"
      subtitle={membership.name}
      opener={opener}
      onDismiss={close}
      busy={action.working}
      actions={
        selected && (
          <button
            type="button"
            className="button button--primary"
            disabled={action.working || !!directory.error}
            onClick={() =>
              void action.run(
                () =>
                  requestJSON<components["schemas"]["ZonityApprovalWorkflowList"]>("", workflowPath, {
                    method: "POST",
                    credentials: "same-origin",
                    body: moving ? { request_id: requestID, kind: "unit-membership-amendment", unit_id: selected.id, source_unit_id: moveSource } : { association: { request_id: requestID, unit_id: selected.id, relationship, request_unit_admin: requestAdmin && relationship !== "non_occupying_owner" } },
                  }),
                (result) => {
                  if (result.workflows.every(workflow => workflow.activation === "effective") && relationship !== "non_occupying_owner") {
                    directory.update((data) => ({ ...data, selected }));
                    onSaved(selected);
                  } else {
                    void directory.reconcile();
                    void membershipState.reconcile();
                    void resources?.invalidate([["customer", "approval-workflows", membership.zone_id]]);
                  }
                },
                result => result.workflows.every(workflow => workflow.activation === "effective") ? "Association approved." : "Request submitted. Review the request status.",
                () => directory.retry(),
              )
            }
          >
            Confirm {selected.name}
          </button>
        )
      }
    >
      <label className="workspace-field">
        Search unit names
        <input
          className="workspace-input"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
        />
      </label>
      {!!prefixes.length && (
        <label className="workspace-field">
          Unit prefix
          <select
            className="workspace-input"
            value={prefix}
            onChange={(e) => {
              setPrefix(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All prefixes</option>
            {prefixes.map((item) => (
              <option value={item} key={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      )}
      <ResourceState
        {...directory}
        label="units"
        empty={
          directory.data && !units.length ? "No matching units." : undefined
        }
      />
      {saved?.retired && (
        <p>{saved.name} is no longer listed. Choose your current unit.</p>
      )}
      {selected && <div className="workspace-section">
        <label className="workspace-field">Relationship
          <select className="workspace-input" value={relationship} disabled={action.working} onChange={event => {
            const value = event.target.value as typeof relationship;
            setRelationship(value);
            setMoveSource("");
            if (value === "non_occupying_owner") setRequestAdmin(false);
          }}>
            <option value="occupant">I occupy this unit</option>
            <option value="occupying_owner">I own and occupy this unit</option>
            <option value="non_occupying_owner">I own this unit and do not occupy it</option>
          </select>
        </label>
        {availableSources.length > 0 && relationship === "occupant" && <label className="workspace-field">Current unit association<select className="workspace-input" value={moveSource} onChange={event => { setMoveSource(event.target.value); setRequestAdmin(false); }}><option value="">Keep existing units and add this unit</option>{availableSources.map(([id,name]) => <option key={id} value={id}>Move occupancy from {name}</option>)}</select></label>}
        {moving && <p>Current occupancy stays active until the move is approved. Ownership of {sourceUnits.get(moveSource)} remains associated with you.</p>}
        {!moving && relationship !== "non_occupying_owner" && <label className="workspace-choice"><input className="workspace-choice__input" type="checkbox" checked={requestAdmin} disabled={action.working} onChange={event => setRequestAdmin(event.target.checked)} /> Request Unit Admin access</label>}
      </div>}
      {!!units.length && (
        <fieldset className="unit-directory-choices">
          <legend className="sr-only">Units</legend>
          <div className="unit-directory-tiles">
            {units.map((unit) => (
              <button
                key={unit.id}
                type="button"
                className="button button--secondary"
                aria-pressed={selected?.id === unit.id}
                disabled={action.working}
                onClick={() => { setPicked(unit); setMoveSource(""); }}
              >
                {unit.name}
              </button>
            ))}
          </div>
          {(offset > 0 || directory.data?.next_offset !== undefined) && (
            <div className="workspace-actions">
              <button
                type="button"
                className="button button--secondary"
                disabled={!offset}
                onClick={() => setOffset(Math.max(0, offset - tilesPerPage))}
              >
                Previous units
              </button>
              <button
                type="button"
                className="button button--secondary"
                disabled={directory.data?.next_offset === undefined}
                onClick={() => setOffset(directory.data?.next_offset ?? offset)}
              >
                More units
              </button>
            </div>
          )}
        </fieldset>
      )}
      {!!prefixes.length && (
        <button
          type="button"
          className="button button--secondary"
          onClick={() => {
            setReporting(!reporting);
            setReportPrefix(
              prefix || (prefixes.length === 1 ? prefixes[0] : ""),
            );
          }}
        >
          Report a missing unit
        </button>
      )}
      {reporting && (
        <fieldset className="workspace-form">
          <legend>Report a missing unit</legend>
          <label className="workspace-field">
            Choose unit prefix
            <select
              className="workspace-input"
              value={reportPrefix}
              onChange={(e) => setReportPrefix(e.target.value)}
            >
              <option value="">Select prefix</option>
              {prefixes.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label className="workspace-field">
            Unit suffix
            <input
              className="workspace-input"
              inputMode={
                directory.data?.suffix_format === "numeric" ? "numeric" : "text"
              }
              value={suffix}
              maxLength={32}
              onChange={(e) => setSuffix(e.target.value)}
            />
          </label>
          {reportValid && (
            <p>
              Unit name{" "}
              <strong>
                {reportPrefix}-{canonicalSuffix}
              </strong>
            </p>
          )}
          <button
            type="button"
            className="button button--primary"
            disabled={!reportValid || action.working}
            onClick={reportMissing}
          >
            Submit missing unit
          </button>
        </fieldset>
      )}
      {reportMessage && <p role="status">{reportMessage}</p>}
      <ActionFeedback {...action} workingLabel="Updating your unit…" />
    <ApprovalWorkflowPanel zonity={membership.zone_id} resident={membership.membership_type === "resident"} onChanged={() => membershipState.reconcile()} />
    </WorkspaceDialog>
  );
}
