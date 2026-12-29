import { expect, test, noOverflow, accessibility, capture } from "./fixtures";

const option = { id: "account-a", label: "Business UPI", recipient_name: "Greenwood Water", upi_id: "fixture@upi", apps: ["water-can"], enabled: true, revision: 1 };
const alternate = { ...option, id: "account-b", label: "Second UPI", upi_id: "second@upi" };
const context = { id: "payment-context", payee_kind:"provider",payee_id:"laundry-shop", app: "water-can", business_ref: "INR", customer_id: "member-12345678", purpose: "Water Can balance", payee_name: "Greenwood Water", due_minor: 45000, partial: true };
const started = { id: "receipt-a", context_id: context.id, amount_minor: 45000, method: "upi", option_id: alternate.id, upi_id: alternate.upi_id, recipient_name: alternate.recipient_name, state: "started", origin: "customer", initiated_by: "member", initiated_at: "2026-12-10T00:00:00Z", has_evidence: false };

for (const width of [320, 1440]) {
  test(`customer reports a payment with an optional UTR at ${width}px`, async ({ page, arrange }) => {
    await arrange();
    await page.setViewportSize({ width, height: 900 });
    let receipts: unknown[] = [];
    await page.route("**/api/offering/v1/payments/payment-context**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/start")) {
        expect(route.request().postDataJSON()).toMatchObject({ option_id: alternate.id, amount_minor: 45000 });
        receipts = [started];
        return route.fulfill({ json: { ...started, upi_uri: "upi://pay?pa=second%40upi&am=450.00" } });
      }
      if (path.endsWith("/report")) {
        expect(route.request().postDataJSON()).toEqual({ receipt_id: started.id, reference: "012345678901" });
        receipts = [{ ...started, reference: "012345678901", state: "reported" }];
        return route.fulfill({ json: receipts[0] });
      }
      return route.fulfill({ json: { context, options: [option, alternate], receipts } });
    });
    await page.goto("/app/payments?context_id=payment-context");
    await expect(page.getByRole("heading", { name: "Water Can balance" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Pay .* via UPI/ })).toBeDisabled();
    await page.getByRole("radio", { name: /Second UPI/ }).check();
    await expect(page.getByRole("button", { name: /Pay .* via UPI/ })).toBeEnabled();
    await expect(page.getByText("Provider QR", { exact: true })).toBeVisible();
    await noOverflow(page); await accessibility(page);
    await capture(page, `direct-payment-${width}`);
    await page.getByRole("textbox", { name: "Paste UPI reference (UTR)" }).fill("012345678901");
    await page.getByRole("button", { name: "Submit payment details" }).click();
    await expect(page.getByText(/Awaiting confirmation/, { exact: false }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /Back to/ })).toBeVisible();
  });
}

test("provider records cash without customer evidence and sees confirmation provenance", async ({ page, arrange }) => {
  await arrange({ journey: "menus" });
  await page.setViewportSize({ width: 360, height: 800 });
  let due = context.due_minor;
  let receipts: unknown[] = [];
  await page.route("**/api/provider/v1/offering/payments/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/options")) return route.fulfill({ json: [option, alternate] });
    if (path.endsWith("/credits")) return route.fulfill({ json: [] });
    if (path.endsWith("/history")) return route.fulfill({ json: [{ kind: "confirmed", actor: "fixture-staff", source: "provider", at: "2026-12-10T00:00:00Z" }] });
    if (path.endsWith("/contexts")) return route.fulfill({ json: [{ ...context, due_minor: due }] });
    if (path.endsWith("/record")) {
      expect(route.request().postDataJSON()).toMatchObject({ method: "cash", amount_minor: 45000, reference: "" });
      due = 0;
      receipts = [{ ...started, method: "cash", origin: "provider", state: "confirmed", confirmed_by: "fixture-staff", confirmation: "provider", confirmed_at: "2026-12-10T00:00:00Z" }];
      return route.fulfill({ json: receipts[0] });
    }
    return route.fulfill({ json: { context: { ...context, due_minor: due }, options: [option, alternate], receipts } });
  });
  await page.goto("/provider/payments?provider_id=laundry-shop&context_id=payment-context");
  await expect(page.getByRole("heading", { name: "Collections" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Record payment received" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Method" })).toHaveValue("cash");
  await page.getByRole("button", { name: "Confirm payment received" }).click();
  await expect(page.getByText(/Payment confirmed/)).toBeVisible();
  await expect(page.getByText(/Confirmed provider · fixture-staff/)).toBeVisible();
  await page.getByText("Payment activity", { exact: true }).click();
  await expect(page.getByText(/Payment confirmed · provider · fixture-staff/)).toBeVisible();
  await noOverflow(page); await accessibility(page); await capture(page, "provider-collections-cash");
});

test("a single UPI account offers a reusable QR and optional screenshot reporting", async ({ page, arrange }) => {
  await arrange();
  let receipts: unknown[] = [];
  const receipt = { ...started, option_id: option.id, upi_id: option.upi_id };
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jA2sAAAAASUVORK5CYII=", "base64");
  await page.route("**/api/offering/v1/payments/payment-context**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/qr")) return route.fulfill({ contentType: "image/png", body: png });
    if (path.endsWith("/start")) {
      expect(route.request().postDataJSON()).toMatchObject({ option_id: option.id, amount_minor: 45000 });
      return route.fulfill({ json: { ...receipt, upi_uri: "upi://pay?pa=fixture%40upi&am=450.00" } });
    }
    if (path.endsWith("/report")) {
      expect(route.request().postDataJSON()).toEqual({ receipt_id: receipt.id, reference: "", image: png.toString("base64"), image_type: "image/png" });
      receipts = [{ ...receipt, state: "reported", has_evidence: true }];
      return route.fulfill({ json: receipts[0] });
    }
    return route.fulfill({ json: { context, options: [option], receipts } });
  });
  await page.goto("/app/payments?context_id=payment-context");
  await expect(page.getByRole("button", { name: /Pay .* via UPI/ })).toBeEnabled();
  await page.getByText("Provider QR", { exact: true }).click();
  await expect(page.getByRole("img", { name: /UPI QR for/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Save provider QR" })).toHaveAttribute("download", "provider-upi.png");
  await expect(page.getByRole("button", { name: "Submit payment details" })).toBeDisabled();
  await page.getByLabel("Or upload payment screenshot").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: png });
  await page.getByRole("button", { name: "Submit payment details" }).click();
  await expect(page.getByText(/Awaiting confirmation/).first()).toBeVisible();
});

test("operator manages a Zonity collection using the operator session and actual actor", async ({ page, arrange }) => {
  await arrange({ journey: "providers", fullOperatorNavigation: true });
  await page.setViewportSize({ width: 360, height: 800 });
  const zonity = "53efcd7e-c95b-4c5a-a94b-6f7df0b937ae";
  const bill = { ...context, payee_kind: "office", payee_id: zonity, app: "bills", purpose: "Maintenance bill" };
  const receipt = { ...started, state: "reported", has_evidence: true, reference: "012345678901" };
  let saved = receipt;
  let due = bill.due_minor;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jA2sAAAAASUVORK5CYII=", "base64");
  await page.route("**/api/v1/operator/zonity-apps/bills/payments/**", async route => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get("zonity_id")).toBe(zonity);
    expect(route.request().headers().authorization).toBe("Bearer browser-test");
    if (url.pathname.endsWith("/options")) return route.fulfill({ json: [{ ...option, apps: ["bills"] }] });
    if (url.pathname.endsWith("/credits")) return route.fulfill({ json: [] });
    if (url.pathname.endsWith("/contexts")) return route.fulfill({ json: [{ ...bill, due_minor: due }] });
    if (url.pathname.endsWith("/evidence")) return route.fulfill({ contentType: "image/png", body: png });
    if (url.pathname.endsWith("/confirm")) {
      expect(route.request().postDataJSON()).toEqual({receipt_id: receipt.id});
      saved = { ...receipt, state: "confirmed", ...{ confirmed_by: "fixture-operator", confirmation: "provider", confirmed_at: "2026-12-10T00:00:00Z" } };
      due = 0;
      return route.fulfill({ json: saved });
    }
    return route.fulfill({ json: { context: { ...bill, due_minor: due }, options: [{ ...option, apps: ["bills"] }], receipts: [saved] } });
  });
  await page.goto(`/operator/zonities/collections?zonity_id=${zonity}&context_id=payment-context`);
  await expect(page.getByRole("heading",{name:"Collections"})).toBeVisible();
  await expect(page.getByRole("link",{name:/Back to/})).toHaveAttribute("href",`/operator/mini-apps/bills/?zonity_id=${zonity}`);
  const download = page.waitForEvent("download");
  await page.getByRole("button",{name:"Download payment screenshot"}).click();
  expect((await download).suggestedFilename()).toBe("payment-screenshot.png");
  await page.getByRole("button",{name:"Confirm received"}).click();
  await expect(page.getByText(/Confirmed provider · fixture-operator/)).toBeVisible();
  await noOverflow(page);
  await accessibility(page);
});
