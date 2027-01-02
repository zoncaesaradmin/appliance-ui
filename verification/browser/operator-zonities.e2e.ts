import { accessibility, capture, expect, noOverflow, test } from "./fixtures";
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
    await editor.getByRole("checkbox", { name: "Select B-101", exact: true }).check();
    await editor.getByRole("button", { name: "Edit selected unit", exact: true }).click();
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
      expect(draft.generate?.suffix_ranges).toEqual([{from:"001",to:"001"}]);
      if(previews === 1) {
        expect(draft.generate?.prefix_ranges).toEqual([{from:"001",to:"150"},{from:"201",to:"250"}]);
        const prefixes=[...Array.from({length:150},(_,i)=>String(i+1).padStart(3,"0")),...Array.from({length:50},(_,i)=>String(i+201))];
        return route.fulfill({json:{revision:0,layout:"plotted",suffix_format:"numeric",rules:[draft.generate],premises:prefixes.map(code=>({code,units:[{portion:"001",name:`${code}-001`}]}))}});
      }
      expect(draft.revision).toBe(saved.revision);
      expect(draft.generate?.prefix_ranges).toEqual([{from:"149",to:"151"},{from:"249",to:"251"}]);
      expect(draft.excluded).toEqual(saved.excluded);
      expect(draft.premises.find(p => p.code === "149")?.units).toEqual([{id:"unit-149-001",portion:"001"}]);
      if(previews === 3) return route.fulfill({json:saved});
      return route.fulfill({json:{...saved,rules:[...saved.rules!,draft.generate],premises:[...saved.premises,...["151","251"].map(code=>({code,units:[{portion:"001",name:`${code}-001`}]}))]}});
    }
    expect(draft.excluded).toEqual([{prefix:"002",suffix:"001"},{prefix:"003",suffix:"001"},{prefix:"250",suffix:"001"}]);
    expect(draft.premises.flatMap(p=>p.units).length).toBe(writes === 0 ? 197 : 199);
    saved={...draft,revision:saved.revision+1,premises:draft.premises.map(p=>({...p,id:p.id||`plot-${p.code}`,units:p.units.map(u=>({...u,id:u.id||`unit-${p.code}-${u.portion}`,name:`${p.code}-${u.portion}`}))}))};writes++;
    return route.fulfill({json:saved});
  });
  await page.goto("/operator/zonities");
  await page.getByRole("combobox",{name:"Zonity",exact:true}).selectOption(terraceCommons.id);
  const editor=page.getByRole("region",{name:"Units"});
  await editor.getByRole("combobox",{name:"Layout"}).selectOption("plotted");
  await editor.getByRole("textbox",{name:"Prefix ranges",exact:true}).fill("001-150, 201-250");
  await expect(editor.getByRole("textbox",{name:"Suffix ranges",exact:true})).toHaveValue("001");
  await noOverflow(page);
  await accessibility(page);
  await capture(page,"compact-unit-range-entry");
  await editor.getByRole("button",{name:"Generate preview"}).click();
  await expect(editor.getByText(/200 prefixes · 200 active units/)).toBeVisible();
  expect(previews).toBe(1);expect(writes).toBe(0);
  await page.setViewportSize({width:1440,height:900});
  await noOverflow(page);
  await capture(page,"compact-unit-review-desktop");
  await page.setViewportSize({width:320,height:900});
  await expect(editor.getByRole("textbox",{name:"Prefix ranges",exact:true})).toHaveCount(0);
  await editor.getByRole("checkbox",{name:"Select 002-001",exact:true}).check();
  await editor.getByRole("checkbox",{name:"Select 003-001",exact:true}).check();
  await editor.getByRole("textbox",{name:"Search unit names"}).fill("250-001");
  await expect(editor.getByText("250-001",{exact:true})).toBeVisible();
  await editor.getByRole("checkbox",{name:"Select all matching units (1)",exact:true}).check();
  await expect(editor.getByText("3 selected",{exact:true})).toBeVisible();
  await expect(editor.getByRole("button",{name:"Publish units",exact:true})).toBeDisabled();
  await editor.getByRole("button",{name:"Remove selected (3)",exact:true}).click();
  await expect(editor.getByText(/200 prefixes · 197 active units/)).toBeVisible();
  await expect(editor.getByText("No matching unit names.")).toBeVisible();
  await editor.getByRole("textbox",{name:"Search unit names"}).fill("");
  await noOverflow(page); await accessibility(page);
  await editor.getByRole("button",{name:"Publish units"}).click();
  await expect(editor.getByText("Units published.")).toBeVisible();expect(writes).toBe(1);
  await editor.getByRole("button",{name:"Add more units"}).click();
  const prefixRanges = editor.getByRole("textbox", {name:"Prefix ranges"});
  await expect(prefixRanges).toHaveValue("");
  await expect(editor.getByRole("textbox",{name:"Suffix ranges"})).toHaveValue("001");
  await prefixRanges.fill("149-151, 249-251");
  await editor.getByRole("button",{name:"Generate preview"}).click();
  await expect(editor.getByText(/202 prefixes · 199 active units · 2 new/)).toBeVisible();
  const newOnly = editor.getByRole("checkbox", {name:"Show new units only (2)"});
  await expect(newOnly).toBeChecked();
  await expect(editor.getByRole("checkbox",{name:"Select 151-001"})).toBeVisible();
  await expect(editor.getByRole("checkbox",{name:"Select 251-001"})).toBeVisible();
  await expect(editor.getByRole("checkbox",{name:"Select 149-001"})).toHaveCount(0);
  await noOverflow(page); await accessibility(page);
  await capture(page,"review-only-new-units");
  await newOnly.uncheck();
  await editor.getByRole("textbox",{name:"Search unit names"}).fill("149-001");
  await expect(editor.getByRole("checkbox",{name:"Select 149-001"})).toBeVisible();
  expect(writes).toBe(1);
  await editor.getByRole("button",{name:"Publish units"}).click();
  await expect(editor.getByText("Units published.")).toBeVisible();expect(writes).toBe(2);
  await editor.getByRole("button",{name:"Add more units"}).click();
  await prefixRanges.fill("149-151, 249-251");
  await editor.getByRole("button",{name:"Generate preview"}).click();
  await expect(editor.getByText("No new units in these ranges. Existing and removed units were skipped.")).toBeVisible();
  await expect(prefixRanges).toHaveValue("149-151, 249-251");
  await expect(editor.getByRole("button",{name:"Publish units"})).toHaveCount(0);
  expect(previews).toBe(3);expect(writes).toBe(2);
});

test("operator reviews a creation proposal without creating a Geo boundary", async ({page,arrange})=>{
  await arrange({operator:true});
  let request={id:"proposal",name:"New Zonity",status:"pending",version:1,requested_at:"2027-01-01T00:00:00Z"};
  await page.route("**/api/v1/operator/providers/zone-creation-requests",route=>{
    if(route.request().method()==="PATCH"){
      expect(route.request().postDataJSON()).toEqual({request_id:"proposal",decision:{status:"approved",version:1}});
      request={...request,status:"approved",version:3};return route.fulfill({json:request});
    }
    return route.fulfill({json:{requests:[request]}});
  });
  await page.goto("/operator/zonities/requests");
  await expect(page.getByText("New Zonity",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Accept proposal"}).click();
  await expect(page.getByText("Accepted for Geo creation",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Accept proposal"})).toHaveCount(0);
});
