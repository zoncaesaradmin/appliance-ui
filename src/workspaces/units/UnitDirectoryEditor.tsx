import { useEffect, useId, useRef, useState } from "react";
import type { components } from "../../openapi-types";
import { requestWithSession } from "../../platform/api/session";
import { requestJSON, type RequestOptions } from "../../platform/api/transport";
import {
  ActionFeedback,
  ResourceState,
} from "../../platform/components/AsyncFeedback";
import { useAction, useResource } from "../../platform/useResource";
import "./unit-directory-editor.css";

type Directory = components["schemas"]["ZonityUnitDirectory"];
type Range = components["schemas"]["UnitNumberRange"];
type Rule = components["schemas"]["UnitGenerationRule"];
type Pair = components["schemas"]["UnitNamePair"];
type Premise = Directory["premises"][number];
type Unit = Premise["units"][number];
const pageSize = 100;
const sortNames = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});
const pairName = (pair: Pair) => `${pair.prefix}-${pair.suffix}`;
const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();
const singleRange = (value: string): Range => ({ from: value, to: value });
const activeUnitCount = (directory: Directory) => directory.premises.reduce(
  (count, premise) => count + premise.units.filter((unit) => !unit.retired).length, 0,
);

function parseRangeList(input: string, prefix: boolean): { ranges: Range[]; error?: string } {
  const text = input.trim();
  // Quoted codes preserve existing prefixes containing commas or quotes.
  const endpoint = '"(?:[^"]|"")*"|[^",-]+?';
  const entry = new RegExp(String.raw`\s*(${endpoint})\s*(?:-\s*(${endpoint})\s*)?(,|$)`, "y");
  const decode = (value: string) => value.startsWith('"')
    ? value.slice(1, -1).replaceAll('""', '"').trim()
    : value.trim();
  const invalid = (error: string) => ({ ranges: [], error });
  const ranges: Range[] = [];
  while (entry.lastIndex < text.length) {
    const match = entry.exec(text);
    if (!match || (match[3] && entry.lastIndex === text.length)) {
      return invalid("Enter comma-separated values or ranges with both endpoints.");
    }
    const from = decode(match[1]);
    const to = decode(match[2] ?? match[1]);
    if (prefix) {
      const valid = (value: string) => !!value && new TextEncoder().encode(value).length <= 64 && !/[-\p{Cc}]/u.test(value);
      if (!valid(from) || !valid(to)) return invalid("Enter valid prefix codes of up to 64 bytes.");
    } else {
      const valid = (value: string) => /^\d{1,32}$/.test(value) && !/^0+$/.test(value);
      if (!valid(from) || !valid(to)) return invalid("Suffixes must be positive numbers.");
      if (BigInt(from) > BigInt(to)) return invalid("A suffix range must start at or before its end.");
    }
    ranges.push({ from, to });
    if (ranges.length > 200) return invalid("Use at most 200 entries per field.");
  }
  return { ranges };
}

function formatRangeList(ranges: Range[]): string {
  const encode = (value: string) => /[",]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  return ranges.map(({ from, to }) => from === to ? encode(from) : `${encode(from)}-${encode(to)}`).join(", ");
}
function suffixName(value: string, format: Directory["suffix_format"]) {
  const text = value.trim();
  if (format === "numeric" && /^\d+$/.test(text))
    return text.replace(/^0+(?=\d)/, "").padStart(3, "0");
  return text;
}
function clean(directory: Directory): Directory {
  const {
    reports: _reports,
    preview: _preview,
    generate: _generate,
    ...body
  } = directory;
  return {
    ...body,
    premises: body.premises.map(({ id, code, label, units }) => ({
      id,
      code,
      label,
      units: units.map(({ id, portion, retired }) => ({
        id,
        portion,
        ...(retired ? { retired } : {}),
      })),
    })),
  };
}

function RangeField({
  label,
  value,
  hint,
  error,
  change,
}: {
  label: string;
  value: string;
  hint: string;
  error?: string;
  change: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="workspace-field">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        className="workspace-input"
        rows={2}
        value={value}
        aria-invalid={!!error}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
        onChange={(e) => change(e.target.value)}
      />
      <span id={`${id}-hint`} className="workspace-muted unit-range-hint">{hint}</span>
      {error && <span id={`${id}-error`} role="alert">{error}</span>}
    </div>
  );
}

function FloorRanges({ append, disabled }: { append: (ranges: Range[]) => void; disabled: boolean }) {
  const [start, setStart] = useState("1"),
    [end, setEnd] = useState("10"),
    [first, setFirst] = useState("1"),
    [last, setLast] = useState("4");
  const values = [start, end, first, last].map(Number);
  const [a, b, c, d] = values;
  const valid =
    [start, end, first, last].every((v) => /^\d+$/.test(v)) &&
    values.every(Number.isSafeInteger) &&
    a >= 0 &&
    b >= a &&
    b - a < 200 &&
    b <= 999999 &&
    c >= 1 &&
    d >= c &&
    d <= 99;
  return (
    <details>
      <summary>Repeat suffixes on floors</summary>
      <div className="workspace-form">
        <div className="workspace-actions">
          <label className="workspace-field">
            First floor
            <input
              className="workspace-input"
              inputMode="numeric"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label className="workspace-field">
            Last floor
            <input
              className="workspace-input"
              inputMode="numeric"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
        </div>
        <div className="workspace-actions">
          <label className="workspace-field">
            First unit on floor
            <input
              className="workspace-input"
              inputMode="numeric"
              value={first}
              onChange={(e) => setFirst(e.target.value)}
            />
          </label>
          <label className="workspace-field">
            Last unit on floor
            <input
              className="workspace-input"
              inputMode="numeric"
              value={last}
              onChange={(e) => setLast(e.target.value)}
            />
          </label>
        </div>
        <button
          type="button"
          className="button button--secondary"
          disabled={disabled || !valid}
          onClick={() =>
            append(
              Array.from({ length: b - a + 1 }, (_, i) => ({
                from: String((a + i) * 100 + c).padStart(3, "0"),
                to: String((a + i) * 100 + d).padStart(3, "0"),
              })),
            )
          }
        >
          Add floor ranges
        </button>
      </div>
    </details>
  );
}

export function UnitDirectoryEditor({
  zonity,
  audience,
}: {
  zonity: string;
  audience: "operator" | "office";
}) {
  const query = new URLSearchParams({ zonity_id: zonity });
  const request = (options: RequestOptions) =>
    audience === "operator"
      ? requestWithSession<Directory>(
          import.meta.env.VITE_CONTROL_PLANE_BASE_URL || "",
          `/api/v1/operator/providers/unit-directory?${query}`,
          options,
        )
      : requestJSON<Directory>(
          "",
          `/api/provider/v1/office/unit-directory?${query}`,
          { ...options, credentials: "same-origin" },
        );
  const resource = useResource((signal) => request({ signal }), {
    key: [
      audience === "office" ? "provider" : audience,
      "unit-directory",
      zonity,
    ],
  });
  const action = useAction();
  const [draft, setDraft] = useState<Directory>();
  const [prefixText, setPrefixText] = useState("");
  const [allPrefixes, setAllPrefixes] = useState(false);
  const [suffixText, setSuffixText] = useState("");
  const [search, setSearch] = useState("");
  const [newOnly, setNewOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [selectedRows, setSelectedRows] = useState<Set<string>>(() => new Set());
  const [lastRemoval, setLastRemoval] = useState<Pair[]>([]);
  const [generationOpen, setGenerationOpen] = useState(false);
  const [removedOpen, setRemovedOpen] = useState(false);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const generationHeading = useRef<HTMLHeadingElement>(null);
  const correctionInput = useRef<HTMLInputElement>(null);
  const focusDestination = useRef<"review" | "generation" | undefined>(undefined);
  const [prefixToEdit, setPrefixToEdit] = useState("");
  const [prefixCorrection, setPrefixCorrection] = useState("");
  const [prefixLabel, setPrefixLabel] = useState("");
  const [editing, setEditing] = useState<{
    prefix: string;
    suffix: string;
    value: string;
  }>();
  const [error, setError] = useState("");
  const saved = resource.data;
  const directory = draft ?? saved;
  const format =
    directory?.suffix_format ??
    (directory?.premises.some((p) =>
      p.units.some(
        (u) =>
          !/^\d{3,}$/.test(u.portion) ||
          suffixName(u.portion, "numeric") !== u.portion ||
          /^0+$/.test(u.portion),
      ),
    )
      ? "local"
      : "numeric");
  const layout = directory?.layout;
  const stale = !!draft && !!saved && draft.revision !== saved.revision;
  const showGeneration = generationOpen || !directory?.premises.length;
  useEffect(() => {
    const destination = showGeneration ? "generation" : "review";
    if (focusDestination.current === destination) {
      focusDestination.current = undefined;
      (showGeneration ? generationHeading : reviewHeading).current?.focus();
    }
  }, [showGeneration]);
  useEffect(() => {
    if (editing) correctionInput.current?.focus();
  }, [editing?.prefix, editing?.suffix]);
  useEffect(() => {
    setSelectedRows(new Set());
    setEditing(undefined);
    setLastRemoval([]);
    setNewOnly(false);
  }, [saved?.revision]);
  function openGeneration() {
    focusDestination.current = "generation";
    setError("");
    action.clearFeedback();
    setGenerationOpen(true);
  }
  function openReview() {
    focusDestination.current = "review";
    setGenerationOpen(false);
  }
  function resetRanges() {
    setAllPrefixes(false);
    setPrefixText("");
    setSuffixText(layout === "plotted" ? "001" : "");
  }
  useEffect(resetRanges, [layout]);
  function change(next: Directory) {
    setDraft({ ...next, suffix_format: next.suffix_format ?? format });
    setError("");
    setSelectedRows(new Set());
    setEditing(undefined);
    setLastRemoval([]);
  }
  function generate() {
    if (!directory || !layout || stale || !canGenerate) return;
    const before = activeUnitCount(directory);
    const added = (preview: Directory) => activeUnitCount(preview) - before;
    const rule: Rule = {
      prefix_ranges: parsedPrefixes.ranges,
      all_prefixes: allPrefixes,
      suffix_ranges: parsedSuffixes.ranges,
    };
    void action.run(
      () =>
        request({
          method: "PATCH",
          body: {
            ...clean(directory),
            suffix_format: format,
            preview: true,
            generate: rule,
          },
        }),
      (preview) => {
        if (added(preview) === 0) return;
        setDraft(preview);
        resetRanges();
        setNewOnly(!!saved?.revision);
        setPage(0);
        setSearch("");
        setSelectedRows(new Set());
        setLastRemoval([]);
        setEditing(undefined);
        openReview();
      },
      (preview) => added(preview) === 0
        ? "No new units in these ranges. Existing and removed units were skipped."
        : `${added(preview)} new ${added(preview) === 1 ? "unit" : "units"} added to the draft.`,
      resource.retry,
    );
  }
  function reuse(rule: Rule) {
    const prefixes = [
      ...(rule.prefixes || []).map(singleRange),
      ...(rule.prefix_ranges || []).map(({ text = "", from, to }) => ({
        from: text + from,
        to: text + to,
      })),
    ];
    setPrefixText(formatRangeList(prefixes));
    setAllPrefixes(!!rule.all_prefixes);
    const suffixes = [
      ...(rule.suffix_ranges || []),
      ...(rule.suffixes || []).map(singleRange),
    ];
    setSuffixText(formatRangeList(suffixes));
  }
  function exclude(prefix: string, suffix: string, exclusions: Pair[]) {
    if (
      !exclusions.some(
        (item) => same(item.prefix, prefix) && same(item.suffix, suffix),
      )
    )
      exclusions.push({ prefix, suffix });
  }
  function remove(names: Set<string>) {
    if (!directory || stale || action.working) return;
    const exclusions = [...(directory.excluded || [])];
    const excludedNames = new Set(exclusions.map((pair) => pairName(pair).toUpperCase()));
    const removed: Pair[] = [];
    const premises = directory.premises.map((p) => ({
      ...p,
      units: p.units.flatMap((u) => {
        const pair = { prefix: p.code, suffix: u.portion };
        const name = pairName(pair);
        if (u.retired || !names.has(name)) return [u];
        removed.push(pair);
        if (u.id) return [{ ...u, retired: true }];
        if (!excludedNames.has(name.toUpperCase())) {
          exclusions.push(pair);
          excludedNames.add(name.toUpperCase());
        }
        return [];
      }),
    }));
    if (!removed.length) return;
    change({ ...directory, premises, excluded: exclusions });
    setLastRemoval(removed);
  }
  function restoreMany(pairs: Pair[]) {
    if (!directory || stale || action.working) return;
    const byPrefix = new Map<string, Map<string, string>>();
    for (const { prefix, suffix } of pairs) {
      const key = prefix.toUpperCase();
      if (!byPrefix.has(key)) byPrefix.set(key, new Map());
      byPrefix.get(key)!.set(suffix.toUpperCase(), suffix);
    }
    const premises = directory.premises.map((p) => {
      const targets = byPrefix.get(p.code.toUpperCase());
      if (!targets) return p;
      const remaining = new Map(targets);
      const units = p.units.map((u) => {
        if (!remaining.delete(u.portion.toUpperCase())) return u;
        return { ...u, retired: false };
      });
      for (const suffix of remaining.values()) units.push({ portion: suffix });
      return { ...p, units };
    });
    change({
      ...directory,
      premises,
      excluded_prefixes: directory.excluded_prefixes?.filter(
        (prefix) => !byPrefix.has(prefix.toUpperCase()),
      ),
      excluded: (directory.excluded || []).filter(
        (e) => !byPrefix.get(e.prefix.toUpperCase())?.has(e.suffix.toUpperCase()),
      ),
    });
  }
  function restore(prefix: string, suffix: string) {
    restoreMany([{ prefix, suffix }]);
  }
  function correctSuffix() {
    if (!directory || !editing) return;
    const value = suffixName(editing.value, format);
    if (
      !value ||
      value.includes("-") ||
      (format === "numeric" && (!/^\d+$/.test(value) || /^0+$/.test(value)))
    ) {
      setError("Enter a valid unit suffix.");
      return;
    }
    const premise = directory.premises.find((p) => p.code === editing.prefix);
    if (
      premise?.units.some(
        (u) => !same(u.portion, editing.suffix) && same(u.portion, value),
      )
    ) {
      setError("That unit already exists.");
      return;
    }
    const exclusions = [...(directory.excluded || [])].filter(
      (e) => !(same(e.prefix, editing.prefix) && same(e.suffix, value)),
    );
    if (!same(suffixName(editing.suffix, format), value))
      exclude(editing.prefix, editing.suffix, exclusions);
    change({
      ...directory,
      excluded: exclusions,
      premises: directory.premises.map((p) =>
        p.code === editing.prefix
          ? {
              ...p,
              units: p.units.map((u) =>
                u.portion === editing.suffix
                  ? { ...u, portion: value, name: undefined }
                  : u,
              ),
            }
          : p,
      ),
    });
    setEditing(undefined);
  }
  function correctPrefix() {
    if (!directory) return;
    const value = prefixCorrection.trim();
    if (
      !value ||
      value.includes("-") ||
      directory.premises.some(
        (p) => !same(p.code, prefixToEdit) && same(p.code, value),
      )
    ) {
      setError("Enter a unique unit prefix.");
      return;
    }
    const excludedPrefixes = (directory.excluded_prefixes || []).filter(
      (p) => !same(p, value),
    );
    if (
      !same(prefixToEdit, value) &&
      !excludedPrefixes.some((p) => same(p, prefixToEdit))
    )
      excludedPrefixes.push(prefixToEdit);
    change({
      ...directory,
      excluded_prefixes: excludedPrefixes,
      premises: directory.premises.map((p) =>
        same(p.code, prefixToEdit)
          ? { ...p, code: value, label: prefixLabel.trim() || undefined }
          : p,
      ),
      excluded: directory.excluded?.map((e) =>
        same(e.prefix, prefixToEdit) ? { ...e, prefix: value } : e,
      ),
    });
    setPrefixToEdit("");
    setPrefixCorrection("");
  }
  function removePrefix() {
    if (!directory || !prefixToEdit) return;
    const excluded = [...(directory.excluded_prefixes || [])];
    if (!excluded.some((p) => same(p, prefixToEdit)))
      excluded.push(prefixToEdit);
    change({
      ...directory,
      excluded_prefixes: excluded,
      excluded: directory.excluded?.filter(
        (e) => !same(e.prefix, prefixToEdit),
      ),
      premises: directory.premises.flatMap((p) =>
        !same(p.code, prefixToEdit)
          ? [p]
          : p.id
            ? [
                {
                  ...p,
                  units: p.units
                    .filter((u) => !!u.id)
                    .map((u) => ({ ...u, retired: true })),
                },
              ]
            : [],
      ),
    });
    setPrefixToEdit("");
    setPrefixCorrection("");
  }
  function restorePrefix(prefix: string) {
    if (!directory) return;
    change({
      ...directory,
      excluded_prefixes: directory.excluded_prefixes?.filter(
        (p) => !same(p, prefix),
      ),
      premises: directory.premises.some((p) => same(p.code, prefix))
        ? directory.premises
        : [...directory.premises, { code: prefix, units: [] }],
    });
  }
  function publish() {
    if (!draft || stale) return;
    void action.run(
      () => request({ method: "PATCH", body: clean(draft) }),
      (published) => {
        resource.setData(published);
        setDraft(undefined);
        setNewOnly(false);
        resetRanges();
        setSelectedRows(new Set());
        setLastRemoval([]);
        setEditing(undefined);
      },
      "Units published.",
      resource.retry,
    );
  }
  const rows = (directory?.premises || [])
    .flatMap((p) =>
      p.units.map((u) => ({
        prefix: p.code,
        unit: u,
        name: `${p.code}-${u.portion}`,
      })),
    )
    .sort((a, b) => sortNames.compare(a.name, b.name));
  const activeRows = rows.filter((row) => !row.unit.retired);
  const activeCount = activeRows.length;
  const isExtension = !!draft && !!saved?.revision;
  const newCount = isExtension ? activeRows.filter((row) => !row.unit.id).length : 0;
  const showingNew = isExtension && newOnly;
  const filtered = activeRows.filter(
    (row) => (!showingNew || !row.unit.id) && row.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const selected = activeRows.filter((row) => selectedRows.has(row.name));
  const selectedCount = selected.length;
  const matchingSelected = filtered.filter((row) => selectedRows.has(row.name)).length;
  const allMatching = filtered.length > 0 && matchingSelected === filtered.length;
  function clearSelection() {
    setSelectedRows(new Set());
    setEditing(undefined);
    setError("");
  }
  function selectMatching(checked: boolean) {
    setEditing(undefined);
    setError("");
    setSelectedRows((current) => {
      const next = new Set(current);
      for (const row of filtered) {
        if (checked) next.add(row.name);
        else next.delete(row.name);
      }
      return next;
    });
  }
  const removedPairs = rows.filter((row) => row.unit.retired).map((row) => ({
    prefix: row.prefix, suffix: row.unit.portion,
  }));
  const removedNames = new Set(removedPairs.map((pair) => pairName(pair).toUpperCase()));
  for (const pair of directory?.excluded || []) {
    if (!removedNames.has(pairName(pair).toUpperCase())) {
      removedPairs.push(pair);
      removedNames.add(pairName(pair).toUpperCase());
    }
  }
  removedPairs.sort((a, b) => sortNames.compare(pairName(a), pairName(b)));
  const canPublish = !!draft && !stale && !action.working &&
    !!directory?.premises.length && !resource.error && !selectedCount && !editing;
  function discardDraft() {
    setDraft(undefined);
    setGenerationOpen(false);
    setNewOnly(false);
    resetRanges();
    setSelectedRows(new Set());
    setLastRemoval([]);
    setEditing(undefined);
    setError("");
    setSearch("");
    setPage(0);
  }
  const reusableRules = (directory?.rules || []).filter((rule) =>
    (rule.suffixes || []).every((suffix) => /^\d+$/.test(suffix) && !/^0+$/.test(suffix)) &&
    (rule.prefixes?.length || 0) + (rule.prefix_ranges?.length || 0) <= 200 &&
    (rule.suffixes?.length || 0) + (rule.suffix_ranges?.length || 0) <= 200,
  );
  const parsedPrefixes = parseRangeList(prefixText, true);
  const parsedSuffixes = parseRangeList(suffixText, false);
  const canGenerate = !parsedPrefixes.error && !parsedSuffixes.error &&
    (allPrefixes || parsedPrefixes.ranges.length > 0) && parsedSuffixes.ranges.length > 0;
  const currentPage = Math.min(
    page,
    Math.max(0, Math.ceil(filtered.length / pageSize) - 1),
  );
  return (
    <section
      className="workspace-section workspace-resource"
      aria-label="Units"
    >
      <h2>Unit numbering</h2>
      <ResourceState {...resource} label="unit directory" />
      {directory && (
        <div className="workspace-section unit-directory-workspace">
          {showGeneration && directory.revision === 0 && (
            <label className="workspace-field workspace-form-width">
              Layout
              <select
                className="workspace-input"
                value={layout}
                onChange={(e) =>
                  change({
                    ...directory,
                    layout: e.target.value as Directory["layout"],
                  })
                }
              >
                <option value="">Choose apartment or plotted layout</option>
                <option value="apartment">Apartment</option>
                <option value="plotted">Plotted</option>
              </select>
            </label>
          )}
          {layout && showGeneration && (
            <fieldset
              className="workspace-form"
              disabled={action.working || stale}
            >
              <h3 ref={generationHeading} tabIndex={-1}>{directory.premises.length ? "Add more units" : "Generate units"}</h3>
              <span className="workspace-muted">Use commas between entries and hyphens for inclusive ranges. Single values also work.</span>
              {!!directory.premises.length && (
                <span className="workspace-muted">Use existing prefix spelling, including leading zeroes. Existing and removed units are skipped automatically.</span>
              )}
              {directory.premises.length > 0 && (
                <label className="workspace-choice">
                  <input
                    type="checkbox"
                    checked={allPrefixes}
                    onChange={(e) => setAllPrefixes(e.target.checked)}
                  />
                  Apply to all existing prefixes ({directory.premises.length})
                </label>
              )}
              <RangeField
                label="Prefix ranges"
                value={prefixText}
                hint={layout === "plotted" ? "For example, 001-400, 501-550, 575." : "For example, A-C, T1-T8, SB."}
                error={parsedPrefixes.error}
                change={setPrefixText}
              />
              <RangeField
                label="Suffix ranges"
                value={suffixText}
                hint="For example, 001, 101-104, 901-904, 1001-1004. Suffixes use at least three digits."
                error={parsedSuffixes.error}
                change={setSuffixText}
              />
              {layout === "apartment" && (
                <FloorRanges
                  disabled={!!parsedSuffixes.error}
                  append={(ranges) => {
                    if (parsedSuffixes.error) return;
                    const next = [...parsedSuffixes.ranges, ...ranges];
                    if (next.length > 200) {
                      setError("Use at most 200 suffix ranges per generation.");
                      return;
                    }
                    setSuffixText(formatRangeList(next));
                    setError("");
                  }}
                />
              )}
              {!!reusableRules.length && (
                <details>
                  <summary>Saved generation settings</summary>
                  {reusableRules.map((rule, index) => (
                    <button
                      key={index}
                      type="button"
                      className="button button--secondary"
                      onClick={() => reuse(rule)}
                    >
                      Reuse range {index + 1}
                    </button>
                  ))}
                </details>
              )}
              <div className="workspace-actions">
                <button type="button" className="button button--primary" onClick={generate} disabled={!canGenerate}>
                  Generate preview
                </button>
                {!!directory.premises.length && (
                  <button type="button" className="button button--secondary" onClick={openReview}>
                    Review unit list
                  </button>
                )}
              </div>
            </fieldset>
          )}
          {layout && !showGeneration && directory.premises.length > 0 && (
            <section className="workspace-section unit-review" aria-label="Review unit list">
              <div className="workspace-resource__heading">
                <div>
                  <h3 ref={reviewHeading} tabIndex={-1}>Review unit list</h3>
                  <p className="workspace-muted">
                    {directory.premises.length} {directory.premises.length === 1 ? "prefix" : "prefixes"} ·{" "}
                    {activeCount} active {activeCount === 1 ? "unit" : "units"}
                    {isExtension && ` · ${newCount} new`}
                    {!!removedPairs.length && ` · ${removedPairs.length} removed`}
                  </p>
                </div>
                <button type="button" className={`button ${draft ? "button--secondary" : "button--primary"}`} disabled={action.working || stale} onClick={openGeneration}>
                  Add more units
                </button>
              </div>
              <label className="workspace-field workspace-form-width">
                Search unit names
                <input className="workspace-input" value={search} onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }} />
              </label>
              {isExtension && (newCount > 0 || showingNew) && (
                <label className="workspace-choice">
                  <input
                    className="workspace-choice__input"
                    type="checkbox"
                    checked={showingNew}
                    onChange={(e) => { setNewOnly(e.target.checked); setPage(0); }}
                  />
                  Show new units only ({newCount})
                </label>
              )}
              <div className="unit-review-toolbar">
                <label className="workspace-choice">
                  <input
                    className="workspace-choice__input"
                    type="checkbox"
                    checked={allMatching}
                    ref={(input) => { if (input) input.indeterminate = matchingSelected > 0 && !allMatching; }}
                    disabled={action.working || stale || !filtered.length}
                    onChange={(e) => selectMatching(e.target.checked)}
                  />
                  Select all {search.trim() ? "matching units" : showingNew ? "new units" : "units"} ({filtered.length})
                </label>
                <div className="workspace-actions">
                  <span role="status">{selectedCount} selected</span>
                </div>
              </div>
              {editing && (
                <div className="workspace-resource workspace-form">
                  <h3>Correct {editing.prefix}-{editing.suffix}</h3>
                  <label className="workspace-field">Unit suffix
                    <input ref={correctionInput} className="workspace-input" value={editing.value} maxLength={32}
                      onChange={(e) => setEditing({ ...editing, value: e.target.value })} />
                  </label>
                  {error && <p role="alert">{error}</p>}
                  <div className="workspace-actions">
                    <button type="button" className="button button--primary" disabled={action.working || stale}
                      onClick={correctSuffix}>Apply correction</button>
                    <button type="button" className="button button--secondary" onClick={() => { setEditing(undefined); setError(""); }}>Cancel</button>
                  </div>
                </div>
              )}
              {filtered.length ? (
                <ul className="unit-review-grid" aria-label="Unit names">
                  {filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(({ unit, name }) => (
                    <li key={unit.id || name}>
                      <label className="workspace-choice unit-review-choice">
                        <input
                          className="workspace-choice__input"
                          type="checkbox"
                          aria-label={`Select ${name}`}
                          disabled={action.working || stale}
                          checked={selectedRows.has(name)}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setSelectedRows((current) => {
                              const next = new Set(current);
                              if (checked) next.add(name);
                              else next.delete(name);
                              return next;
                            });
                            setEditing(undefined);
                          }}
                        />
                        <strong>{name}</strong>
                      </label>
                    </li>
                  ))}
                </ul>
              ) : <p>{search.trim() ? "No matching unit names." : showingNew ? "No new units remain." : "No active units remain."}</p>}
              {filtered.length > pageSize && (
                <nav className="workspace-actions" aria-label="Unit list pages">
                  <button type="button" className="button button--secondary" disabled={currentPage === 0}
                    onClick={() => setPage(currentPage - 1)}>Previous</button>
                  <span>{currentPage * pageSize + 1}–{Math.min((currentPage + 1) * pageSize, filtered.length)} of {filtered.length}</span>
                  <button type="button" className="button button--secondary" disabled={(currentPage + 1) * pageSize >= filtered.length}
                    onClick={() => setPage(currentPage + 1)}>Next</button>
                </nav>
              )}
              {!!removedPairs.length && (
                <details onToggle={(event) => setRemovedOpen(event.currentTarget.open)}>
                  <summary>Removed units ({removedPairs.length})</summary>
                  {removedOpen && <ul className="unit-review-grid">
                    {removedPairs.map((pair) => (
                      <li key={pairName(pair)}>
                        <button type="button" className="button button--secondary unit-review-restore"
                          disabled={action.working || stale} onClick={() => restore(pair.prefix, pair.suffix)}>
                          Restore {pairName(pair)}
                        </button>
                      </li>
                    ))}
                  </ul>}
                </details>
              )}
              {directory.premises.length > 0 && (
                <details>
                  <summary>
                    Review prefixes ({directory.premises.length})
                  </summary>
                  <fieldset className="workspace-form" disabled={action.working || stale}>
                    <label className="workspace-field">
                      Prefix to correct
                      <select
                        className="workspace-input"
                        value={prefixToEdit}
                        onChange={(e) => {
                          setPrefixToEdit(e.target.value);
                          setPrefixCorrection(e.target.value);
                          setPrefixLabel(
                            directory.premises.find(
                              (p) => p.code === e.target.value,
                            )?.label || "",
                          );
                        }}
                      >
                        <option value="">Choose prefix</option>
                        {directory.premises.map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.code}
                          </option>
                        ))}
                      </select>
                    </label>
                    {prefixToEdit && (
                      <>
                        <label className="workspace-field">
                          Corrected unit prefix
                          <input
                            className="workspace-input"
                            value={prefixCorrection}
                            maxLength={64}
                            onChange={(e) =>
                              setPrefixCorrection(e.target.value)
                            }
                          />
                        </label>
                        <label className="workspace-field">
                          Local building or plot name (optional)
                          <input
                            className="workspace-input"
                            value={prefixLabel}
                            maxLength={100}
                            onChange={(e) => setPrefixLabel(e.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className="button button--secondary"
                          onClick={correctPrefix}
                        >
                          Apply prefix correction
                        </button>
                        <button
                          type="button"
                          className="button button--secondary"
                          onClick={removePrefix}
                        >
                          Remove prefix {prefixToEdit}
                        </button>
                      </>
                    )}
                  </fieldset>
                </details>
              )}
              {Boolean(directory.excluded_prefixes?.length) && (
                <details>
                  <summary>
                    Excluded prefixes ({directory.excluded_prefixes?.length})
                  </summary>
                  {directory.excluded_prefixes?.map((prefix) => (
                    <button
                      type="button"
                      className="button button--secondary"
                      key={prefix}
                      disabled={action.working || stale}
                      onClick={() => restorePrefix(prefix)}
                    >
                      Restore prefix {prefix}
                    </button>
                  ))}
                </details>
              )}
            </section>
          )}
          {Boolean(directory.reports?.length) && (
            <section className="workspace-resource">
              <h3>Reported missing units</h3>
              {directory.reports?.map((report) => (
                <div className="workspace-actions" key={report.id}>
                  <strong>{report.name}</strong>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={rows.some(
                      (r) => same(r.name, report.name) && !r.unit.retired,
                    )}
                    onClick={() => restore(report.prefix, report.suffix)}
                  >
                    Add {report.name} to draft
                  </button>
                </div>
              ))}
            </section>
          )}
          {error && !editing && <p role="alert">{error}</p>}
          {layout && !showGeneration && (draft || selectedCount > 0) && (
            <div className="unit-review-publish workspace-actions" role="group" aria-label="Unit list actions">
              {selectedCount > 0 ? (
                <>
                  <button type="button" className="button button--primary" disabled={action.working || stale}
                    onClick={() => remove(new Set(selected.map((row) => row.name)))}>
                    Remove selected ({selectedCount})
                  </button>
                  {selectedCount === 1 && (
                    <button type="button" className="button button--secondary" disabled={action.working || stale}
                      onClick={() => {
                        const row = selected[0];
                        setEditing({ prefix: row.prefix, suffix: row.unit.portion, value: row.unit.portion });
                      }}>Edit selected unit</button>
                  )}
                  <button type="button" className="button button--secondary" onClick={clearSelection}>Clear selection</button>
                </>
              ) : (
                <>
                  <span>{activeCount} units to publish</span>
                  {!!lastRemoval.length && (
                    <button type="button" className="button button--secondary" disabled={action.working || stale}
                      onClick={() => restoreMany(lastRemoval)}>Undo removal ({lastRemoval.length})</button>
                  )}
                </>
              )}
              {draft && (
                <button type="button" className="button button--primary" disabled={!canPublish} onClick={publish}>
                  Publish units
                </button>
              )}
              {draft && !selectedCount && (
                <button type="button" className="button button--secondary" disabled={action.working}
                  onClick={discardDraft}>Discard draft</button>
              )}
            </div>
          )}
          {showGeneration && draft && (
            <div className="workspace-actions">
              <button type="button" className="button button--secondary" disabled={action.working} onClick={discardDraft}>
                Discard draft
              </button>
            </div>
          )}
          {stale && (
            <p role="alert">
              The directory changed while you were editing. Discard the draft
              and review the published list.
            </p>
          )}
          <ActionFeedback
            {...action}
            workingLabel="Updating units…"
            temporarySuccess
          />
        </div>
      )}
    </section>
  );
}
