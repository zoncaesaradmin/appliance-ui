import { useEffect, useRef, useState } from "react";
import { navigate } from "../../lib/navigate";
import type { ProviderType } from "../../offerings/contracts";
import { useAction } from "../../platform/useResource";
import { WorkspacePageHeading } from "../../platform/components/WorkspacePageHeading";
import { providerClient } from "./api/provider";
import type { ProviderSummary } from "./api/types";
import { ActionFeedback, ReadOnlyNotice } from "./components";
import { useProviderContext } from "./ProviderContext";

export function ProviderProfilePage({ choosingWorkType = false }: { choosingWorkType?: boolean }) {
  const { provider, providerCount, hasExternalProvider } = useProviderContext();
  const [adding, setAdding] = useState(false);
  const creating = adding || providerCount === 0;
  const firstProfile = choosingWorkType && providerCount === 0;
  function handleCreated() {
    setAdding(false);
    if (firstProfile && window.location.pathname === "/provider/profile") navigate("/provider", true);
  }
  return <section className="workspace-page">
    <WorkspacePageHeading title="Profile">
      {!creating && !hasExternalProvider && <button type="button" className="button button--secondary" onClick={() => setAdding(true)}>
        Become Provider
      </button>}
    </WorkspacePageHeading>
    {creating && providerCount === 0 && !firstProfile && <p><a href="/provider/office">Set up Zonity Admin Team</a></p>}
    {creating
      ? <ProviderProfileForm key="new" firstProfile={firstProfile} onCancel={adding ? () => setAdding(false) : undefined} onCreated={handleCreated} />
      : !provider
        ? <p>Choose a provider to view its profile.</p>
        : provider.provider_type === "internal"
          ? <dl className="workspace-resource workspace-details">
            <div><dt>Work type</dt><dd>Zonity Admin Team</dd></div>
            {!!provider.managed_zonities?.length &&
              <div><dt>{provider.managed_zonities.length === 1 ? "Zonity" : "Zonities"}</dt><dd>{provider.managed_zonities.map(zone => zone.name).join(", ")}</dd></div>}
          </dl>
          : <ProviderProfileForm key={provider.id} provider={provider} />}
  </section>;
}

function ProviderProfileForm({ provider, firstProfile = false, onCancel, onCreated }: {
  provider?: ProviderSummary;
  firstProfile?: boolean;
  onCancel?: () => void;
  onCreated?: () => void;
}) {
  const { canManage, hasExternalProvider, refresh, updateProfile } = useProviderContext();
  const action = useAction();
  const [name, setName] = useState(provider?.name ?? "");
  const [description, setDescription] = useState(provider?.description ?? "");
  const [type, setType] = useState<ProviderType | "">(firstProfile ? "" : "external");
  const baseline = useRef({ name: provider?.name ?? "", description: provider?.description ?? "" });
  useEffect(() => {
    const previous = baseline.current;
    const next = { name: provider?.name ?? "", description: provider?.description ?? "" };
    setName(current => current === previous.name ? next.name : current);
    setDescription(current => current === previous.description ? next.description : current);
    baseline.current = next;
  }, [provider?.name, provider?.description]);

  const settingUpOffice = !provider && type === "internal";
  const showProfileFields = !!provider || type === "external";
  const readOnly = Boolean(provider && !canManage);
  const canSave = !readOnly && !action.working && showProfileFields && Boolean(name.trim());

  return <>
    {provider && <ReadOnlyNotice canManage={canManage} />}
    <form className="workspace-form workspace-resource" onSubmit={event => {
      event.preventDefault();
      if (!canSave) return;
      const profile = { name: name.trim(), description: description.trim() };
      const save = () => {
        if (provider) return providerClient.updateProvider(provider.id, profile);
        return providerClient.createProvider(profile);
      };
      void action.run(save, saved => {
        if (provider) {
          setName(current => current === name ? saved.name : current);
          setDescription(current => current === description ? saved.description ?? "" : current);
          updateProfile(saved);
        } else {
          onCreated?.();
          return refresh(saved.id);
        }
      }, "Provider profile saved.", () => refresh());
    }}>
      {!provider && <label className="workspace-field">Work type
        <select className="workspace-input" value={type} disabled={action.working} onChange={event => {
          setType(event.target.value === "internal" ? "internal" : "external");
        }}>
          {firstProfile && <option value="" disabled>Choose a work type</option>}
          <option value="external" disabled={hasExternalProvider}>Service Provider</option>
          {!hasExternalProvider && <option value="internal">Zonity Admin Team</option>}
        </select>
      </label>}
      {showProfileFields && <>
        <label className="workspace-field">Name
          <input className="workspace-input" value={name} onChange={event => setName(event.target.value)} required maxLength={160} readOnly={readOnly} />
        </label>
        <label className="workspace-field">Description (optional)
          <textarea className="workspace-input" value={description} onChange={event => setDescription(event.target.value)} rows={3} maxLength={2000} readOnly={readOnly} />
        </label>
      </>}
      {provider && <dl className="workspace-details">
        <div><dt>Work type</dt><dd>Service Provider</dd></div>
      </dl>}
      {settingUpOffice && <div className="workspace-actions">
        <a className="button button--primary" href="/provider/office">Set up Zonity Admin Team</a>
      </div>}
      {(showProfileFields || onCancel) && <div className="workspace-actions">
        {!readOnly && <button className="button button--primary" type="submit" disabled={!canSave}>Save provider profile</button>}
        {onCancel && <button className="button button--secondary" type="button" disabled={action.working} onClick={onCancel}>Cancel</button>}
      </div>}
      <ActionFeedback {...action} temporarySuccess />
    </form>
  </>;
}
