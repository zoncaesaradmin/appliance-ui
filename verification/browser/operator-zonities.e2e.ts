import { accessibility, expect, noOverflow, test } from "./fixtures";
import { terraceCommons } from "./operator-provider-fixtures";
import type { components } from "../../src/openapi-types";

type Directory = components["schemas"]["ZonityUnitDirectory"];

for (const width of [320, 1440]) {
  test(`operator manages Zonity settings from primary navigation at ${width}px`, async ({ page, arrange }) => {
    await arrange({ journey: "providers", fullOperatorNavigation: true });
    await page.setViewportSize({ width, height: 900 });
    let directory: Directory = { revision: 1, layout: "apartment", premises: [
      { id: "building-b", code: "B", label: "Building B", units: [{ id: "unit-101", portion: "101", name: "B-101" }] }
    ] };
    let writes = 0;
    await page.route("**/api/v1/operator/providers/unit-directory?*", async route => {
      expect(new URL(route.request().url()).searchParams.get("zonity_id")).toBe(terraceCommons.id);
      if (route.request().method() === "PATCH") {
        const draft: Directory = route.request().postDataJSON();
        expect(draft.revision).toBe(directory.revision);
        expect(draft.premises[0].units).toEqual([{ id: "unit-101", portion: "102" }]);
        directory = { ...draft, revision: directory.revision + 1, premises: [
          { ...draft.premises[0], units: [{ id: "unit-101", portion: "102", name: "B-102" }] }
        ] };
        writes++;
      }
      await route.fulfill({ json: directory });
    });

    await page.goto("/operator/providers");
    const zonities = page.getByRole("navigation", { name: "Operator workspace" }).getByRole("link", { name: "Zonities", exact: true });
    await zonities.click();
    await expect(page).toHaveURL(/\/operator\/zonities$/);
    await expect(zonities).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { level: 1, name: "Zonities" })).toBeVisible();
    const sections = page.getByRole("navigation", { name: "Zonity settings" });
    await expect(sections.getByRole("link", { name: "Units" })).toHaveAttribute("aria-current", "page");
    await page.getByRole("combobox", { name: "Zonity", exact: true }).selectOption(terraceCommons.id);
    const editor = page.getByRole("region", { name: "Units" });
    await editor.getByRole("button", { name: "Review list (1)" }).click();
    await expect(editor.getByText("B-101", { exact: true })).toBeVisible();
    await editor.getByRole("textbox", { name: "Unit code", exact: true }).fill("102");
    await editor.getByRole("button", { name: "Publish units" }).click();
    await expect(editor.getByText("Units published.")).toBeVisible();
    await expect(editor.getByText("B-102", { exact: true })).toBeVisible();
    expect(writes).toBe(1);
    await noOverflow(page);
    await accessibility(page);

    await sections.getByRole("link", { name: "Administrators" }).click();
    await expect(page).toHaveURL(/\/operator\/zonities\/administrators$/);
    await expect(zonities).toHaveAttribute("aria-current", "location");
    await expect(sections.getByRole("link", { name: "Administrators" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("button", { name: `Assign administrator for ${terraceCommons.name}` })).toBeVisible();
    await noOverflow(page);

    await page.goto("/operator/units");
    await expect(page).toHaveURL(/\/operator\/zonities$/);
    await expect(page.getByRole("combobox", { name: "Zonity", exact: true })).toBeVisible();
  });
}
