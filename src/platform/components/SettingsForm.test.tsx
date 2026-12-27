import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SettingsForm, type SettingsObjectSchema } from "./SettingsForm";

it("renders typed controls and submits the edited section", async () => {
  const schema: SettingsObjectSchema = { type: "object", properties: {
    preferences: { type: "object", properties: {
      active: { type: "boolean", default: false, title: "Active" },
      label: { type: "string", maxLength: 12, title: "Label" },
      count: { type: "integer", minimum: 1, default: 2, title: "Count" },
      threshold: { type: "number", minimum: 0, maximum: 3.5, default: 2.5, title: "Threshold" },
      delivery: { type: "string", enum: ["pickup", "delivery"], title: "Fulfillment" }
    } }
  } };
  const saved = { preferences: { label: "Old" }, other: { enabled: false } };
  const validate = (_value: unknown): _value is Record<string, unknown> => true;
  const onSave = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = globals.IS_REACT_ACT_ENVIRONMENT;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => root.render(<SettingsForm schema={schema} section="preferences" value={saved}
      validate={validate} onSave={onSave} />));
    const toggle = container.querySelector<HTMLButtonElement>('[role="switch"]')!;
    const label = container.querySelector<HTMLInputElement>('input[type="text"]')!;
    const count = container.querySelector<HTMLInputElement>('input[type="number"]')!;
    const threshold = container.querySelector<HTMLInputElement>('input[step="any"]')!;
    const fulfillment = container.querySelector<HTMLSelectElement>("select")!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(label.maxLength).toBe(12);
    expect(count.value).toBe("2");
    expect(count.step).toBe("1");
    const updateInput = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      toggle.click();
      updateInput.call(label, "New");
      label.dispatchEvent(new Event("input", { bubbles: true }));
      container.querySelector<HTMLButtonElement>('[aria-label="Increase Count"]')!.click();
      container.querySelector<HTMLButtonElement>('[aria-label="Increase Threshold"]')!.click();
      container.querySelector<HTMLButtonElement>('[aria-label="Increase Threshold"]')!.click();
      fulfillment.value = "1";
      fulfillment.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(count.value).toBe("3");
    expect(threshold.value).toBe("3.5");
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(onSave).toHaveBeenCalledWith({
      preferences: { active: true, label: "New", count: 3, threshold: 3.5, delivery: "delivery" }
    });
  } finally {
    await act(async () => root.unmount());
    container.remove();
    globals.IS_REACT_ACT_ENVIRONMENT = previous;
  }
});
