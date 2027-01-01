import { accessibility, capture, expect, noOverflow, test } from "./fixtures";

const savePath = "**/api/v1/geo/zones";
const listPath = "**/api/v1/geo/zones?**";
const zoneID = "2ddd1784-e279-4767-a247-79ec8ad46454";

for (const viewport of [{ width: 320, height: 760 }, { width: 1440, height: 900 }]) {
  const touch = viewport.width === 320;
  test.describe(`Geo editor at ${viewport.width}px`, () => {
    test.use({ viewport, hasTouch: touch, isMobile: touch });

    test("keeps registry fields readable and restores filtered results after Back", async ({ page, arrange }) => {
      await arrange({ operator: true });
      await page.route("**/api/v1/auth/session", route => route.fulfill({ json: { permissions: ["geo.read", "geo.write"] } }));
      await page.route("**/api/v1/geo/snapshots", route => route.fulfill({ json: { prefix: "", snapshots: [] } }));
      const zone = { id: zoneID, name: "Brindavan Gardens Anekal", zone_type: "residential", access_scope: "operator",
        center_latitude: 12.718266, center_longitude: 77.714952, area_sq_m: 178879, updated_at: "2026-12-23T08:41:19Z" };
      const searches: string[] = [];
      await page.route("**/api/v1/geo/zones?**", route => {
        searches.push(new URL(route.request().url()).searchParams.get("q") ?? "");
        return route.fulfill({ json: { total: 1, zones: [zone] } });
      });
      await page.goto("/operator/geo/zones");
      const row = page.getByRole("row").filter({ hasText: zone.name });
      await expect(row.getByText(zoneID, { exact: true })).toBeVisible();
      await expect(row.getByText("12.718266, 77.714952", { exact: true })).toBeVisible();
      await expect(row.getByText("residential", { exact: true })).toBeVisible();
      const contained = await row.locator(".record-field-value").evaluateAll(values => values.every(value => {
        const cell = value.parentElement!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(value);
        return Array.from(range.getClientRects()).every(text => text.left >= cell.left - 1 && text.right <= cell.right + 1);
      }));
      expect(contained).toBe(true);
      await page.getByRole("searchbox").fill("Brindavan");
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await expect.poll(() => searches.at(-1)).toBe("Brindavan");
      await page.getByRole("link", { name: "Snapshots", exact: true }).click();
      await expect(page.getByText("No snapshots have been created yet.")).toBeVisible();
      await page.goBack();
      await expect(row.getByText(zoneID, { exact: true })).toBeVisible();
      await expect(page.getByRole("searchbox")).toHaveValue("Brindavan");
      await expect.poll(() => searches.filter(term => term === "Brindavan").length).toBeGreaterThanOrEqual(2);
      await row.getByRole("button", { name: zone.name }).click();
      const dialog = page.getByRole("dialog", { name: zone.name });
      await expect(dialog.getByText(zoneID, { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "Close details" }).click();
      await expect(row.getByRole("button", { name: zone.name })).toBeFocused();
      await noOverflow(page);
      await capture(page, `geo-registry-fields-${viewport.width}`);
    });

    test("opens Geo records from the toolbar and locates from the Zones panel", async ({ page, context, arrange }) => {
      await arrange({ operator: true });
      await context.grantPermissions(["geolocation"]);
      await context.setGeolocation({ latitude: 12.9716, longitude: 77.5946 });
      await page.route("**/api/v1/auth/session", route => route.fulfill({ json: { permissions: ["geo.read", "geo.write"] } }));
      await page.route(listPath, route => route.fulfill({ json: { zones: [], total: 0, editable: true } }));
      await page.route("**/api/v1/geo/snapshots", route => route.fulfill({ json: { prefix: "", snapshots: [] } }));
      await page.route("**/api/v1/geo/zones?**", route => route.fulfill({ json: { total: 0, limit: 25, offset: 0, zones: [] } }));
      await page.goto("/operator/geo");
      const toolbar = page.getByRole("group", { name: "Map controls" });
      const showZones = toolbar.getByRole("button", { name: "Zones", exact: true });
      const snapshots = toolbar.getByRole("link", { name: "Snapshots" });
      const registry = toolbar.getByRole("link", { name: "Full registry" });
      const zones = page.getByRole("complementary", { name: "Zones", exact: true });
      const locate = { name: "Current location", exact: true };
      const coords = zones.getByRole("textbox", { name: "Coordinates" });
      await expect(toolbar.getByRole("button", locate)).toHaveCount(0);
      await expect(snapshots).toBeInViewport({ ratio: 1 });
      await expect(registry).toBeInViewport({ ratio: 1 });
      await showZones.click();
      await expect(zones.getByRole("link")).toHaveCount(0);
      await expect(zones.getByRole("button", { name: "Show on map" })).toBeVisible();
      await noOverflow(page);
      await capture(page, `geo-records-toolbar-${viewport.width}`);

      await zones.getByRole("button", locate).click();
      await expect(zones).toBeHidden();
      await expect(showZones).toBeFocused();
      await expect(page.getByText("Current location marked on the map.")).toBeVisible();
      await expect(page.getByRole("img", { name: "Selected location" })).toBeVisible();
      await showZones.click();
      await expect(coords).toHaveValue("12.971600, 77.594600");

      await coords.fill("12.980, 77.600");
      await zones.getByRole("button", { name: "Show on map" }).click();
      await expect(zones).toBeHidden();
      await expect(page.getByText("Location marked on the map.", { exact: true })).toBeVisible();

      await snapshots.click();
      await expect(page).toHaveURL(/\/geo\/snapshots$/);
      await expect(page.getByText("No snapshots have been created yet.")).toBeVisible();
      await page.goBack();
      await registry.click();
      await expect(page).toHaveURL(/\/geo\/zones$/);
      await expect(page.getByRole("heading", { name: "Saved microzones" })).toBeVisible();
    });

    test("draws, keeps the draft, saves, and reopens the boundary", async ({ page, arrange }) => {
      await arrange({ operator: true });
      await page.route("**/api/v1/auth/session", route => route.fulfill({ json: { permissions: ["geo.read", "geo.write"] } }));
      let saved: Record<string, unknown> | undefined;
      let failList = false;
      let writes = 0;
      await page.route(listPath, route => failList
        ? route.fulfill({ status: 503, body: "Zone data unavailable" })
        : route.fulfill({ json: { zones: saved ? [saved] : [], total: saved ? 1 : 0, editable: true } }));
      await page.route(savePath, async route => {
        expect(route.request().method()).toBe("POST");
        const body = route.request().postDataJSON();
        expect(body).toMatchObject({
          name: "Field test zone", description: "Surveyed from the east",
          zone_type: "residential", access_scope: "operator", geometry: { type: "Polygon" }
        });
        const [ring] = body.geometry.coordinates;
        expect(ring).toHaveLength(4);
        expect(ring[0]).toEqual(ring.at(-1));
        expect(new Set(ring.slice(0, -1).map((point: number[]) => point.join(","))).size).toBe(3);
        if (++writes === 1) return route.fulfill({ status: 409, body: "Zone write temporarily unavailable" });
        saved = {
          id: zoneID, name: body.name, description: body.description, geometry: body.geometry,
          access_scope: body.access_scope, zone_type: body.zone_type, area_sq_m: 111, perimeter_m: 222, revision: 1
        };
        // A committed save stays confirmed when the following list read fails.
        failList = touch;
        return route.fulfill({ status: 201, json: { id: zoneID } });
      });

      await page.goto("/operator/geo");
      const zones = page.getByRole("complementary", { name: "Zones", exact: true });
      const zoneDetails = page.getByRole("complementary", { name: "Zone details" });
      const showZones = page.getByRole("button", { name: "Zones", exact: true });
      const showDetails = page.getByRole("button", { name: "Details", exact: true });
      const newZone = page.getByRole("button", { name: "New zone" });
      const tools = page.getByRole("group", { name: "Map editing tools" });
      const draw = tools.getByRole("button", { name: "Draw", exact: true });
      const clear = tools.getByRole("button", { name: "Clear", exact: true });
      const edit = tools.getByRole("button", { name: "Edit vertices" });
      const finish = page.getByRole("button", { name: "Finish boundary" });
      await expect(newZone).toBeEnabled();
      await expect(draw).toBeEnabled();
      await expect(clear).toBeDisabled();
      await expect(edit).toBeDisabled();
      await expect(zones).toBeHidden();
      await expect(zoneDetails).toBeHidden();
      await noOverflow(page);
      // Wait for the first rendered map frame before taking evidence.
      await expect(page.getByText("Offline coordinate map", { exact: false }).last()).toBeVisible();
      await capture(page, `geo-editor-map-${viewport.width}`);

      await showZones.click();
      await expect(zones.getByText("No saved microzones yet.")).toBeVisible();
      await accessibility(page, "#zones-panel");
      await capture(page, `geo-editor-zones-${viewport.width}`);
      await page.keyboard.press("Escape");
      await expect(zones).toBeHidden();
      await expect(showZones).toBeFocused();

      await newZone.click();
      await expect(zoneDetails).toBeHidden();
      await expect(finish).toBeDisabled();
      const canvas = await page.locator(".maplibregl-canvas").boundingBox();
      expect(canvas).toBeTruthy();
      const place = (horizontal: number, vertical: number) => {
        const x = Math.round(canvas!.x + canvas!.width * horizontal);
        const y = Math.round(canvas!.y + canvas!.height * vertical);
        return touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
      };
      await place(.20, .30);
      await expect(page.locator("#draw-help")).toContainText("1 of 3");
      await expect(clear).toBeEnabled();
      page.once("dialog", dialog => dialog.accept());
      await clear.click();
      await expect(page.getByText("Boundary cleared. Choose Draw to start again.")).toBeVisible();
      await expect(draw).toBeFocused();
      await expect(finish).toBeHidden();
      await draw.press("Enter");
      await place(.20, .30);
      await expect(page.locator("#draw-help")).toContainText("1 of 3");
      await place(.76, .32);
      await expect(finish).toBeDisabled();
      await place(.70, .55);
      await expect(finish).toBeEnabled();
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.locator("#draw-help")).toContainText("2 of 3");
      await expect(finish).toBeDisabled();
      await place(.54, .60);
      await expect(finish).toBeEnabled();
      await capture(page, `geo-editor-drawing-${viewport.width}`);
      await finish.click();
      await expect(zoneDetails).toBeVisible();
      await expect(zones).toBeHidden();
      await expect(edit).toBeEnabled();
      await expect(clear).toBeEnabled();

      const name = zoneDetails.getByRole("textbox", { name: "Microzone name" });
      const save = zoneDetails.getByRole("button", { name: "Save microzone" });
      await name.fill("Field test zone");
      await zoneDetails.getByRole("textbox", { name: "Description" }).fill("Surveyed from the east");
      await zoneDetails.getByLabel("Access scope").selectOption("operator");
      await zoneDetails.getByRole("button", { name: "Close zone details" }).click();
      await expect(showDetails).toBeFocused();
      await expect(zoneDetails).toBeHidden();
      await showDetails.click();
      await expect(name).toHaveValue("Field test zone");
      await expect(save).toBeInViewport({ ratio: 1 });
      await noOverflow(page);
      await accessibility(page, "#details-panel");
      await capture(page, `geo-editor-details-${viewport.width}`);

      await save.click();
      await expect(zoneDetails.getByRole("status")).toHaveText("Zone write temporarily unavailable");
      await expect(name).toHaveValue("Field test zone");
      await save.click();
      await expect(zoneDetails.getByRole("status")).toContainText("Microzone created.");
      expect(writes).toBe(2);
      if (touch) {
        await expect(save).toBeDisabled();
        await showZones.click();
        await expect(zones.getByRole("status")).toContainText("Could not load zones");
        failList = false;
        await zones.getByRole("button", { name: "Refresh" }).click();
        await expect(zones.getByRole("button", { name: /Field test zone/ })).toBeVisible();
      } else {
        await expect(zoneDetails.getByRole("button", { name: "Update microzone" })).toBeEnabled();
      }

      await page.reload();
      await expect(zones).toBeHidden();
      await expect(zoneDetails).toBeHidden();
      await showZones.click();
      await zones.getByRole("button", { name: /Field test zone/ }).click();
      await expect(zones).toBeHidden();
      await expect(zoneDetails).toBeHidden();
      await showDetails.click();
      await expect(name).toHaveValue("Field test zone");
      await expect(zoneDetails.getByText("111 m² · 222 m perimeter")).toBeVisible();
      await expect(zoneDetails.getByRole("button", { name: "Update microzone" })).toBeEnabled();
    });
  });
}

test("opens a linked zone with Geo read permission and hides the write controls", async ({ page, arrange }) => {
  await arrange({ operator: true });
  await page.route("**/api/v1/auth/session", route => route.fulfill({ json: { permissions: ["geo.read"] } }));
  await page.route(listPath, route => route.fulfill({ json: { zones: [{
    id: zoneID, name: "Existing zone", geometry: { type: "Polygon", coordinates: [[[77.59, 12.97], [77.60, 12.97], [77.60, 12.98], [77.59, 12.97]]] },
    area_sq_m: 111, perimeter_m: 222, revision: 1
  }], total: 1, editable: true } }));
  await page.goto(`/operator/geo?zone=${zoneID}`);
  await expect(page.getByRole("group", { name: "Map editing tools" })).toBeHidden();
  const zoneDetails = page.getByRole("complementary", { name: "Zone details" });
  await expect(zoneDetails).toBeHidden();
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await expect(zoneDetails.getByRole("textbox", { name: "Microzone name" })).toHaveValue("Existing zone");
  await expect(zoneDetails.getByRole("textbox", { name: "Microzone name" })).toBeDisabled();
  await expect(zoneDetails.getByRole("button", { name: "Update microzone" })).toBeHidden();
  await expect(zoneDetails.getByRole("button", { name: "Export GeoJSON" })).toBeEnabled();
});

test("opens all Geo pages from the existing operator session with dashboard return links", async ({ page, arrange }) => {
  await arrange({ operator: true });
  await page.route("**/api/v1/capabilities", route => route.fulfill({ json: { profile: "application-core", capabilities: ["geo-zone-editor", "geo-data-api"] } }));
  await page.route("**/api/v1/auth/session", route => route.fulfill({ json: { operatorUserId: "operator", username: "operator", operatorMember: true, permissions: ["providers.manage", "geo.read", "geo.write"] } }));
  await page.route("**/api/v1/operator/overview", route => route.fulfill({ json: { pending_request_count: 0, enabled_offering_count: 0, provider_count: 0, provider_statistics_available: true, recent_pending_requests: [] } }));
  await page.route(listPath, route => route.fulfill({ json: { zones: [], total: 0, editable: true } }));
  await page.route("**/api/v1/geo/snapshots", route => route.fulfill({ json: { prefix: "", snapshots: [] } }));
  const sessionControlName = /(?:sign|log)\s*(?:in|out)/i;
  const sessionControls = page.getByRole("button", { name: sessionControlName }).or(page.getByRole("link", { name: sessionControlName }));
  const operatorDashboard = page.getByRole("link", { name: "Operator dashboard" });
  await page.goto("/operator");
  await page.getByRole("navigation", { name: "Operator workspace" }).getByRole("link", { name: "Geo", exact: true }).click();
  await expect(page).toHaveURL(/\/operator\/geo$/);
  await expect(page.getByRole("heading", { name: "Microzone editor" })).toBeVisible();
  await expect(sessionControls).toHaveCount(0);
  await operatorDashboard.click();
  await expect(page).toHaveURL(/\/operator$/);
  await expect(page.getByRole("navigation", { name: "Operator workspace" })).toBeVisible();
  await page.getByRole("navigation", { name: "Operator workspace" }).getByRole("link", { name: "Geo", exact: true }).click();
  await page.getByRole("link", { name: "Full registry" }).click();
  await expect(page).toHaveURL(/\/operator\/geo\/zones$/);
  await expect(page.getByRole("heading", { name: "Saved microzones" })).toBeVisible();
  await expect(sessionControls).toHaveCount(0);
  await operatorDashboard.click();
  await expect(page).toHaveURL(/\/operator$/);
  await page.getByRole("navigation", { name: "Operator workspace" }).getByRole("link", { name: "Geo", exact: true }).click();
  await page.getByRole("link", { name: "Snapshots", exact: true }).click();
  await expect(page).toHaveURL(/\/operator\/geo\/snapshots$/);
  await expect(page.getByRole("heading", { name: "Snapshots" })).toBeVisible();
  await expect(sessionControls).toHaveCount(0);
  await operatorDashboard.click();
  await expect(page).toHaveURL(/\/operator$/);
  await expect(page.getByRole("navigation", { name: "Operator workspace" })).toBeVisible();
});

test("a published consumer displays applied status and synchronizes without authoring", async ({ page, arrange }) => {
  await arrange({ operator: true });
  await page.route("**/api/v1/auth/session", route => route.fulfill({ json: { operatorMember: true, permissions: ["geo.read", "geo.write"] } }));
  await page.route(listPath, route => route.fulfill({ json: { zones: [], total: 0, editable: false } }));
  await page.goto("/operator/geo");
  await expect(page.getByRole("group", { name: "Map editing tools" })).toBeHidden();
  let applied = false;
  await page.route("**/api/v1/geo/snapshots", route => route.fulfill({ json: { prefix: "geo/published", snapshots: [], sync: applied ? { consumer: true, snapshotId: "20270101T120000Z-aaaaaaaaaaaaaaaa", appliedAt: "2027-01-01T12:05:00Z" } : { consumer: true } } }));
  await page.route("**/api/v1/geo/snapshots/apply", route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({});
    applied = true;
    return route.fulfill({ json: { snapshotId: "20270101T120000Z-aaaaaaaaaaaaaaaa", zoneCount: 1 } });
  });
  await page.getByRole("link", { name: "Snapshots", exact: true }).click();
  await expect(page.getByRole("button", { name: "Create snapshot" })).toBeHidden();
  await page.getByRole("button", { name: "Sync latest" }).click();
  await expect(page.getByText(/Applied 20270101T120000Z-aaaaaaaaaaaaaaaa/)).toBeVisible();
});
