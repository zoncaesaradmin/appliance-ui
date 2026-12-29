import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UnitDirectoryEditor } from "./UnitDirectoryEditor";
import type { components } from "../../openapi-types";

type Directory = components["schemas"]["ZonityUnitDirectory"];
const request = vi.hoisted(() => vi.fn());
vi.mock("../../platform/api/session", async (original) => ({
  ...(await original<object>()),
  requestWithSession: request,
}));
vi.mock("../../platform/api/transport", async (original) => ({
  ...(await original<object>()),
  requestJSON: request,
}));
let root: Root;
let element: HTMLDivElement;
let published: Directory;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  request.mockReset();
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
  published = { revision: 0, layout: "", premises: [] };
  request.mockImplementation(async (...args: unknown[]) => {
    const options = args.at(-1) as { method?: string; body?: Directory };
    if (options.method !== "PATCH") return structuredClone(published);
    const draft = structuredClone(options.body!);
    if (draft.preview) {
      expect(draft.generate?.prefix_ranges).toEqual([{ from: "1", to: "3" }]);
      expect(draft.generate?.suffix_ranges).toEqual([
        { from: "001", to: "001" },
      ]);
      return {
        revision: 0,
        layout: "plotted",
        suffix_format: "numeric",
        rules: [draft.generate],
        premises: [1, 2, 3].map((n) => ({
          code: String(n),
          units: [{ portion: "001", name: `${n}-001` }],
        })),
      };
    }
    published = {
      ...draft,
      revision: 1,
      premises: draft.premises.map((p) => ({
        ...p,
        id: `p${p.code}`,
        units: p.units.map((u) => ({ ...u, id: `${p.code}-${u.portion}` })),
      })),
    };
    return published;
  });
});
afterEach(() => {
  act(() => root.unmount());
  element.remove();
});

function button(label: string, scope: HTMLElement = element) {
  const found = [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => (b.getAttribute("aria-label") || b.textContent?.trim()) === label,
  );
  if (!found) throw new Error(`Button ${label} unavailable`);
  return found;
}
function field(label: string, scope: HTMLElement = element) {
  const found = [...scope.querySelectorAll<HTMLLabelElement>("label")].find(
    (l) => l.textContent?.trim().startsWith(label),
  );
  const control = found?.control as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
  if (!control) throw new Error(`Field ${label} unavailable`);
  return control;
}
async function click(label: string, scope?: HTMLElement) {
  await act(async () => button(label, scope).click());
}
async function selectUnit(name: string) {
  const control = element.querySelector<HTMLInputElement>(`[aria-label="Select ${name}"]`)!;
  await act(async () => control.click());
}
async function fill(label: string, value: string, scope?: HTMLElement) {
  await act(async () => {
    const input = field(label, scope);
    if (input instanceof HTMLSelectElement) {
      input.value = value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      Object.getOwnPropertyDescriptor(
        input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
}

it("reviews inclusive plot ranges, preserves exclusions, then publishes the selected draft", async () => {
  await act(async () =>
    root.render(<UnitDirectoryEditor zonity="test-plot" audience="operator" />),
  );
  await fill("Layout", "plotted");
  await fill("Prefix ranges", "1-3");
  expect(field("Suffix ranges").value).toBe("001");
  await click("Generate preview");
  expect(element.textContent).toContain("3 prefixes · 3 active units");
  expect(published.revision).toBe(0);
  await selectUnit("2-001");
  await selectUnit("3-001");
  expect(button("Publish units").disabled).toBe(true);
  await click("Remove selected (2)");
  expect(element.textContent).toContain("3 prefixes · 1 active unit");
  await click("Undo removal (2)");
  expect(element.textContent).toContain("3 prefixes · 3 active units");
  await selectUnit("2-001");
  await click("Remove selected (1)");
  await fill("Search unit names", "3-001");
  expect(element.textContent).toContain("3-001");
  await click("Publish units");
  expect(published.revision).toBe(1);
  expect(published.excluded).toEqual([{ prefix: "2", suffix: "001" }]);
  expect(
    published.premises.flatMap((p) => p.units).map((u) => u.portion),
  ).toEqual(["001", "001"]);
});

it("allows an admin to correct, retire and restore issued units with the original ID", async () => {
  published = {
    revision: 3,
    layout: "apartment",
    suffix_format: "numeric",
    premises: [
      {
        id: "building",
        code: "B",
        units: [
          { id: "old-unit", portion: "901" },
          { id: "later-unit", portion: "1001" },
        ],
      },
    ],
  };
  await act(async () =>
    root.render(<UnitDirectoryEditor zonity="test-admin" audience="office" />),
  );
  await selectUnit("B-901");
  await click("Edit selected unit");
  await fill("Unit suffix", "902");
  await click("Apply correction");
  expect(element.textContent).toContain("B-902");
  await selectUnit("B-1001");
  await click("Remove selected (1)");
  await click("Undo removal (1)");
  await act(async () => element.querySelector<HTMLDetailsElement>("details:has(summary)")?.toggleAttribute("open", true));
  await fill("Prefix to correct", "B");
  await fill("Corrected unit prefix", "C");
  await click("Apply prefix correction");
  await click("Publish units");
  expect(published.premises[0].code).toBe("C");
  expect(published.premises[0].units.map((u) => u.portion)).toEqual([
    "902",
    "1001",
  ]);
  const sent = request.mock.calls
    .filter((call) => call.at(-1)?.method === "PATCH")
    .at(-1)
    ?.at(-1)?.body;
  expect(sent.premises[0].units[0].id).toBe("old-unit");
  expect(sent.excluded_prefixes).toContain("B");
});

it("uses the same range controls for apartment prefixes and every numeric suffix", async () => {
  request.mockImplementation(async (...args: unknown[]) => {
    const options = args.at(-1) as { method?: string; body?: Directory };
    if (options.method !== "PATCH") return published;
    expect(options.body?.suffix_format).toBe("numeric");
    expect(options.body?.generate).toEqual({
      prefix_ranges: [{ from: "A", to: "C" }, { from: "SB", to: "SB" }, { from: "T1", to: "T2" }],
      suffix_ranges: [{ from: "901", to: "904" }, { from: "1001", to: "1001" }, { from: "1002", to: "1003" }],
      all_prefixes: false,
    });
    return { ...options.body, premises: ["A", "B", "C", "SB", "T1", "T2"].map(code => ({
      code, units: ["901", "902", "903", "904", "1001", "1002", "1003"].map(portion => ({ portion, name: `${code}-${portion}` })),
    })) };
  });
  await act(async () => root.render(<UnitDirectoryEditor zonity="apartments" audience="operator" />));
  await fill("Layout", "apartment");
  expect(element.textContent).not.toContain("Suffix format");
  expect(element.textContent).not.toContain("Individual prefixes");
  expect(element.textContent).not.toContain("Individual suffixes");
  expect(element.textContent).not.toContain("Remove range");
  await fill("Prefix ranges", " A - C , SB, T1-T2 ");
  const suffixes = "901-904, 1001, 1002-1003";
  for (const invalid of ["1001-", "0", "904-901", "901,", "901,,1001", "901-A"]) {
    await fill("Suffix ranges", invalid);
    expect(button("Generate preview").disabled).toBe(true);
    expect(field("Suffix ranges").getAttribute("aria-invalid")).toBe("true");
  }
  await fill("Suffix ranges", suffixes);
  await fill("Prefix ranges", "A--C");
  expect(button("Generate preview").disabled).toBe(true);
  await fill("Prefix ranges", " A - C , SB, T1-T2 ");
  expect(button("Generate preview").disabled).toBe(false);
  await click("Generate preview");
  expect(element.textContent).toContain("6 prefixes · 42 active units");
  expect(element.querySelector('[aria-label="Select SB-1001"]')).not.toBeNull();
  expect(element.textContent).not.toContain("Add prefix range");
  expect(element.textContent).not.toContain("Add suffix range");
});

it("reuses previously saved prefix and suffix ranges in the compact fields", async () => {
  published = {
    revision: 1, layout: "apartment", suffix_format: "numeric",
    premises: [{ code: "T01", units: [{ portion: "901" }] }],
    rules: [{
      prefixes: ['Tower, East', 'Block "A"'],
      prefix_ranges: [{ text: "T", from: "01", to: "03" }],
      suffixes: ["1001"], suffix_ranges: [{ from: "901", to: "904" }],
    }],
  };
  request.mockImplementation(async (...args: unknown[]) => {
    const options = args.at(-1) as { method?: string; body?: Directory };
    if (options.method !== "PATCH") return published;
    expect(options.body?.generate).toEqual({
      all_prefixes: false,
      prefix_ranges: [
        { from: "Tower, East", to: "Tower, East" },
        { from: 'Block "A"', to: 'Block "A"' },
        { from: "T01", to: "T03" },
      ],
      suffix_ranges: [{ from: "901", to: "904" }, { from: "1001", to: "1001" }],
    });
    return published;
  });
  await act(async () => root.render(<UnitDirectoryEditor zonity="saved" audience="office" />));
  await click("Add more units");
  await click("Reuse range 1");
  expect(field("Prefix ranges").value).toBe('"Tower, East", "Block ""A""", T01-T03');
  expect(field("Suffix ranges").value).toBe("901-904, 1001");
  await click("Generate preview");
  expect(request.mock.calls.filter(call => call.at(-1)?.method === "PATCH")).toHaveLength(1);
});

it("adds ranges to a published directory, skips overlap and reviews only the additions by default", async () => {
  published = {
    revision: 3, layout: "plotted", suffix_format: "numeric",
    excluded: [{ prefix: "002", suffix: "002" }],
    premises: [
      { id: "plot-001", code: "001", units: [{ id: "unit-001", portion: "001" }, { id: "retired", portion: "002", retired: true }] },
      { id: "plot-002", code: "002", units: [{ id: "unit-002", portion: "001" }] },
    ],
  };
  let previews = 0;
  let writes = 0;
  request.mockImplementation(async (...args: unknown[]) => {
    const options = args.at(-1) as { method?: string; body?: Directory };
    if (options.method !== "PATCH") return published;
    const input = structuredClone(options.body!);
    expect(input.revision).toBe(3);
    expect(input.premises[0].units[0].id).toBe("unit-001");
    expect(input.premises[0].units[1].retired).toBe(true);
    expect(input.excluded).toEqual(published.excluded);
    if (input.preview) {
      previews++;
      expect(input.generate?.prefix_ranges).toEqual([{from: "001", to: previews === 1 ? "002" : "004"}]);
      if (previews === 1) {
        expect(input.generate?.suffix_ranges).toEqual([{from: "001", to: "002"}]);
        return { ...published, rules: [input.generate] }; // All candidates are issued or excluded.
      }
      expect(input.generate?.suffix_ranges).toEqual([{from: "001", to: "001"}]);
      return {
        ...published, rules: [input.generate],
        premises: [...published.premises, ...["003", "004"].map(code => ({ code, units: [{ portion: "001" }] }))],
      };
    }
    writes++;
    expect(input.premises.map(p => p.code)).toEqual(["001", "002", "003", "004"]);
    expect(input.premises.flatMap(p => p.units).filter(u => !u.retired)).toHaveLength(4);
    published = { ...input, revision: 4, premises: input.premises.map(p => ({ ...p, id: p.id || `plot-${p.code}`, units: p.units.map(u => ({ ...u, id: u.id || `unit-${p.code}-${u.portion}` })) })) };
    return published;
  });
  await act(async () => root.render(<UnitDirectoryEditor zonity="extension" audience="office" />));
  await click("Add more units");
  expect(field("Prefix ranges").value).toBe("");
  expect(field("Suffix ranges").value).toBe("001");
  await fill("Prefix ranges", "001-002");
  await fill("Suffix ranges", "001-002");
  await click("Generate preview");
  expect(element.textContent).toContain("No new units in these ranges");
  expect(field("Prefix ranges").value).toBe("001-002");
  expect(element.querySelectorAll(".unit-review-grid input")).toHaveLength(0);
  expect(writes).toBe(0);
  await fill("Prefix ranges", "001-004");
  await fill("Suffix ranges", "001");
  await click("Generate preview");
  expect(element.textContent).toContain("4 prefixes · 4 active units · 2 new");
  expect(field("Show new units only")).toHaveProperty("checked", true);
  expect(element.querySelectorAll(".unit-review-grid input")).toHaveLength(2);
  await act(async () => field("Show new units only").click());
  expect(element.querySelectorAll(".unit-review-grid input")).toHaveLength(4);
  await click("Publish units");
  expect(writes).toBe(1);
  expect(element.querySelectorAll(".unit-review-grid input")).toHaveLength(4);
  expect(published.premises[0].units[0].id).toBe("unit-001");
  await click("Add more units");
  expect(field("Prefix ranges").value).toBe("");
  expect(field("Suffix ranges").value).toBe("001");
});

it("selects matching names across pages, removes them as one draft and publishes once", async () => {
  published = { revision: 1, layout: "plotted", suffix_format: "numeric",
    premises: Array.from({length: 250}, (_, i) => ({
      id: `plot-${i + 1}`, code: String(i + 1), units: [{id: `unit-${i + 1}`, portion: "001"}],
    })),
  };
  await act(async () => root.render(<UnitDirectoryEditor zonity="large-plot" audience="operator" />));
  expect(element.querySelectorAll(".unit-review-grid input")).toHaveLength(100);
  await selectUnit("2-001");
  await click("Next");
  await selectUnit("102-001");
  await fill("Search unit names", "20-001");
  await act(async () => field("Select all matching units").click());
  expect(element.textContent).toContain("5 selected");
  await click("Remove selected (5)");
  expect(element.textContent).toContain("250 prefixes · 245 active units");
  expect(request.mock.calls.filter(call => call.at(-1)?.method === "PATCH")).toHaveLength(0);
  await click("Publish units");
  const sent = request.mock.calls.filter(call => call.at(-1)?.method === "PATCH")[0].at(-1)?.body;
  expect(sent.premises.flatMap((p: Directory["premises"][number])=>p.units).filter((u: Directory["premises"][number]["units"][number])=>u.retired).map((u: {id?:string})=>u.id)).toEqual([
    "unit-2", "unit-20", "unit-102", "unit-120", "unit-220",
  ]);
});
