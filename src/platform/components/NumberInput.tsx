import { forwardRef, useId, useImperativeHandle, useRef, type InputHTMLAttributes, type ReactNode } from "react";
import { Icon } from "../../components/Icon";

type NumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: string };

// Keep the native input's value and validation. The buttons and arrow keys
// advance by a whole unit when a fractional validation step divides one unit.
export const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(function NumberInput(
  { label, className, onKeyDown, ...props }, forwardedRef
) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(forwardedRef, () => input.current!, []);
  function adjust(direction: -1 | 1) {
    const field = input.current!;
    if (field.disabled || field.readOnly) return;
    const before = field.value;
    if (field.step === "any") {
      const min = field.min === "" ? -Infinity : Number(field.min);
      const max = field.max === "" ? Infinity : Number(field.max);
      const current = Number.isFinite(field.valueAsNumber) ? field.valueAsNumber : 0;
      const [mantissa, exponent = "0"] = field.value.toLowerCase().split("e");
      const decimals = Math.min(100, Math.max(0, (mantissa.split(".")[1]?.length ?? 0) - Number(exponent)));
      const next = Number((current + direction).toFixed(decimals));
      field.valueAsNumber = Math.min(max, Math.max(min, next));
    } else {
      const stepsPerUnit = 1 / Number(field.step || 1);
      const steps = Number.isSafeInteger(stepsPerUnit) && stepsPerUnit > 1 ? stepsPerUnit : 1;
      if (direction === 1) field.stepUp(steps);
      else field.stepDown(steps);
    }
    if (field.value !== before) {
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  const disabled = props.disabled || props.readOnly;
  return <div className="workspace-number-input">
    <button className="button button--secondary workspace-icon-control" type="button" aria-label={`Decrease ${label}`}
      disabled={disabled} onClick={() => adjust(-1)}><Icon name="minus" /></button>
    <input {...props} ref={input} type="number" className={["workspace-input", className].filter(Boolean).join(" ")}
      onKeyDown={event => {
        onKeyDown?.(event);
        if (!event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
          (event.key === "ArrowUp" || event.key === "ArrowDown")) {
          event.preventDefault();
          adjust(event.key === "ArrowUp" ? 1 : -1);
        }
      }} />
    <button className="button button--secondary workspace-icon-control" type="button" aria-label={`Increase ${label}`}
      disabled={disabled} onClick={() => adjust(1)}><Icon name="plus" /></button>
  </div>;
});

export const NumberField = forwardRef<HTMLInputElement, NumberInputProps & { hint?: ReactNode }>(function NumberField(
  { label, hint, id, ...props }, ref
) {
  const generatedID = useId();
  const fieldID = id ?? generatedID;
  return <div className="workspace-field workspace-number-field">
    <label htmlFor={fieldID}>{label}</label>
    <NumberInput {...props} ref={ref} id={fieldID} label={label} />
    {hint && <small className="workspace-muted">{hint}</small>}
  </div>;
});
