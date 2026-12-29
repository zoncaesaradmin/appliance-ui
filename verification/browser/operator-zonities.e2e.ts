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
    await expect(editor.getByText("B-101", { exact: true })).toBeVisible();
    await editor.getByRole("button", { name: "Edit B-101", exact: true }).click();
    await editor.getByRole("textbox", { name: "Unit suffix", exact: true }).fill("102");
    await editor.getByRole("button", { name: "Apply correction" }).click();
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
    await page.getByRole("combobox", { name: "Zonity", exact: true }).selectOption(terraceCommons.id);
    await expect(page.getByRole("heading", { name: "Appoint team member" })).toBeVisible();
    await noOverflow(page);

    await page.goto("/operator/units");
    await expect(page).toHaveURL(/\/operator\/zonities$/);
    await expect(page.getByRole("combobox", { name: "Zonity", exact: true })).toBeVisible();
  });
}


test("operator generates plotted units from multiple inclusive ranges and removes exceptions before publishing", async ({ page, arrange }) => {
  await arrange({ journey: "providers", fullOperatorNavigation: true });
  await page.setViewportSize({width:320,height:900});
  let saved: Directory={revision:0,layout:"",premises:[]};
  let previews=0,writes=0;
  await page.route("**/api/v1/operator/providers/unit-directory?*",async route=>{
    if(route.request().method()==="GET")return route.fulfill({json:saved});
    const draft:Directory=route.request().postDataJSON();
    if(draft.preview){
      previews++;
      expect(draft.generate?.prefix_ranges).toEqual([{from:"1",to:"150"},{from:"201",to:"250"}]);
      expect(draft.generate?.suffix_ranges).toEqual([{from:"001",to:"001"}]);
      const prefixes=[...Array.from({length:150},(_,i)=>String(i+1)),...Array.from({length:50},(_,i)=>String(i+201))];
      return route.fulfill({json:{revision:0,layout:"plotted",suffix_format:"numeric",rules:[draft.generate],premises:prefixes.map(code=>({code,units:[{portion:"001",name:`${code}-001`}]}))}});
    }
    expect(draft.excluded).toEqual([{prefix:"2",suffix:"001"}]);
    expect(draft.premises.flatMap(p=>p.units).length).toBe(199);
    saved={...draft,revision:1,premises:draft.premises.map(p=>({...p,id:`plot-${p.code}`,units:p.units.map(u=>({...u,id:`unit-${p.code}-${u.portion}`,name:`${p.code}-${u.portion}`}))}))};writes++;
    return route.fulfill({json:saved});
  });
  await page.goto("/operator/zonities");
  await page.getByRole("combobox",{name:"Zonity",exact:true}).selectOption(terraceCommons.id);
  const editor=page.getByRole("region",{name:"Units"});
  await editor.getByRole("combobox",{name:"Layout"}).selectOption("plotted");
  const ranges=editor.getByRole("group",{name:"Prefix ranges",exact:true});
  await ranges.getByRole("textbox",{name:"From",exact:true}).fill("1");
  await ranges.getByRole("textbox",{name:"To",exact:true}).fill("150");
  await ranges.getByRole("button",{name:"Add prefix range"}).click();
  await ranges.getByRole("textbox",{name:"From",exact:true}).nth(1).fill("201");
  await ranges.getByRole("textbox",{name:"To",exact:true}).nth(1).fill("250");
  const suffix=editor.getByRole("group",{name:"Suffix ranges (inclusive)",exact:true});
  await expect(suffix.getByRole("textbox",{name:"From",exact:true})).toHaveValue("001");
  await expect(suffix.getByRole("textbox",{name:"To",exact:true})).toHaveValue("001");
  await editor.getByRole("button",{name:"Generate preview"}).click();
  await expect(editor.getByText(/200 prefixes · 200 active units/)).toBeVisible();
  expect(previews).toBe(1);expect(writes).toBe(0);
  await editor.getByRole("button",{name:"Remove 2-001",exact:true}).click();
  await expect(editor.getByText(/200 prefixes · 199 active units/)).toBeVisible();
  await editor.getByRole("textbox",{name:"Search unit names"}).fill("250-001");
  await expect(editor.getByText("250-001",{exact:true})).toBeVisible();
  await noOverflow(page); await accessibility(page);
  await editor.getByRole("button",{name:"Publish units"}).click();
  await expect(editor.getByText("Units published.")).toBeVisible();expect(writes).toBe(1);
});
