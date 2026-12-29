import { useEffect, useState } from "react";
import type { components } from "../../openapi-types";
import { requestWithSession } from "../../platform/api/session";
import { requestJSON, type RequestOptions } from "../../platform/api/transport";
import {
  ActionFeedback,
  ResourceState,
} from "../../platform/components/AsyncFeedback";
import { useAction, useResource } from "../../platform/useResource";

type Directory = components["schemas"]["ZonityUnitDirectory"];
type Range = components["schemas"]["UnitNumberRange"];
type Rule = components["schemas"]["UnitGenerationRule"];
type Pair = components["schemas"]["UnitNamePair"];
type Premise = Directory["premises"][number];
type Unit = Premise["units"][number];
const pageSize = 40;
const blankRange: Range = { from: "", to: "" };
const sortNames = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});
const pairName = (pair: Pair) => `${pair.prefix}-${pair.suffix}`;
const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();
const codes = (value: string) =>
  value
    .split(/[,\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);
const enteredRanges = (ranges: Range[]) =>
  ranges
    .filter((r) => r.from.trim() || r.to.trim() || r.text?.trim())
    .map((r) => ({ ...r, from: r.from.trim(), to: r.to.trim() }));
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

function RangeEditor({
  title,
  ranges,
  prefix,
  change,
}: {
  title: string;
  ranges: Range[];
  prefix?: boolean;
  change: (ranges: Range[]) => void;
}) {
  function update(index: number, patch: Partial<Range>) {
    change(
      ranges.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }
  return (
    <fieldset className="workspace-form">
      <legend>{title}</legend>
      {ranges.map((range, index) => (
        <div className="workspace-resource workspace-form" key={index}>
          {prefix && (
            <label className="workspace-field">
              Text before number (optional)
              <input
                className="workspace-input"
                value={range.text || ""}
                maxLength={64}
                placeholder="T"
                onChange={(e) => update(index, { text: e.target.value })}
              />
            </label>
          )}
          <div className="workspace-actions">
            <label className="workspace-field">
              From
              <input
                className="workspace-input"
                inputMode="numeric"
                maxLength={32}
                value={range.from}
                onChange={(e) => update(index, { from: e.target.value })}
              />
            </label>
            <label className="workspace-field">
              To
              <input
                className="workspace-input"
                inputMode="numeric"
                maxLength={32}
                value={range.to}
                onChange={(e) => update(index, { to: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => change(ranges.filter((_, i) => i !== index))}
            >
              Remove range
            </button>
          </div>
        </div>
      ))}
      <button
        type="button"
        className="button button--secondary"
        disabled={ranges.length >= 200}
        onClick={() => change([...ranges, { ...blankRange }])}
      >
        Add {prefix ? "prefix" : "suffix"} range
      </button>
    </fieldset>
  );
}

function FloorRanges({ append }: { append: (ranges: Range[]) => void }) {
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
          disabled={!valid}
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
  const [prefixInput, setPrefixInput] = useState("");
  const [prefixRanges, setPrefixRanges] = useState<Range[]>([]);
  const [allPrefixes, setAllPrefixes] = useState(false);
  const [suffixRanges, setSuffixRanges] = useState<Range[]>([]);
  const [suffixInput, setSuffixInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [showInactive, setShowInactive] = useState(false);
  const [selectedRows, setSelectedRows] = useState<string[]>([]);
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
  useEffect(() => {
    if (layout === "plotted") {
      setPrefixRanges([{ ...blankRange }]);
      setSuffixRanges([{ from: "001", to: "001" }]);
    } else if (layout === "apartment") {
      setPrefixRanges([]);
      setSuffixRanges([{ ...blankRange }]);
    }
  }, [layout]);
  function change(next: Directory) {
    setDraft({ ...next, suffix_format: next.suffix_format ?? format });
    setError("");
  }
  function generate() {
    if (!directory || !layout || stale) return;
    const rule: Rule = {
      prefixes: codes(prefixInput),
      prefix_ranges: enteredRanges(prefixRanges),
      all_prefixes: allPrefixes,
      suffix_ranges: enteredRanges(suffixRanges),
      suffixes: codes(suffixInput),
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
        setDraft(preview);
        setPage(0);
        setSearch("");
        setSelectedRows([]);
      },
      "Unit preview generated.",
      resource.retry,
    );
  }
  function reuse(rule: Rule) {
    setPrefixInput(rule.prefixes?.join(", ") || "");
    setPrefixRanges(rule.prefix_ranges || []);
    setAllPrefixes(!!rule.all_prefixes);
    setSuffixRanges(rule.suffix_ranges || []);
    setSuffixInput(rule.suffixes?.join(", ") || "");
  }
  function exclude(prefix: string, suffix: string, exclusions: Pair[]) {
    if (
      !exclusions.some(
        (item) => same(item.prefix, prefix) && same(item.suffix, suffix),
      )
    )
      exclusions.push({ prefix, suffix });
  }
  function remove(names: string[]) {
    if (!directory) return;
    const exclusions = [...(directory.excluded || [])];
    const premises = directory.premises.map((p) => ({
      ...p,
      units: p.units.flatMap((u) => {
        if (!names.includes(pairName({ prefix: p.code, suffix: u.portion })))
          return [u];
        if (u.id) return [{ ...u, retired: true }];
        exclude(p.code, u.portion, exclusions);
        return [];
      }),
    }));
    change({ ...directory, premises, excluded: exclusions });
    setSelectedRows([]);
  }
  function restore(prefix: string, suffix: string) {
    if (!directory) return;
    const premises = directory.premises.map((p) => {
      if (!same(p.code, prefix)) return p;
      const exists = p.units.some((u) => same(u.portion, suffix));
      return {
        ...p,
        units: exists
          ? p.units.map((u) =>
              same(u.portion, suffix) ? { ...u, retired: false } : u,
            )
          : [...p.units, { portion: suffix }],
      };
    });
    change({
      ...directory,
      premises,
      excluded_prefixes: directory.excluded_prefixes?.filter(
        (item) => !same(item, prefix),
      ),
      excluded: (directory.excluded || []).filter(
        (e) => !(same(e.prefix, prefix) && same(e.suffix, suffix)),
      ),
    });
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
        setSelectedRows([]);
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
  const activeCount = rows.filter((r) => !r.unit.retired).length;
  const filtered = rows.filter(
    (r) =>
      (showInactive || !r.unit.retired) &&
      r.name.toLowerCase().includes(search.toLowerCase()),
  );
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
        <div className="workspace-form">
          {directory.revision === 0 && (
            <label className="workspace-field">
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
          {layout && (
            <fieldset
              className="workspace-form"
              disabled={action.working || stale}
            >
              <label className="workspace-field">
                Suffix format
                <select
                  className="workspace-input"
                  value={format}
                  onChange={(e) =>
                    change({
                      ...directory,
                      suffix_format: e.target
                        .value as Directory["suffix_format"],
                    })
                  }
                >
                  <option value="numeric">Numeric (001, 101, 1001)</option>
                  <option value="local">Local identifiers (03A, G02)</option>
                </select>
              </label>
              <h3>Unit prefixes</h3>
              <p>
                {layout === "plotted"
                  ? "Enter plot numbers such as 295, or generate plot ranges."
                  : "Enter building, tower or block codes such as A, B or T12A."}
              </p>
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
              <label className="workspace-field">
                Individual prefixes
                <input
                  className="workspace-input"
                  placeholder={layout === "plotted" ? "295, 296" : "A, B, SB"}
                  value={prefixInput}
                  onChange={(e) => setPrefixInput(e.target.value)}
                />
              </label>
              {layout === "apartment" && directory.premises.length === 0 && (
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => setPrefixInput("SB")}
                >
                  Use single building (SB)
                </button>
              )}
              <RangeEditor
                title="Prefix ranges"
                ranges={prefixRanges}
                prefix
                change={setPrefixRanges}
              />
              {directory.premises.length > 0 && (
                <details>
                  <summary>
                    Review prefixes ({directory.premises.length})
                  </summary>
                  <div className="workspace-form">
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
                  </div>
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
                      onClick={() => restorePrefix(prefix)}
                    >
                      Restore prefix {prefix}
                    </button>
                  ))}
                </details>
              )}
              <h3>Unit suffixes</h3>
              <RangeEditor
                title="Suffix ranges (inclusive)"
                ranges={suffixRanges}
                change={setSuffixRanges}
              />
              {layout === "apartment" && (
                <FloorRanges
                  append={(ranges) => {
                    const next = [...enteredRanges(suffixRanges), ...ranges];
                    if (next.length > 200) {
                      setError("Use at most 200 suffix ranges per generation.");
                      return;
                    }
                    setSuffixRanges(next);
                  }}
                />
              )}
              <label className="workspace-field">
                Individual suffixes
                <input
                  className="workspace-input"
                  value={suffixInput}
                  placeholder={format === "numeric" ? "101, 207" : "G02, 03A"}
                  onChange={(e) => setSuffixInput(e.target.value)}
                />
              </label>
              {Boolean(directory.rules?.length) && (
                <details>
                  <summary>Saved generation settings</summary>
                  {directory.rules?.map((rule, index) => (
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
              <button
                type="button"
                className="button button--primary"
                onClick={generate}
                disabled={
                  !allPrefixes &&
                  !codes(prefixInput).length &&
                  !enteredRanges(prefixRanges).length
                }
              >
                Generate preview
              </button>
            </fieldset>
          )}
          {layout && directory.premises.length > 0 && (
            <section className="workspace-section workspace-resource">
              <h3>Review unit list</h3>
              <p>
                {directory.premises.length}{" "}
                {directory.premises.length === 1 ? "prefix" : "prefixes"} ·{" "}
                {activeCount} active {activeCount === 1 ? "unit" : "units"} ·{" "}
                {rows.length - activeCount} retired ·{" "}
                {directory.excluded?.length || 0} excluded
              </p>
              {draft && (
                <p>
                  {rows.filter((r) => !r.unit.id && !r.unit.retired).length} new
                  units in draft
                </p>
              )}
              <label className="workspace-field">
                Search unit names
                <input
                  className="workspace-input"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
              <label className="workspace-choice">
                <input
                  type="checkbox"
                  checked={showInactive}
                  onChange={(e) => {
                    setShowInactive(e.target.checked);
                    setPage(0);
                  }}
                />
                Show retired units
              </label>
              {selectedRows.length > 0 && (
                <button
                  type="button"
                  className="button button--secondary"
                  disabled={action.working}
                  onClick={() => remove(selectedRows)}
                >
                  Remove selected ({selectedRows.length})
                </button>
              )}
              <ul className="workspace-list">
                {filtered
                  .slice(currentPage * pageSize, (currentPage + 1) * pageSize)
                  .map(({ prefix, unit, name }) => (
                    <li className="workspace-actions" key={unit.id || name}>
                      {!unit.retired ? (
                        <label className="workspace-choice">
                          <input
                            type="checkbox"
                            aria-label={`Select ${name}`}
                            disabled={action.working || stale}
                            checked={selectedRows.includes(name)}
                            onChange={(e) =>
                              setSelectedRows((current) =>
                                e.target.checked
                                  ? [...current, name]
                                  : current.filter((n) => n !== name),
                              )
                            }
                          />
                          <strong>{name}</strong>
                        </label>
                      ) : (
                        <strong>{name}</strong>
                      )}
                      {unit.retired ? (
                        <>
                          <span>Retired</span>
                          <button
                            type="button"
                            className="button button--secondary"
                            aria-label={`Restore ${name}`}
                            disabled={action.working || stale}
                            onClick={() => restore(prefix, unit.portion)}
                          >
                            Restore
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="button button--secondary"
                            aria-label={`Edit ${name}`}
                            disabled={action.working || stale}
                            onClick={() =>
                              setEditing({
                                prefix,
                                suffix: unit.portion,
                                value: unit.portion,
                              })
                            }
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="button button--secondary"
                            aria-label={`Remove ${name}`}
                            disabled={action.working || stale}
                            onClick={() => remove([name])}
                          >
                            Remove
                          </button>
                        </>
                      )}
                      {editing?.prefix === prefix &&
                        editing.suffix === unit.portion && (
                          <div className="workspace-form">
                            <label className="workspace-field">
                              Unit suffix
                              <input
                                className="workspace-input"
                                value={editing.value}
                                maxLength={32}
                                onChange={(e) =>
                                  setEditing({
                                    ...editing,
                                    value: e.target.value,
                                  })
                                }
                              />
                            </label>
                            <button
                              type="button"
                              className="button button--secondary"
                              disabled={action.working || stale}
                              onClick={correctSuffix}
                            >
                              Apply correction
                            </button>
                          </div>
                        )}
                    </li>
                  ))}
              </ul>
              {filtered.length > pageSize && (
                <div className="workspace-actions">
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={currentPage === 0}
                    onClick={() => setPage(currentPage - 1)}
                  >
                    Previous
                  </button>
                  <span>
                    {currentPage * pageSize + 1}–
                    {Math.min((currentPage + 1) * pageSize, filtered.length)} of{" "}
                    {filtered.length}
                  </span>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={(currentPage + 1) * pageSize >= filtered.length}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    Next
                  </button>
                </div>
              )}
              {Boolean(directory.excluded?.length) && (
                <details>
                  <summary>
                    Excluded unit names ({directory.excluded?.length})
                  </summary>
                  <ul className="workspace-list">
                    {directory.excluded?.map((pair) => (
                      <li className="workspace-actions" key={pairName(pair)}>
                        {pairName(pair)}
                        <button
                          type="button"
                          className="button button--secondary"
                          onClick={() => restore(pair.prefix, pair.suffix)}
                        >
                          Restore {pairName(pair)}
                        </button>
                      </li>
                    ))}
                  </ul>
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
          {error && <p role="alert">{error}</p>}
          {layout && (
            <div className="workspace-actions">
              <button
                type="button"
                className="button button--primary"
                disabled={
                  !draft ||
                  stale ||
                  action.working ||
                  !directory.premises.length ||
                  !!resource.error
                }
                onClick={publish}
              >
                Publish units
              </button>
              {draft && (
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => setDraft(undefined)}
                >
                  Discard draft
                </button>
              )}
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
