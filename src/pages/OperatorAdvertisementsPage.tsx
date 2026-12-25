import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { ActionFeedback, FeedbackMessage, ResourceState } from "../platform/components/AsyncFeedback";
import { StatusBadge } from "../platform/components/StatusBadge";
import { ToggleSwitch } from "../platform/components/ToggleSwitch";
import { WorkspaceDialog } from "../platform/components/WorkspaceDialog";
import { WorkspacePageHeading } from "../platform/components/WorkspacePageHeading";
import { compareZonityNames, MoreZonities, ZonityChoiceButton, type ZonityChoice } from "../platform/components/ZonityPicker";
import { useAction, useResource } from "../platform/useResource";
import { operatorClient } from "../workspaces/operator/api";
import { operatorResources } from "../workspaces/operator/resources";
import type { components } from "../openapi-types";
import "../workspaces/operator/advertisements.css";

type Advertisement = components["schemas"]["OperatorAdvertisement"];
type ZonityAdvertisement = components["schemas"]["OperatorZonityAdvertisement"];
type AdvertisementDetails = Pick<Advertisement, "title" | "href" | "enabled" | "sponsored">;
type ZonityDraft = { version: number; rows: ZonityAdvertisement[] };
type AdvertisementDialogTarget = { id?: string; opener: HTMLButtonElement };
const zonityListLimit = 50;
const imageTypes = ["image/jpeg", "image/png", "image/webp"];
const destinations = new Map([
  ["/app/offerings", "Explore services"],
  ["/app", "Customer dashboard"],
  ["/app/activity", "Order activity"],
]);
const newAdvertisement: AdvertisementDetails = { title: "", href: "/app/offerings", enabled: true, sponsored: false };

function AdvertisementPreview({ advertisement, file }: { advertisement?: Advertisement; file?: File }) {
  const [src, setSrc] = useState<string>();
  const [unavailable, setUnavailable] = useState(false);
  const id = advertisement?.id;
  const hasImage = advertisement?.has_image;
  const version = advertisement?.version;
  useEffect(() => {
    setSrc(undefined);
    setUnavailable(false);
    if (!file && (!id || !hasImage)) return;
    const controller = new AbortController();
    let objectURL: string | undefined;
    void (file ? Promise.resolve(file) : operatorClient.advertisementImage(id!, controller.signal)).then(image => {
      if (controller.signal.aborted) return;
      objectURL = URL.createObjectURL(image);
      setSrc(objectURL);
    }).catch(() => { if (!controller.signal.aborted) setUnavailable(true); });
    return () => {
      controller.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [file, hasImage, id, version]);
  return <div className="operator-advertisement__art">
    {src
      ? <img src={src} alt="" onError={() => { setSrc(undefined); setUnavailable(true); }} />
      : <span>
        <Icon name="service-grid" />
        {unavailable ? "Preview unavailable" : file || hasImage ? "Loading image…" : "No image"}
      </span>}
  </div>;
}

function AdvertisementDialog({ advertisement, opener, canSave, onSaved, onDismiss, onReload }: {
  advertisement?: Advertisement;
  opener: HTMLButtonElement;
  canSave: boolean;
  onSaved: (advertisement: Advertisement) => void;
  onDismiss: () => void;
  onReload: () => unknown;
}) {
  const formID = useId();
  const titleField = useRef<HTMLInputElement>(null);
  const imageField = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<AdvertisementDetails>(advertisement ?? newAdvertisement);
  const [version, setVersion] = useState(advertisement?.version);
  const [destination, setDestination] = useState(destinations.has(draft.href) ? draft.href : "custom");
  const [file, setFile] = useState<File>();
  const [imageError, setImageError] = useState("");
  const [partiallySaved, setPartiallySaved] = useState(false);
  const action = useAction();
  const stale = !!advertisement && version !== advertisement.version;
  const href = (destination === "custom" ? draft.href : destination).trim();
  const details = { title: draft.title.trim(), href, enabled: draft.enabled, sponsored: draft.sponsored };
  const changed = !advertisement || details.title !== advertisement.title || href !== advertisement.href ||
    details.enabled !== advertisement.enabled || details.sponsored !== advertisement.sponsored;
  const valid = canSave && (changed || !!file) && !!details.title && !!href && !stale && !imageError && !action.working;

  function edit(fields: Partial<AdvertisementDetails>) {
    setDraft(current => ({ ...current, ...fields }));
    action.clearFeedback();
  }

  function adopt(saved: Advertisement) {
    setDraft(saved);
    setVersion(saved.version);
    onSaved(saved);
  }

  return <WorkspaceDialog title={advertisement ? "Edit advertisement" : "New advertisement"}
    opener={opener} initialFocus={titleField} busy={action.working} mobileFullScreen onDismiss={onDismiss}
    actions={<>
      <button type="button" className="button button--secondary" disabled={action.working} onClick={onDismiss}>Cancel</button>
      <button type="submit" className="button button--primary" form={formID} disabled={!valid}>
        {advertisement ? "Save advertisement" : "Create advertisement"}
      </button>
    </>}>
    <form id={formID} className="workspace-form workspace-dialog__form" onSubmit={event => {
      event.preventDefault();
      if (!valid) return;
      void action.run(async () => {
        let saved = advertisement;
        if (!saved) {
          saved = await operatorClient.createAdvertisement(details);
          adopt(saved);
        } else if (changed) {
          saved = await operatorClient.updateAdvertisement(saved.id, { ...details, version: saved.version });
          adopt(saved);
        }
        if (file) {
          if (!advertisement || changed) setPartiallySaved(true);
          adopt(await operatorClient.replaceAdvertisementImage(saved.id, file));
        }
      }, onDismiss, advertisement ? "Advertisement saved." : "Advertisement created.", onReload);
    }}>
      <label className="workspace-field">Title
        <input ref={titleField} className="workspace-input" value={draft.title} maxLength={80} required
          disabled={action.working} onChange={event => edit({ title: event.target.value })} />
      </label>
      <label className="workspace-field">Customer destination
        <select className="workspace-input" value={destination} disabled={action.working} onChange={event => {
          setDestination(event.target.value);
          action.clearFeedback();
        }}>
          {Array.from(destinations, ([path, label]) => <option key={path} value={path}>{label}</option>)}
          <option value="custom">Custom link</option>
        </select>
      </label>
      {destination === "custom" && <label className="workspace-field">Link
        <input className="workspace-input" value={draft.href} maxLength={500} required aria-describedby={formID + "-link-format"}
          disabled={action.working} onChange={event => edit({ href: event.target.value })} />
      </label>}
      {destination === "custom" && <small id={formID + "-link-format"} className="workspace-muted">
        Use a customer path such as /app/offerings/water-can or an HTTPS URL.
      </small>}
      <div className="operator-advertisement__creative">
        <AdvertisementPreview advertisement={advertisement} file={file} />
        <label className="workspace-field">
          {advertisement?.has_image ? "Replace image" : "Advertisement image"}
          <input ref={imageField} type="file" accept={imageTypes.join(",")} disabled={action.working} onChange={event => {
            const selected = event.target.files?.[0];
            action.clearFeedback();
            if (selected && (!selected.size || selected.size > 2 * 1024 * 1024 || (selected.type && !imageTypes.includes(selected.type)))) {
              setImageError("Choose a JPEG, PNG or WebP image up to 2 MB.");
              setFile(undefined);
              event.target.value = "";
              return;
            }
            setImageError("");
            setFile(selected);
          }} />
          <small className="workspace-muted">JPEG, PNG or WebP, up to 2 MB. An image is required for the dashboard.</small>
        </label>
      </div>
      {imageError && <FeedbackMessage tone="error">{imageError}</FeedbackMessage>}
      {(file || imageError) && <div><button type="button" className="button button--secondary" disabled={action.working} onClick={() => {
        setFile(undefined);
        setImageError("");
        action.clearFeedback();
        if (imageField.current) {
          imageField.current.value = "";
          imageField.current.focus();
        }
      }}>Clear selected image</button></div>}
      <div className="workspace-actions operator-advertisement__options">
        <label className="workspace-choice">
          <input className="workspace-choice__input" type="checkbox" checked={draft.enabled} disabled={action.working}
            onChange={event => edit({ enabled: event.target.checked })} /> Enabled
        </label>
        <label className="workspace-choice">
          <input className="workspace-choice__input" type="checkbox" checked={draft.sponsored} disabled={action.working}
            onChange={event => edit({ sponsored: event.target.checked })} /> Sponsored label
        </label>
      </div>
      {stale && <div>
        <FeedbackMessage tone="error">This advertisement changed. Review the latest details before saving.</FeedbackMessage>
        <button type="button" className="button button--secondary" onClick={() => {
          setDraft(advertisement);
          setVersion(advertisement.version);
          setDestination(destinations.has(advertisement.href) ? advertisement.href : "custom");
          action.clearFeedback();
        }}>Use saved details</button>
      </div>}
      {partiallySaved && action.error && <p className="workspace-muted">The ad details were saved. Retry to upload the image.</p>}
      <ActionFeedback {...action} />
    </form>
  </WorkspaceDialog>;
}

export function OperatorAdvertisementsPage() {
  const library = useResource(signal => operatorClient.listAdvertisements(signal), { key: operatorResources.advertisements });
  const [view, setView] = useState<"library" | "placements">("library");
  const [selectedZonity, setSelectedZonity] = useState<ZonityChoice>();
  const [drafts, setDrafts] = useState<Record<string, ZonityDraft | undefined>>({});
  const [editor, setEditor] = useState<AdvertisementDialogTarget>();
  const [deletion, setDeletion] = useState<{ advertisement: Advertisement; opener: HTMLButtonElement }>();
  const newButton = useRef<HTMLButtonElement>(null);
  const deleteAction = useAction();
  const advertisements = library.data?.advertisements ?? [];
  const libraryReady = !!library.data && !library.error && !library.refreshing;

  function applyAdvertisement(saved: Advertisement) {
    library.update(page => ({
      ...page,
      advertisements: page.advertisements.some(item => item.id === saved.id)
        ? page.advertisements.map(item => item.id === saved.id ? saved : item)
        : [...page.advertisements, saved]
    }));
    setEditor(current => current && { ...current, id: saved.id });
  }

  return <section className="workspace-page operator-advertisements">
    <WorkspacePageHeading title="Advertisements" description="Manage the cards members see on their Zonity dashboard.">
      <button ref={newButton} className="button button--primary" type="button" disabled={!libraryReady}
        onClick={event => setEditor({ opener: event.currentTarget })}>New advertisement</button>
    </WorkspacePageHeading>
    <div className="operator-advertisements__views" role="group" aria-label="Advertisement views">
      <button type="button" className="button button--secondary" aria-pressed={view === "library"}
        onClick={() => setView("library")}>Ad library</button>
      <button type="button" className="button button--secondary" aria-pressed={view === "placements"}
        onClick={() => setView("placements")}>Zonity placements</button>
    </div>
    <ResourceState {...library} label="ad library"
      empty={view === "library" && library.data && !advertisements.length ? "No advertisements yet. Create one to get started." : undefined} />
    <ActionFeedback working={false} error="" message={deleteAction.message} temporarySuccess />
    <section className="workspace-section operator-advertisements__section" aria-label="Ad library" hidden={view !== "library"}>
      {advertisements.length > 0 && <>
        <p className="workspace-muted">Enable ads for members under Zonity placements.</p>
        <ul className="workspace-list operator-advertisements__cards">
          {advertisements.map(advertisement => <li key={advertisement.id} className="workspace-resource operator-advertisement">
            <AdvertisementPreview advertisement={advertisement} />
            <div className="operator-advertisement__summary">
              <h2>{advertisement.title}</h2>
              <p className="workspace-resource__meta">{destinations.get(advertisement.href) ?? advertisement.href}</p>
              <div className="operator-advertisement__status">
                {!advertisement.enabled ? <StatusBadge status="disabled" /> : !advertisement.has_image
                  ? <StatusBadge status="image-needed" tone="warning" /> : <StatusBadge status="ready" tone="success" />}
                {advertisement.sponsored && <StatusBadge status="sponsored" />}
              </div>
              <div className="workspace-actions">
                <button type="button" className="button button--secondary" disabled={!libraryReady}
                  onClick={event => setEditor({ id: advertisement.id, opener: event.currentTarget })}>Edit<span className="sr-only">{" " + advertisement.title}</span></button>
                <button type="button" className="button button--secondary" disabled={!libraryReady} onClick={event => {
                  deleteAction.clearFeedback();
                  setDeletion({ advertisement, opener: event.currentTarget });
                }}>Delete<span className="sr-only">{" " + advertisement.title}</span></button>
              </div>
            </div>
          </li>)}
        </ul>
      </>}
    </section>
    {view === "placements" && <PlacementView library={advertisements} libraryReady={libraryReady} selected={selectedZonity}
      onSelect={setSelectedZonity} drafts={drafts} setDraft={(id, draft) => setDrafts(current => ({ ...current, [id]: draft }))} />}
    {editor && <AdvertisementDialog advertisement={advertisements.find(item => item.id === editor.id)} opener={editor.opener}
      canSave={libraryReady} onSaved={applyAdvertisement} onDismiss={() => setEditor(undefined)} onReload={library.retry} />}
    {deletion && <WorkspaceDialog title="Delete advertisement?" subtitle={deletion.advertisement.title}
      description="This removes the advertisement from every Zonity." opener={deletion.opener} fallbackFocus={newButton}
      busy={deleteAction.working} onDismiss={() => { setDeletion(undefined); deleteAction.clearFeedback(); }}
      actions={<button type="button" className="button button--primary" disabled={deleteAction.working} onClick={() => {
        void deleteAction.run(() => operatorClient.deleteAdvertisement(deletion.advertisement.id), () => {
          setDeletion(undefined);
          library.update(page => ({ ...page, advertisements: page.advertisements.filter(item => item.id !== deletion.advertisement.id) }));
          return library.invalidate([operatorResources.zonityAdvertisementLists]);
        }, "Advertisement deleted.");
      }}>Delete advertisement</button>}>
      <ActionFeedback {...deleteAction} />
    </WorkspaceDialog>}
  </section>;
}

function PlacementView({ library, libraryReady, selected, onSelect, drafts, setDraft }: {
  library: Advertisement[]; libraryReady: boolean; selected?: ZonityChoice; onSelect: (zone?: ZonityChoice) => void;
  drafts: Record<string, ZonityDraft | undefined>; setDraft: (id: string, draft?: ZonityDraft) => void;
}) {
  const [choosing, setChoosing] = useState(!selected);
  return <section className="workspace-section operator-advertisements__section" aria-label="Zonity placements">
    {choosing || !selected ? <>
      <p className="workspace-muted">Choose a Zonity to decide which ads appear on its dashboard and in what order.</p>
      <PlacementZonityPicker onSelect={zone => {
        onSelect(zone);
        setChoosing(false);
      }} onCancel={selected ? () => setChoosing(false) : undefined} />
    </> : <ZonityAdvertisements key={selected.id} zonity={selected} library={library} libraryReady={libraryReady}
      draft={drafts[selected.id]} setDraft={draft => setDraft(selected.id, draft)} onChangeZonity={() => setChoosing(true)} />}
  </section>;
}

function PlacementZonityPicker({ onSelect, onCancel }: { onSelect: (zone: ZonityChoice) => void; onCancel?: () => void }) {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const query = search.trim();
  useEffect(() => {
    if (query === term) return;
    const timer = window.setTimeout(() => setTerm(query), 250);
    return () => window.clearTimeout(timer);
  }, [query, term]);
  const zonities = useResource(signal => operatorClient.listZonityAdministrators(term, 0, signal),
    { key: [...operatorResources.advertisementZonities, term] });
  const pageAction = useAction();
  const pending = query !== term;
  const options = pending ? [] : [...(zonities.data?.zonities ?? [])].sort(compareZonityNames);
  const next = zonities.data?.next_offset;
  const disabled = pending || zonities.loading || zonities.refreshing || !!zonities.error;

  return <div className="workspace-resource operator-advertisements__picker">
    <form aria-label="Find a Zonity" onSubmit={event => {
      event.preventDefault();
      if (query === term) void zonities.retry();
      else setTerm(query);
    }}>
      <label className="workspace-field">Find a Zonity
        <input type="search" className="workspace-input" value={search} maxLength={120} autoFocus={!!onCancel}
          placeholder="Search by name" onChange={event => { setSearch(event.target.value); pageAction.clearFeedback(); }} />
      </label>
      <button type="submit" className="button button--secondary">Search</button>
    </form>
    <ResourceState {...zonities} loading={pending || zonities.loading} label="Zonities"
      empty={!pending && zonities.data && !options.length ? "No matching Zonities." : undefined} />
    {options.length > 0 && <ul className="zonity-choice-list operator-advertisements__zonity-results" aria-label="Matching Zonities">
      {options.map(zone => <li key={zone.id}><ZonityChoiceButton zone={zone} disabled={disabled} onSelect={() => onSelect(zone)} /></li>)}
    </ul>}
    {!pending && next !== undefined && !zonities.error && <MoreZonities disabled={pageAction.workingFor(term) || disabled} onClick={() => {
      void pageAction.run(() => operatorClient.listZonityAdministrators(term, next), page => {
        zonities.update(current => current.next_offset === next ? {
          ...page, zonities: [...new Map([...current.zonities, ...page.zonities].map(zone => [zone.id, zone])).values()],
          next_offset: page.next_offset !== undefined && page.next_offset > next ? page.next_offset : undefined
        } : current);
      }, "", undefined, term);
    }} />}
    {!pending && <ActionFeedback {...pageAction.feedbackFor(term)} working={pageAction.workingFor(term)} workingLabel="Loading more Zonities…" />}
    {onCancel && <div><button type="button" className="button button--secondary" onClick={onCancel}>Cancel change</button></div>}
  </div>;
}

function ZonityAdvertisements({ zonity, library, libraryReady, draft, setDraft, onChangeZonity }: {
  zonity: ZonityChoice; library: Advertisement[]; libraryReady: boolean; draft?: ZonityDraft; setDraft: (draft?: ZonityDraft) => void;
  onChangeZonity: () => void;
}) {
  const list = useResource(signal => operatorClient.listZonityAdvertisements(zonity.id, signal),
    { key: operatorResources.zonityAdvertisements(zonity.id) });
  const action = useAction();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const saved = list.data;
  const rows = draft?.rows ?? saved?.advertisements ?? [];
  const stale = !!draft && draft.version !== saved?.version;
  const disabled = !saved || !!list.error || list.refreshing || action.working || stale;
  const placed = new Set(rows.map(row => row.id));
  const byID = new Map(library.map(item => [item.id, item]));
  const available = library.filter(item => !placed.has(item.id));
  const enabledCount = rows.filter(row => row.assigned).length;
  const displayedRows = [...rows, ...available.map((item, index) => ({ ...item, sort_order: rows.length + index, assigned: false }))];
  function edit(next: ZonityAdvertisement[]) {
    if (!saved || disabled) return;
    setDraft({ version: saved.version, rows: next });
    action.clearFeedback();
  }

  function move(index: number, offset: number) {
    const next = [...rows];
    const target = index + offset;
    [next[index], next[target]] = [next[target], next[index]];
    edit(next);
  }

  function toggle(row: ZonityAdvertisement) {
    if (placed.has(row.id)) {
      edit(rows.map(item => item.id === row.id ? { ...item, assigned: !item.assigned } : item));
      return;
    }
    // Disabled placements retain their ordering until space is needed for a new ad.
    const retained = rows.length < zonityListLimit ? rows : rows.filter(item => item.assigned);
    if (libraryReady && retained.length < zonityListLimit) edit([...retained, { ...row, assigned: true }]);
  }

  return <section className="operator-advertisements__placement-list" aria-label={zonity.name + " dashboard advertisements"}>
    <header className="workspace-resource__heading">
      <h2 ref={heading} tabIndex={-1}>{zonity.name}</h2>
      <div className="workspace-actions">
        {draft && <StatusBadge status="unsaved-changes" tone="warning" />}
        <button type="button" className="button button--secondary" disabled={action.working} onClick={onChangeZonity}>Change Zonity</button>
      </div>
    </header>
    <ResourceState {...list} label="Zonity advertisements"
      empty={saved && libraryReady && !displayedRows.length ? "No advertisements in the library yet." : undefined} />
    {stale && <FeedbackMessage tone="error">This Zonity list changed. Load the saved list before editing again.</FeedbackMessage>}
    {enabledCount >= zonityListLimit && displayedRows.some(row => !row.assigned) &&
      <p className="workspace-muted">Disable an ad to enable another. A Zonity can show up to {zonityListLimit} ads.</p>}
    <div className="workspace-actions">
      <button className="button button--primary" type="button" disabled={disabled || !draft} onClick={() => {
        if (!draft || disabled) return;
        void action.run(() => operatorClient.replaceZonityAdvertisements(zonity.id, {
          version: draft.version,
          advertisements: draft.rows.map(row => ({ id: row.id, enabled: row.assigned }))
        }), result => {
          list.setData(result);
          setDraft(undefined);
        }, "Zonity advertisements saved.", list.retry);
      }}>Save Zonity list</button>
      {draft && <button type="button" className="button button--secondary" disabled={action.working} onClick={() => {
        setDraft(undefined);
        action.clearFeedback();
      }}>{stale ? "Use saved list" : "Discard list changes"}</button>}
    </div>
    <ActionFeedback {...action} temporarySuccess />
    {saved && <ol className="workspace-list operator-advertisements__placements">
      {displayedRows.map((row, index) => {
        const details = byID.get(row.id) ?? row;
        const isPlaced = placed.has(row.id);
        return <li key={row.id} className="workspace-resource workspace-row">
          <div className="operator-advertisements__placement-name">
            <strong className="workspace-row__title">{details.title}</strong>
            {!details.enabled ? <p className="workspace-resource__meta">Disabled in library</p> :
              !details.has_image ? <p className="workspace-resource__meta">Image needed</p> : null}
          </div>
          <div className="workspace-actions">
            {isPlaced && <><button className="button button--secondary workspace-icon-control" type="button" onClick={() => move(index, -1)}
              aria-label={"Move up " + details.title} title="Move up" disabled={disabled || index === 0}>
              <Icon name="arrow-left" className="operator-advertisements__up" />
            </button>
            <button className="button button--secondary workspace-icon-control" type="button" onClick={() => move(index, 1)}
              aria-label={"Move down " + details.title} title="Move down" disabled={disabled || index === rows.length - 1}>
              <Icon name="arrow-left" className="operator-advertisements__down" />
            </button></>}
            <ToggleSwitch name={`${details.title} in ${zonity.name}`} enabled={row.assigned}
              disabled={disabled || (!isPlaced && !libraryReady) || (!row.assigned && enabledCount >= zonityListLimit)}
              onChange={() => toggle(row)} />
          </div>
        </li>;
      })}
    </ol>}
  </section>;
}
