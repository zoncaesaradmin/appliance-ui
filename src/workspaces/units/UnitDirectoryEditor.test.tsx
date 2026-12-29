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
  const control = found?.querySelector<HTMLInputElement | HTMLSelectElement>(
    "input,select",
  );
  if (!control) throw new Error(`Field ${label} unavailable`);
  return control;
}
async function click(label: string, scope?: HTMLElement) {
  await act(async () => button(label, scope).click());
}
async function fill(label: string, value: string, scope?: HTMLElement) {
  await act(async () => {
    const input = field(label, scope);
    if (input instanceof HTMLSelectElement) {
      input.value = value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
}
function group(label: string) {
  const found = [...element.querySelectorAll<HTMLElement>("fieldset")].find(
    (f) => f.querySelector("legend")?.textContent === label,
  );
  if (!found) throw new Error(`Missing ${label}`);
  return found;
}

it("reviews inclusive plot ranges, preserves exclusions, then publishes the selected draft", async () => {
  await act(async () =>
    root.render(<UnitDirectoryEditor zonity="test-plot" audience="operator" />),
  );
  await fill("Layout", "plotted");
  const range = group("Prefix ranges");
  await fill("From", "1", range);
  await fill("To", "3", range);
  await click("Generate preview");
  expect(element.textContent).toContain("3 prefixes · 3 active units");
  expect(published.revision).toBe(0);
  await click("Remove 2-001");
  expect(element.textContent).toContain("3 prefixes · 2 active units");
  await click("Restore 2-001");
  expect(element.textContent).toContain("3 prefixes · 3 active units");
  await act(async () =>
    element
      .querySelector<HTMLInputElement>('[aria-label="Select 2-001"]')!
      .click(),
  );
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
  await click("Edit B-901");
  await fill("Unit suffix", "902");
  await click("Apply correction");
  expect(element.textContent).toContain("B-902");
  await click("Remove B-1001");
  await act(async () => field("Show retired units").click());
  await click("Restore B-1001");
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
      prefix_ranges: [{ from: "A", to: "C" }, { from: "SB", to: "SB" }],
      suffix_ranges: [{ from: "1001", to: "1001" }],
      all_prefixes: false,
    });
    return { ...options.body, premises: ["A", "B", "C", "SB"].map(code => ({
      code, units: [{ portion: "1001", name: `${code}-1001` }],
    })) };
  });
  await act(async () => root.render(<UnitDirectoryEditor zonity="apartments" audience="operator" />));
  await fill("Layout", "apartment");
  expect(element.textContent).not.toContain("Suffix format");
  expect(element.textContent).not.toContain("Individual prefixes");
  expect(element.textContent).not.toContain("Individual suffixes");
  expect(element.textContent).not.toContain("Remove range");
  const prefixes = group("Prefix ranges");
  await fill("From", "A", prefixes);
  await fill("To", "C", prefixes);
  await click("Add prefix range", prefixes);
  const prefixRows = prefixes.querySelectorAll<HTMLElement>(".workspace-resource");
  await fill("From", "SB", prefixRows[1]);
  await fill("To", "SB", prefixRows[1]);
  await click("Add prefix range", prefixes);
  const suffixes = group("Suffix ranges (inclusive)");
  await fill("From", "1001", suffixes);
  expect(button("Generate preview").disabled).toBe(true);
  await fill("To", "1001", suffixes);
  await click("Add suffix range", suffixes); // An unused blank row is ignored.
  await click("Generate preview");
  expect(element.textContent).toContain("4 prefixes · 4 active units");
  expect(button("Remove SB-1001")).toBeDefined();
  expect(element.textContent).not.toContain("Remove range");
});
