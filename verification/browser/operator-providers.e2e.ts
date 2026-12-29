import { accessibility, capture, expect, noOverflow, test } from "./fixtures";
import { assignmentPhone, terraceCommons, transferPhone } from "./operator-provider-fixtures";

for (const size of [{ width: 360, height: 800 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
  test(`operator reviews and manages the Admin Team at ${size.width}px`, async ({ page, arrange }) => {
    await arrange({ journey: "providers", failRead: true, failUpdate: true });
    await page.setViewportSize(size);
    await page.goto("/operator/providers");
    const network=page.getByRole("region",{name:"Provider network"});
    await expect(network.getByRole("alert")).toContainText("Could not load provider network");
    await network.getByRole("button",{name:"Retry provider network"}).click();
    await expect(network.getByText("Greenwood Laundry",{exact:true})).toBeVisible();
    await page.getByRole("button",{name:"Zonity administrators"}).click();
    const region=page.getByRole("region",{name:"Zonity administrators"});
    await expect(region.getByRole("alert")).toContainText("Could not load Zonities");
    await region.getByRole("button",{name:"Retry Zonities"}).click();
    await region.getByRole("button",{name:"More Zonities"}).click();
    await region.getByRole("combobox",{name:"Zonity",exact:true}).selectOption({label:"Ridge Court Apartments and East Courtyard Residences"});
    await expect(region.getByText(`${transferPhone} · Admin`)).toBeVisible();
    await region.getByRole("button",{name:"Previous Zonities"}).click();
    await region.getByRole("combobox",{name:"Zonity",exact:true}).selectOption(terraceCommons.id);
    await expect(region.getByText("No active Admin. Operator controls remain available.")).toBeVisible();
    await expect(region.getByRole("link",{name:"Collections"})).toHaveAttribute("href",`/operator/zonities/collections?zonity_id=${terraceCommons.id}`);
    await region.getByRole("button",{name:"Approve",exact:true}).click();
    await expect(region.getByText(`${assignmentPhone} · Admin`)).toBeVisible();
    const phone=region.getByRole("textbox",{name:"Verified mobile number with country code"});
    await phone.fill("+12025550103");
    await region.getByRole("button",{name:"Appoint",exact:true}).click();
    await expect(region.getByRole("alert")).toContainText("must be an active member");
    await phone.fill(transferPhone);
    await region.getByRole("button",{name:"Appoint",exact:true}).click();
    await expect(region.getByText(`${transferPhone} · Admin`)).toBeVisible();
    page.once("dialog",dialog=>dialog.accept());
    await region.getByRole("button",{name:"Remove access"}).first().click();
    await expect(region.getByText(`${assignmentPhone} · Admin`)).toHaveCount(0);
    await expect(region.getByText(`${transferPhone} · Admin`)).toBeVisible();
    await noOverflow(page);
    await accessibility(page);
    await capture(page,`operator-appointment-${size.width}`);
  });
}

test("operator Admin Team search and controls fit at 320px",async ({page,arrange})=>{
  await arrange({journey:"providers"});
  await page.setViewportSize({width:320,height:720});
  await page.goto("/operator/providers");
  await page.getByRole("button",{name:"Zonity administrators"}).click();
  const region=page.getByRole("region",{name:"Zonity administrators"});
  const search=region.getByRole("searchbox",{name:"Find a Zonity"});
  await search.fill("Missing");
  await region.getByRole("button",{name:"Search",exact:true}).click();
  await expect(region.getByText("No matching Zonities.")).toBeVisible();
  await search.fill("Ridge");
  await region.getByRole("button",{name:"Search",exact:true}).click();
  await region.getByRole("combobox",{name:"Zonity",exact:true}).selectOption({label:"Ridge Court Apartments and East Courtyard Residences"});
  await expect(region.getByRole("heading",{name:"Ridge Court Apartments and East Courtyard Residences"})).toBeVisible();
  await noOverflow(page);
  await accessibility(page);
});
