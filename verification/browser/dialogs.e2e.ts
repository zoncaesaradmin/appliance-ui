import type { Locator, Page } from "@playwright/test";
import { accessibility, capture, expect, expectIconControl, locality, noOverflow, test } from "./fixtures";

const menuProducts = "/api/provider/v1/offering/menu-products";

async function checkDialog(page: Page, dialog: Locator, primary: Locator) {
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(node => node.matches(":modal"))).toBe(true);
  await expect(dialog.locator(".workspace-dialog__header")).toHaveCSS("display", "flex");
  await expectIconControl(dialog.getByRole("button", { name: "Close", exact: true }), "Close");
  await expect(primary).toHaveCSS("min-block-size", "44px");
  await expect(dialog.locator(".workspace-dialog__actions")).toHaveCSS("gap", "8px");
  await noOverflow(page);
  await accessibility(page);
}

async function checkFocusReturn(dialog: Locator, opener: Locator) {
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
}

for (const size of [{ width: 320, height: 720 }, { width: 1440, height: 900 }]) {
  test(`configuration backup can be saved and reviewed at ${size.width}px`, async ({ page, arrange }) => {
    await arrange({ operator: true });
    await page.route("**/api/v1/auth/session", route => route.fulfill({ json: {
      operatorUserId: "backup-admin", username: "backup-admin", domain: "local",
      authMethod: "password", permissions: ["system.read", "system.operate"],
    } }));
    await page.route("**/api/v1/appliance/setup-state", route => route.fulfill({ json: { activeProfile: "storage" } }));
    await page.route("**/api/v1/notifications", route => route.fulfill({ json: { notifications: [] } }));
    const path = "/api/v1/system-backups/configuration";
    const backup = {
      id: "archive-configuration-fixture", scope: "configuration", status: "ready",
      archive: { createdAt: "2026-12-20T10:00:00Z" },
    };
    let saved = false;
    let restores = 0;
    await page.route(`**${path}`, route => {
      if (route.request().method() === "POST") {
        saved = true;
        return route.fulfill({ status: 201, json: backup });
      }
      return route.fulfill({ json: {
        backups: saved ? [backup] : [],
        unavailable: saved ? ["archive-unavailable-fixture"] : [],
      } });
    });
    await page.route(`**${path}/restore-preview`, route => {
      expect(route.request().postDataJSON()).toEqual({ archiveId: backup.id });
      return route.fulfill({ json: {
        confirmation: "reviewed",
        current: { customProfiles: 0, dnsRecords: 0 },
        incoming: { customProfiles: 1, dnsRecords: 3, desiredProfileId: "storage", metadataVersion: "1.0.0" },
      } });
    });
    await page.route(`**${path}/restore`, route => {
      expect(route.request().postDataJSON()).toEqual({ archiveId: backup.id, confirmation: "reviewed" });
      restores++;
      if (restores === 1) {
        return route.fulfill({ status: 409, json: { title: "Review a new restore preview", status: 409 } });
      }
      return route.fulfill({ status: 201, json: {
        scope: "configuration", revisionId: "restored-revision", status: "applied",
        applyMessage: "persisted desired configuration reconciled",
      } });
    });
    await page.setViewportSize(size);
    await page.goto("/admin/backup-restore");
    await expect(page.getByText("No configuration backups saved.")).toBeVisible();
    await page.getByRole("button", { name: "Save configuration backup" }).press("Enter");
    await expect(page.getByText("Configuration backup saved.")).toBeVisible();
    const unavailable = page.getByText("archive-unavailable-fixture");
    await expect(unavailable).toBeVisible();
    await unavailable.scrollIntoViewIfNeeded();
    await noOverflow(page);
    await capture(page, `configuration-backup-inventory-${size.width}`);
    const opener = page.getByRole("button", { name: /Review restore for/ });
    await opener.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Restore configuration" });
    await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
    await expectIconControl(dialog.getByRole("button", { name: "Close" }), "Close");
    await expect(dialog.getByText("0 → 3")).toBeVisible();
    await noOverflow(page);
    await accessibility(page, "dialog");
    await capture(page, `configuration-backup-restore-${size.width}`);
    await page.keyboard.press("Escape");
    await checkFocusReturn(dialog, opener);
    expect(restores).toBe(0);

    await opener.press("Enter");
    const restore = dialog.getByRole("button", { name: "Restore configuration" });
    await restore.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("Review a new restore preview");
    await dialog.getByRole("button", { name: "Review again" }).press("Enter");
    await expect(restore).toBeEnabled();
    await restore.press("Enter");
    await expect(page.getByText("Configuration restored as revision restored-revision.")).toBeVisible();
    await checkFocusReturn(dialog, opener);
    expect(restores).toBe(2);

    const revision = { id: "system-configuration", schemaVersion: "1", payload: { settings: "x".repeat(200_000) } };
    await page.route(`**${path}/export`, route => {
      expect(route.request().postDataJSON()).toEqual({});
      return route.fulfill({ status: 201, json: revision });
    });
    const operation = { id: "recovery-fixture", status: "succeeded" };
    await page.route("**/api/v1/system-backups/recovery-fixture", route => route.fulfill({ json: operation }));
    await page.route("**/api/v1/system-backups", route => {
      const request = route.request().postDataJSON();
      expect(Object.keys(request)).toEqual(["archive"]);
      const archive = JSON.parse(Buffer.from(request.archive, "base64").toString("utf8"));
      expect(archive.manifest.revisionId).toBe(revision.id);
      expect(Buffer.from(archive.ciphertext, "base64").length).toBeGreaterThan(200_000);
      return route.fulfill({ status: 202, json: operation });
    });
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Take system backup" }).press("Enter");
    expect((await download).suggestedFilename()).toMatch(/^archive-[a-f0-9]+\.key$/);
    await expect(page.getByText("System backup recovery-fixture was accepted.")).toBeVisible();
  });

  test(`customer Zonity picker traps focus and closes at ${size.width}px`, async ({ page, context, arrange }) => {
    await arrange();
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 12.97, longitude: 77.59 });
    await page.route("**/api/app/v1/onboarding/nearby", route => route.fulfill({ json: {
      zones: [{ id: "joinable-greenwood", name: locality, latitude: 12.97, longitude: 77.59, distance_km: 0 }]
    } }));
    await page.setViewportSize(size);
    await page.goto("/app/memberships");
    const opener = page.getByRole("button", { name: "Join a Zonity", exact: true });
    await opener.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Choose a zonity" });
    const close = dialog.getByRole("button", { name: "Close" });
    const request = dialog.getByRole("button", { name: "Request access" });
    await expect(close).toBeFocused();
    await opener.evaluate(node => (node as HTMLButtonElement).focus());
    await expect(close).toBeFocused();
    const zone = dialog.getByRole("radio", { name: new RegExp(locality) });
    await expect(zone).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(zone).toBeFocused();
    await page.keyboard.press("Space");
    await expect(zone).toBeChecked();
    await expect(request).toBeEnabled();
    await checkDialog(page, dialog, request);
    await capture(page, `customer-zonity-dialog-${size.width}`);
    if (process.env.UI_COMPARE && size.width === 320) await expect(page).toHaveScreenshot("customer-zonity-dialog-320.png");
    await page.keyboard.press("Escape");
    await checkFocusReturn(dialog, opener);

    await opener.click();
    if (size.width === 1440) await page.mouse.click(8, 8);
    else await close.click();
    await checkFocusReturn(dialog, opener);
  });

  test(`provider deletion confirms, recovers and returns focus at ${size.width}px`, async ({ page, arrange }) => {
    await arrange({ journey: "menus", failUpdate: true });
    await page.setViewportSize(size);
    await page.goto("/provider/menus");
    const opener = page.getByRole("button", { name: "Actions for Wash and fold" });
    const dialog = page.getByRole("dialog", { name: "Delete menu item?" });
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    const remove = dialog.getByRole("button", { name: "Delete item" });
    const requests: unknown[] = [];
    page.on("request", request => {
      if (request.method() === "DELETE" && new URL(request.url()).pathname === menuProducts) requests.push(request.postDataJSON());
    });
    const open = async () => {
      await opener.click();
      await page.getByRole("menuitem", { name: "Delete item" }).click();
      await expect(cancel).toBeFocused();
    };
    await open();
    await checkDialog(page, dialog, remove);
    await capture(page, `provider-delete-dialog-${size.width}`);
    if (process.env.UI_COMPARE && size.width === 320) await expect(page).toHaveScreenshot("provider-delete-dialog-320.png");
    await cancel.press("Enter");
    await checkFocusReturn(dialog, opener);
    await open();
    await page.keyboard.press("Escape");
    await checkFocusReturn(dialog, opener);
    expect(requests).toEqual([]);

    await open();
    let releaseDelete!: () => void;
    const gate = new Promise<void>(resolve => { releaseDelete = resolve; });
    await page.route(`**${menuProducts}`, async route => { await gate; await route.fallback(); }, { times: 1 });
    await remove.click();
    try {
      await expect(dialog.getByRole("status")).toHaveText("Deleting item…");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Close" })).toBeDisabled();
      await expect(cancel).toBeDisabled();
    } finally {
      releaseDelete();
    }
    await expect(dialog.getByRole("alert")).toContainText("Temporarily unavailable");
    await expect(remove).toBeEnabled();
    await capture(page, `provider-delete-retry-${size.width}`);
    await remove.click();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toHaveCount(0);
    await expect(page.getByLabel("Laundry pickup menu", { exact: true })).toBeFocused();
    await expect(page.getByRole("status").filter({ hasText: "Item deleted." })).toBeVisible();
    expect(requests).toEqual(Array(2).fill({ provider_id: "laundry-shop", offering_slug: "laundry", product_id: "wash-and-fold" }));
  });

  test(`operator captures revocation confirmation at ${size.width}px`, async ({ page, arrange }) => {
    await arrange({ journey: "providers" });
    await page.setViewportSize(size);
    await page.goto("/operator/providers");
    await page.getByRole("button", { name: "Zonity administrators", exact: true }).click();
    await page.getByRole("button", { name: "More Zonities" }).click();
    await page.getByRole("combobox", { name: "Zonity", exact: true }).selectOption({label:"Ridge Court Apartments and East Courtyard Residences"});
    const remove=page.getByRole("button",{name:"Remove access"});
    page.once("dialog",dialog=>dialog.dismiss());
    await remove.click();
    await expect(remove).toBeVisible();
    page.once("dialog",dialog=>dialog.accept());
    await remove.click();
    await expect(page.getByText("No active Admin. Operator controls remain available.")).toBeVisible();
    await noOverflow(page);
  });
}

test("customer dialog keeps actions reachable while a long locality list scrolls", async ({ page, context, arrange }) => {
  await arrange();
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 12.97, longitude: 77.59 });
  await page.route("**/api/app/v1/onboarding/nearby", route => route.fulfill({ json: {
    zones: Array.from({ length: 12 }, (_, i) => ({ id: `court-${i}`, name: `Greenwood East Courtyard ${i + 1}`,
      latitude: 12.97, longitude: 77.59, distance_km: i / 10 }))
  } }));
  await page.setViewportSize({ width: 320, height: 430 });
  await page.goto("/app/memberships");
  const opener = page.getByRole("button", { name: "Join a Zonity", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Choose a zonity" });
  const close = dialog.getByRole("button", { name: "Close" });
  const request = dialog.getByRole("button", { name: "Request access" });
  const last = dialog.getByRole("radio", { name: /Greenwood East Courtyard 12/ });
  await last.check();
  await expect(last).toBeChecked();
  await expect(request).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
  await noOverflow(page);
  await capture(page, "customer-zonity-dialog-short");
  await close.click();
  await checkFocusReturn(dialog, opener);
});

for (const viewport of [{ width: 320, height: 720 }, { width: 1440, height: 900 }]) {
  test(`members select and retain the complete unit name at ${viewport.width}px`, async ({ page, arrange }) => {
    await arrange();
    await page.setViewportSize(viewport);
    const unit = { id: "unit-001", name: "SB-001", prefix:"SB" };
    let selected: typeof unit | undefined;
    let failedRead = false;
    await page.route("**/api/app/v1/onboarding/memberships", route => route.fulfill({ json: { memberships: [
      { zone_id: "greenwood", operator_account_id: "test-operator", zone_type: "residential", membership_type: "resident",
        name: locality, has_unit_directory: true, unit_name: selected?.name }
    ] } }));
    await page.route("**/api/app/v1/onboarding/units?*", route => {
      expect(new URL(route.request().url()).searchParams.get("zonity_id")).toBe("greenwood");
      if (route.request().method() === "POST") {
        expect(route.request().postDataJSON()).toEqual({prefix:"SB",suffix:"002"});
        return route.fulfill({json:{reported:true}});
      }
      if (!failedRead) {
        failedRead = true;
        return route.fulfill({ status: 503, json: { detail: "The unit directory is unavailable." } });
      }
      return route.fulfill({ json: { units: [unit, { id: "other-001", name: "Maple-001", prefix:"Maple" }], prefixes:["SB","Maple"],suffix_format:"numeric",total:2,selected, can_request_zonity_admin: true } });
    });

    await page.route("**/api/app/v1/onboarding/workflows?*", route => {
      if (route.request().method() === "POST") {
        expect(route.request().postDataJSON()).toMatchObject({ association: { unit_id: unit.id, relationship: "occupant", request_unit_admin: false } });
        selected = unit;
        return route.fulfill({ json: { workflows: [{ id: "choice", kind: "unit-membership", scope: "unit", target_id: "member", unit_id: unit.id, status: "approved", activation: "effective", version: 3, review_required: false }] } });
      }
      return route.fulfill({ json: {workflows:[]} });
    });
    await page.goto("/app/memberships");
    const opener = page.getByRole("button", { name: `Your unit in ${locality}`, exact: true });
    await opener.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Your unit" });
    await dialog.getByRole("button", { name: /retry units/i }).click();
    await expect(dialog.getByRole("group", { name: "Units" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "001", exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Maple-001", exact: true })).toBeVisible();
    await dialog.getByRole("button",{name:"Report a missing unit"}).click();
    await dialog.getByLabel("Choose unit prefix").selectOption("SB");
    await dialog.getByRole("textbox",{name:"Unit suffix"}).fill("2");
    await expect(dialog.getByText("SB-002",{exact:true})).toBeVisible();
    await dialog.getByRole("button",{name:"Submit missing unit"}).click();
    await expect(dialog.getByText(/Missing unit reported for review/)).toBeVisible();
    await expect(dialog.getByRole("button",{name:"SB-002",exact:true})).toHaveCount(0);
    const tile = dialog.getByRole("button", { name: "SB-001", exact: true });
    await expect(tile).toHaveCSS("min-block-size", "44px");
    await tile.click();
    const confirm = dialog.getByRole("button", { name: "Confirm SB-001", exact: true });
    await checkDialog(page, dialog, confirm);
    await capture(page, `complete-unit-name-picker-${viewport.width}`);
    await confirm.press("Enter");
    await checkFocusReturn(dialog, page.getByRole("button", { name: `SB-001, your unit in ${locality}` }));
    await page.reload();
    await expect(page.getByRole("button", { name: `SB-001, your unit in ${locality}` })).toHaveText("SB-001");
  });
}

test("unit move preserves the current unit while review is pending and permits withdrawal", async ({ page, arrange }) => {
  await arrange();
  const source = { id: "unit-a", name: "SB-001", prefix: "SB" };
  const destination = { id: "unit-b", name: "SB-002", prefix: "SB" };
  const base = {scope:"unit",target_id:"member",personal:true,review_required:false,version:3,status:"approved",activation:"effective"};
  let move: Record<string, unknown> | undefined;
  const moveRequestIDs: string[] = [];
  await page.route("**/api/app/v1/onboarding/memberships", route => route.fulfill({json:{memberships:[{zone_id:"greenwood",name:locality,membership_type:"resident",has_unit_directory:true,unit_name:source.name}]}}));
  await page.route("**/api/app/v1/onboarding/units?*", route => route.fulfill({json:{units:[source,destination],prefixes:["SB"],suffix_format:"numeric",total:2,selected:source,can_request_zonity_admin:true}}));
  await page.route("**/api/app/v1/onboarding/workflows?*", route => {
    if (route.request().method() === "POST") {
      const cmd = route.request().postDataJSON();
      if(cmd.kind === "withdraw-request") {
        expect(cmd).toMatchObject({reference_id:"move-request",version:1});
        move = {...move,status:"withdrawn",activation:"closed",can_cancel:false,pending_reason:undefined,version:2};
        return route.fulfill({json:{workflows:[move]}});
      }
      expect(cmd).toMatchObject({kind:"unit-membership-amendment",source_unit_id:source.id,unit_id:destination.id});
      moveRequestIDs.push(cmd.request_id);
      move = {...base,id:moveRequestIDs.length === 1 ? "move-request" : "new-move-request",unit_id:destination.id,unit_name:destination.name,kind:cmd.kind,status:"pending",activation:"waiting",version:1,can_cancel:true,pending_reason:"Awaiting authorized Admin review"};
      return route.fulfill({json:{workflows:[move]}});
    }
    return route.fulfill({json:{workflows:[{...base,id:"current-occupancy",unit_id:source.id,unit_name:source.name,kind:"unit-membership"},{...base,id:"current-owner",unit_id:source.id,unit_name:source.name,kind:"unit-ownership-claim"},{...base,id:"another-occupancy",unit_id:"unit-c",unit_name:"SB-003",kind:"unit-membership"},...(move?[move]:[])]}});
  });
  await page.goto("/app/memberships");
  await page.getByRole("button",{name:`SB-001, your unit in ${locality}`}).click();
  const dialog=page.getByRole("dialog",{name:"Your unit"});
  await dialog.getByRole("button",{name:"SB-002",exact:true}).click();
  await expect(dialog.getByLabel("Current unit association").locator('option[value="unit-c"]')).toHaveText("Move occupancy from SB-003");
  await dialog.getByLabel("Current unit association").selectOption(source.id);
  await expect(dialog.getByText(/Current occupancy stays active until the move is approved/)).toBeVisible();
  await dialog.getByRole("button",{name:"Confirm SB-002"}).click();
  await expect(dialog.getByText("Awaiting authorized Admin review",{exact:true})).toBeVisible();
  await expect(dialog.getByText("SB-001 · Unit ownership",{exact:true}).first()).toBeVisible();
  await dialog.getByRole("button",{name:"Withdraw request",exact:true}).click();
  await dialog.getByRole("button",{name:"Confirm withdraw request",exact:true}).click();
  await expect(dialog.getByText("Withdrawn",{exact:true})).toBeVisible();
  await dialog.getByRole("button",{name:"Confirm SB-002"}).click();
  await expect(dialog.getByText("Awaiting authorized Admin review",{exact:true})).toBeVisible();
  expect(moveRequestIDs).toHaveLength(2);
  expect(moveRequestIDs[1]).not.toBe(moveRequestIDs[0]);
  await dialog.getByRole("button",{name:"Close"}).click();
  await expect(page.getByRole("button",{name:`SB-001, your unit in ${locality}`})).toBeVisible();
});

test("admission and its withdrawal survive reload, with idempotent retry and reapplication on private HTTP", async ({ page, context, arrange }) => {
  await arrange();
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 12.97, longitude: 77.59 });
  await page.addInitScript(() => Object.defineProperty(crypto, "randomUUID", { configurable: true, value: undefined }));
  await page.route("**/api/app/v1/onboarding/memberships", route => route.fulfill({ json: { memberships: [] } }));
  const pending = {
    id: "admission-request", zonity_id: "joinable-greenwood", zonity_name: locality,
    target_id: "member", personal: true, scope: "zonity", kind: "zone-membership",
    version: 2, status: "pending", activation: "waiting", review_required: true,
    pending_reason: "Awaiting authorized Zonity Admin review", can_cancel: true,
  };
  const terminal = { ...pending, status: "withdrawn", activation: "closed", can_cancel: false, version: 3, pending_reason: undefined };
  let withdrawn = false;
  let reapplied = false;
  const requestIDs: string[] = [];
  await page.route("**/api/app/v1/onboarding/nearby", route => route.fulfill({ json: { zones: [
    { id: pending.zonity_id, name: locality, latitude: 12.97, longitude: 77.59, distance_km: 0 }
  ] } }));
  await page.route("**/api/app/v1/onboarding/join", route => {
    expect(route.request().postDataJSON()).toMatchObject({ zone_id: pending.zonity_id, membership_type: "resident" });
    reapplied = true;
    return route.fulfill({ json: { zone_id: pending.zonity_id, membership_type: "resident", status: "pending", approval_mode: "admin_review" } });
  });
  await page.route(url => url.pathname === "/api/app/v1/onboarding/workflows", route => {
    const query = new URL(route.request().url()).searchParams;
    if (route.request().method() === "GET") {
      expect(query.has("zonity_id")).toBe(false);
      return route.fulfill({ json: { workflows: reapplied ? [{ ...pending, id: "new-admission" }, terminal] : withdrawn ? [terminal] : [pending] } });
    }
    expect(route.request().method()).toBe("POST");
    expect(query.get("zonity_id")).toBe(pending.zonity_id);
    const command = route.request().postDataJSON();
    expect(command).toMatchObject({ kind: "withdraw-request", reference_id: pending.id, version: pending.version });
    expect(command.request_id).toMatch(/^[a-f0-9-]{36}$/);
    requestIDs.push(command.request_id);
    if (requestIDs.length === 1) return route.fulfill({ status: 503, json: { detail: "Request unavailable" } });
    withdrawn = true;
    return route.fulfill({ json: { workflows: [terminal] } });
  });
  await page.goto("/app/memberships");
  await expect(page.getByText(`${locality} · Zonity membership`, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Awaiting authorized Zonity Admin review", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Leave Zonity" })).toHaveCount(0);
  await page.getByRole("button", { name: "Withdraw request", exact: true }).click();
  const confirm = page.getByRole("button", { name: "Confirm withdraw request" });
  await confirm.click();
  await expect(page.getByRole("alert")).toContainText("Request unavailable");
  await confirm.click();
  await expect(page.getByText("Withdrawn", { exact: true })).toBeVisible();
  expect(requestIDs).toHaveLength(2);
  expect(requestIDs[1]).toBe(requestIDs[0]);
  await page.reload();
  await expect(page.getByText("Withdrawn", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw request" })).toHaveCount(0);
  await page.getByRole("button", { name: "Join a Zonity" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a zonity" });
  await dialog.getByRole("radio", { name: new RegExp(locality) }).check();
  await dialog.getByRole("button", { name: "Request access" }).click();
  await expect(page.getByText(/is awaiting approval/)).toBeVisible();
  await page.getByRole("link", { name: "View your requests" }).click();
  await expect(page.getByText("Awaiting authorized Zonity Admin review", { exact: true })).toBeVisible();
  await expect(page.getByText("Withdrawn", { exact: true })).toBeVisible();
});

test("resubmitting an older effective unit retains the service's current unit after reconciliation", async ({ page, arrange }) => {
  await arrange();
  const older = { id: "unit-a", name: "SB-001", prefix: "SB" };
  const current = { id: "unit-b", name: "SB-002", prefix: "SB" };
  const workflow = { id: "earlier-grant", kind: "unit-membership", scope: "unit", target_id: "member", personal: true,
    unit_id: older.id, unit_name: older.name, version: 3, status: "approved", activation: "effective", review_required: false };
  await page.route("**/api/app/v1/onboarding/memberships", route => route.fulfill({ json: { memberships: [
    { zone_id: "greenwood", name: locality, membership_type: "resident", has_unit_directory: true, unit_name: current.name }
  ] } }));
  await page.route("**/api/app/v1/onboarding/units?*", route => route.fulfill({ json: {
    units: [older, current], total: 2, selected: current, prefixes: ["SB"], suffix_format: "numeric", can_request_zonity_admin: true
  } }));
  await page.route("**/api/app/v1/onboarding/workflows?*", route => {
    if (route.request().method() === "POST") expect(route.request().postDataJSON()).toMatchObject({ association: { unit_id: older.id } });
    return route.fulfill({ json: { workflows: [workflow] } });
  });
  await page.goto("/app/memberships");
  const opener = page.getByRole("button", { name: `${current.name}, your unit in ${locality}` });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Your unit" });
  await dialog.getByRole("button", { name: older.name, exact: true }).click();
  await dialog.getByRole("button", { name: `Confirm ${older.name}` }).click();
  await expect(dialog).toHaveCount(0);
  await expect(opener).toHaveText(current.name);
  await opener.click();
  await expect(dialog.getByRole("button", { name: current.name, exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("non-resident membership offers only ownership until residency is approved", async ({ page, arrange }) => {
  await arrange();
  const unit = { id: "unit-a", name: "SB-001", prefix: "SB" };
  let claimed = false;
  await page.route("**/api/app/v1/onboarding/memberships", route => route.fulfill({ json: { memberships: [
    { zone_id: "greenwood", name: locality, membership_type: "non_resident", has_unit_directory: true }
  ] } }));
  await page.route("**/api/app/v1/onboarding/units?*", route => route.fulfill({ json: { units: [unit], total: 1, can_request_zonity_admin: false } }));
  const ownership = { id: "claim", kind: "unit-ownership-claim", scope: "unit", target_id: "member", personal: true,
    unit_id: unit.id, unit_name: unit.name, status: "approved", activation: "effective", version: 2, review_required: false };
  await page.route("**/api/app/v1/onboarding/workflows?*", route => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toMatchObject({ association: {
        unit_id: unit.id, relationship: "non_occupying_owner", request_unit_admin: false
      } });
      claimed = true;
    }
    return route.fulfill({ json: { workflows: claimed ? [ownership] : [], can_request_zonity_admin: false } });
  });
  await page.goto("/app/memberships");
  await page.getByRole("button", { name: `Your unit in ${locality}` }).click();
  const dialog = page.getByRole("dialog", { name: "Your unit" });
  await dialog.getByRole("button", { name: unit.name, exact: true }).click();
  await expect(dialog.getByRole("combobox", { name: "Relationship" })).toHaveValue("non_occupying_owner");
  await expect(dialog.getByRole("combobox", { name: "Relationship" }).locator("option")).toHaveCount(1);
  await expect(dialog.getByRole("checkbox", { name: "Request Unit Admin access" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Change to resident membership" })).toBeVisible();
  await dialog.getByRole("button", { name: `Confirm ${unit.name}` }).click();
  await expect(dialog.getByRole("button", { name: "Withdraw ownership" })).toBeVisible();
});

test("invitation acceptance and ownership evidence use the exact request version", async ({page,arrange}) => {
  await arrange();
  await page.route("**/api/app/v1/onboarding/memberships",route=>route.fulfill({json:{memberships:[{zone_id:"greenwood",name:locality,membership_type:"resident",has_unit_directory:false}]}}));
  const base={scope:"unit",unit_id:"unit-a",unit_name:"A-001",review_required:true};
  let invite={...base,id:"invite",kind:"unit-admin-appointment",target_id:"member",personal:true,status:"approved",activation:"waiting",version:2,acceptance_required:true,can_accept:true,can_cancel:true};
  let claim={...base,id:"claim",kind:"unit-ownership-claim",target_id:"",status:"pending",activation:"waiting",version:4,can_submit_evidence:true,can_review:false};
  await page.route("**/api/app/v1/onboarding/workflows?*",route=>{
    if(route.request().method()==="POST"){
      const cmd=route.request().postDataJSON();
      if(cmd.kind==="accept-invitation") {expect(cmd).toMatchObject({reference_id:"invite",version:2});invite={...invite,activation:"effective",can_accept:false,can_cancel:false,version:4};return route.fulfill({json:{workflows:[invite]}});}
      expect(cmd).toMatchObject({kind:"endorse-ownership",reference_id:"claim",version:4});claim={...claim,version:5};return route.fulfill({json:{workflows:[claim]}});
    }
    return route.fulfill({json:{workflows:[invite,claim]}});
  });
  await page.goto("/app/memberships");
  await page.getByRole("button",{name:`Manage membership in ${locality}`}).click();
  const dialog=page.getByRole("dialog",{name:"Manage Zonity membership"});
  await expect(dialog.getByRole("button",{name:"Approve",exact:true})).toHaveCount(0);
  await dialog.getByRole("button",{name:"Accept invitation",exact:true}).click();
  await dialog.getByRole("button",{name:"Confirm accept invitation",exact:true}).click();
  await expect(dialog.getByRole("button",{name:"Accept invitation",exact:true})).toHaveCount(0);
  await dialog.getByRole("button",{name:"Endorse ownership claim",exact:true}).click();
  await dialog.getByRole("combobox",{name:"Reason"}).selectOption("Confirmed association");
  await dialog.getByRole("button",{name:"Confirm endorse ownership claim",exact:true}).click();
  await expect(dialog.getByText("Awaiting review",{exact:true})).toBeVisible();
});

for (const width of [320,1440]) {
  test(`Zonity Admin reviews the current ownership decision on ${width}px`,async ({page,arrange})=>{
    await arrange();
    await page.setViewportSize({width,height:900});
    const zone={id:"53efcd7e-c95b-4c5a-a94b-6f7df0b937ae",name:"Approval fixture",role:"admin"};
    await page.route("**/api/provider/v1/auth/session",r=>r.fulfill({json:{authenticated:true,work_type:"office"}}));
    await page.route("**/api/provider/v1/provider/me",r=>r.fulfill({json:{user_id:"admin",providers:[]}}));
    await page.route("**/api/provider/v1/office",r=>r.fulfill({json:{work_type:"office",eligible_zonities:[],has_active_membership:true,zonities:[zone],apps:[],requests:[]}}));
    await page.route("**/api/provider/v1/office/unit-directory?*",r=>r.fulfill({json:{revision:1,layout:"apartment",premises:[]}}));
    let claim={id:"owner-request",kind:"unit-ownership-claim",scope:"unit",target_id:"candidate-01",unit_id:"unit",unit_name:"A-001",status:"pending",activation:"waiting",version:2,review_required:true,can_review:true,pending_reason:"Awaiting authorized Zonity Admin ownership review"};
    let attempts=0;
    await page.route("**/api/provider/v1/office/workflows?*",r=>{
      expect(new URL(r.request().url()).searchParams.get("zonity_id")).toBe(zone.id);
      if(r.request().method()==="PATCH"){
        const input=r.request().postDataJSON();expect(input).toEqual({request_id:claim.id,scope:"unit",decision:{status:"approved",version:claim.version}});
        if(++attempts===1){claim={...claim,version:3};return r.fulfill({status:409,json:{detail:"The request changed. Reload and review the current state."}});}
        claim={...claim,version:5,status:"approved",activation:"effective",can_review:false,pending_reason:""};return r.fulfill({json:claim});
      }
      return r.fulfill({json:{workflows:[claim]}});
    });
    await page.goto(`/provider/office?zonity_id=${zone.id}`);
    await expect(page.getByText("Unit ownership · A-001",{exact:true})).toBeVisible();
    await expect(page.getByText("Awaiting authorized Zonity Admin ownership review",{exact:false})).toBeVisible();
    await page.getByRole("button",{name:"Approve",exact:true}).click();
    await expect(page.getByRole("alert")).toContainText("The request changed");
    await page.getByRole("button",{name:"Approve",exact:true}).click();
    await expect(page.getByRole("button",{name:"Approve",exact:true})).toHaveCount(0);
    await expect(page.getByText("Request approved.",{exact:true})).toBeVisible();
    expect(attempts).toBe(2);
    await noOverflow(page);
  });
}
