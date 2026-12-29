import { useState, type FormEvent } from "react";
import { requestWithSession, requestBlobWithSession } from "../../platform/api/session";
import { requestJSON } from "../../platform/api/transport";
import { useAction, useResource } from "../../platform/useResource";
import {
  ResourceState,
  ActionFeedback,
} from "../../platform/components/AsyncFeedback";
import { WorkspacePageHeading } from "../../platform/components/WorkspacePageHeading";
import { randomUUID } from "../../lib/randomUUID";
import { workspaceApps } from "../../offerings/MiniAppLinks";
import { createProviderOfferingsClient } from "../provider/api/offerings";

type Option = {
  id: string;
  label: string;
  recipient_name: string;
  upi_id: string;
  apps: string[];
  enabled: boolean;
  revision: number;
};
type Payable = {
  id: string;
  payee_kind: "provider" | "office";
  payee_id: string;
  app: string;
  business_ref: string;
  customer_id: string;
  purpose: string;
  payee_name: string;
  due_minor: number;
  partial: boolean;
};
type Receipt = {
  id: string;
  amount_minor: number;
  method: string;
  option_id?: string;
  upi_id?: string;
  recipient_name?: string;
  state: "started" | "reported" | "confirmed" | "reversed";
  origin: string;
  initiated_by: string;
  initiated_at: string;
  reference?: string;
  confirmed_by?: string;
  confirmation?: string;
  confirmed_at?: string;
  has_evidence: boolean;
};
type View = { context: Payable; options: Option[]; receipts: Receipt[] };
type PaymentEvent = { kind: string; actor: string; source: string; at: string };
type Credit = {
  id: string;
  reference: string;
  amount_minor: number;
  option_id: string;
  receipt_id?: string;
  received_at: string;
};
const customerBase = "/api/offering/v1/payments/";
const money = (minor: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    minor / 100,
  );
const amountMinor = (raw: string) =>
  /^\d+(?:\.\d{1,2})?$/.test(raw) ? Math.round(Number(raw) * 100) : 0;
const isOperator = (path: string) => path.startsWith("/api/v1/operator/zonity-apps/");
const get = <T,>(path: string, signal?: AbortSignal) =>
  (isOperator(path) ? requestWithSession<T> : requestJSON<T>)("", path, { credentials: "same-origin", signal });
const post = <T,>(path: string, body: unknown) =>
  (isOperator(path) ? requestWithSession<T> : requestJSON<T>)("", path, {
    method: "POST",
    credentials: "same-origin",
    body,
  });
function bytes(file: File): Promise<string> {
  if (file.size > 2 * 1024 * 1024)
    return Promise.reject(new Error("Choose an image up to 2 MB."));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
function receiptStatus(receipt: Receipt) {
  return receipt.state === "confirmed"
    ? "Payment confirmed"
    : receipt.state === "reversed"
      ? "Reversed"
      : receipt.state === "reported"
        ? "Awaiting confirmation"
        : "Payment started";
}

export function CustomerPaymentPage({ id }: { id: string }) {
  const base = customerBase + encodeURIComponent(id);
  const view = useResource((signal) => get<View>(base, signal), {
    key: ["customer", "payment", id],
  });
  const action = useAction();
  const [optionID, selectOption] = useState("");
  const [amount, setAmount] = useState("");
  const [attempt, setAttempt] = useState<{ receipt: Receipt; uri: string }>();
  const [key, setKey] = useState(randomUUID);
  const [reference, setReference] = useState("");
  const [screenshot, setScreenshot] = useState<File>();
  const data = view.data;
  const selected =
    data?.options.find((o) => o.id === optionID) ??
    (data?.options.length === 1 ? data.options[0] : undefined);
  const due = data?.context.due_minor ?? 0;
  const payableAmount = amount ? amountMinor(amount) : due;
  const back =
    workspaceApps("customer").find((app) => app.id === data?.context.app)
      ?.path ?? "/app";
  const valid =
    !!selected &&
    payableAmount > 0 &&
    payableAmount <= due &&
    !view.error &&
    !action.working;
  const resumed = data?.receipts
    .slice()
    .reverse()
    .find(
      (r) =>
        r.state === "started" &&
        r.option_id === selected?.id &&
        r.amount_minor === payableAmount,
    );
  const reported = data?.receipts.some((r) => r.state === "reported");
  const current = attempt?.receipt ?? resumed;
  const reportAllowed = !action.working && (!!current || valid);
  async function start(): Promise<Receipt & { upi_uri: string }> {
    if (resumed) {
      const uri = `upi://pay?${new URLSearchParams({ pa: resumed.upi_id || "", pn: resumed.recipient_name || "", am: (resumed.amount_minor / 100).toFixed(2), cu: "INR", tr: resumed.id })}`;
      return { ...resumed, upi_uri: uri };
    }
    return post(base + "/start", {
      key,
      option_id: selected!.id,
      amount_minor: payableAmount,
    });
  }
  function report(event: FormEvent) {
    event.preventDefault();
    if (!reportAllowed || (!reference.trim() && !screenshot)) return;
    void action.run(
      async () => {
        const receipt = current ?? (await start());
        return post<Receipt>(base + "/report", {
          receipt_id: receipt.id,
          reference: reference.trim(),
          ...(screenshot
            ? { image: await bytes(screenshot), image_type: screenshot.type }
            : {}),
        });
      },
      () => {
        setReference("");
        setScreenshot(undefined);
        setAttempt(undefined);
        setKey(randomUUID());
        return view.retry();
      },
      "Payment reported. Awaiting confirmation.",
      view.retry,
    );
  }
  return (
    <section className="workspace-page">
      <WorkspacePageHeading title={data?.context.purpose || "Payment"} />
      <ResourceState {...view} label="payment" />
      {data && (
        <>
          <section className="workspace-section workspace-resource">
            <h2>{data.context.payee_name}</h2>
            <strong>Amount due {money(due)}</strong>
          </section>
          {due > 0 && (
            <section className="workspace-section workspace-resource">
              {data.options.length === 0 ? (
                <p>
                  Payment options are currently unavailable. You can pay the
                  provider directly.
                </p>
              ) : (
                <>
                  {data.options.length > 1 && (
                    <fieldset className="workspace-form">
                      <legend>Receiving account</legend>
                      {data.options.map((option) => (
                        <label className="workspace-choice" key={option.id}>
                          <input
                            type="radio"
                            name="receiving-account"
                            checked={selected?.id === option.id}
                            onChange={() => {
                              selectOption(option.id);
                              setAttempt(undefined);
                              setKey(randomUUID());
                            }}
                          />{" "}
                          {option.label} · {option.recipient_name}
                        </label>
                      ))}
                    </fieldset>
                  )}
                  {selected && (
                    <p>
                      {selected.recipient_name} · {selected.upi_id}
                    </p>
                  )}
                  {data.context.partial && (
                    <label className="workspace-field">
                      Payment amount (INR)
                      <input
                        className="workspace-input"
                        inputMode="decimal"
                        value={amount || String(due / 100)}
                        onChange={(e) => {
                          setAmount(e.target.value);
                          setAttempt(undefined);
                          setKey(randomUUID());
                        }}
                      />
                    </label>
                  )}
                  {reported ? (
                    <p>Payment reported. The provider can confirm receipt.</p>
                  ) : attempt && selected?.id === attempt.receipt.option_id ? (
                    <a className="button button--primary" href={attempt.uri}>
                      Open UPI · Pay {money(attempt.receipt.amount_minor)} via
                      UPI
                    </a>
                  ) : (
                    <button
                      className="button button--primary"
                      disabled={!valid}
                      onClick={() =>
                        void action.run(
                          start,
                          (receipt) => {
                            setAttempt({ receipt, uri: receipt.upi_uri });
                            window.location.assign(receipt.upi_uri);
                          },
                          "",
                          view.retry,
                        )
                      }
                    >
                      Pay {money(payableAmount)} via UPI
                    </button>
                  )}
                  {selected && (
                    <details>
                      <summary>Provider QR</summary>
                      <img
                        alt={`UPI QR for ${selected.recipient_name}`}
                        width={240}
                        height={240}
                        src={`${base}/qr?option_id=${encodeURIComponent(selected.id)}`}
                      />
                      <a
                        className="button button--secondary"
                        download="provider-upi.png"
                        href={`${base}/qr?option_id=${encodeURIComponent(selected.id)}`}
                      >
                        Save provider QR
                      </a>
                    </details>
                  )}
                  {!reported && (
                    <form className="workspace-form" onSubmit={report}>
                      <h2>Report payment (optional)</h2>
                      <label className="workspace-field">
                        Paste UPI reference (UTR)
                        <input
                          className="workspace-input"
                          value={reference}
                          maxLength={120}
                          onChange={(e) => setReference(e.target.value)}
                        />
                      </label>
                      <label className="workspace-field">
                        Or upload payment screenshot
                        <input
                          className="workspace-input"
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => setScreenshot(e.target.files?.[0])}
                        />
                      </label>
                      <button
                        className="button button--secondary"
                        disabled={
                          !reportAllowed || (!reference.trim() && !screenshot)
                        }
                      >
                        Submit payment details
                      </button>
                    </form>
                  )}
                </>
              )}
            </section>
          )}
          {data.receipts.length > 0 && (
            <section className="workspace-section">
              <h2>Payment status</h2>
              {data.receipts.map((receipt) => (
                <article key={receipt.id} className="workspace-resource">
                  <strong>
                    {money(receipt.amount_minor)} · {receiptStatus(receipt)}
                  </strong>
                  <p>
                    {receipt.method.toUpperCase()} ·{" "}
                    {receipt.origin === "provider"
                      ? "Recorded by provider"
                      : "Customer payment"}
                    {receipt.confirmation === "report"
                      ? " · Matched from report"
                      : receipt.confirmation === "provider"
                        ? " · Confirmed by provider"
                        : ""}
                  </p>
                  {receipt.reference && <p>Reference {receipt.reference}</p>}
                </article>
              ))}
            </section>
          )}
          <ActionFeedback {...action} />
          <a className="button button--secondary" href={back}>
            Back to{" "}
            {data.context.app === "bills"
              ? "Bills"
              : data.context.app === "water-can"
                ? "Water Can"
                : "Zonapp"}
          </a>
        </>
      )}
    </section>
  );
}

const blankOption: Option = {
  id: "",
  label: "",
  recipient_name: "",
  upi_id: "",
  apps: [],
  enabled: true,
  revision: 0,
};
function OptionEditor({
  base,
  option,
  apps,
  onSaved,
  close,
}: {
  base: (path: string) => string;
  option: Option;
  apps: { slug: string; name: string }[];
  onSaved: () => unknown;
  close: () => void;
}) {
  const [draft, setDraft] = useState(option);
  const action = useAction();
  return (
    <form
      className="workspace-form workspace-resource"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run(
          async () => post<Option>(base("options"), draft),
          onSaved,
          "Payment option saved.",
        );
      }}
    >
      <h3>
        {option.id ? "Edit UPI receiving account" : "Add UPI receiving account"}
      </h3>
      <label className="workspace-field">
        Account label
        <input
          className="workspace-input"
          required
          value={draft.label}
          maxLength={100}
          onChange={(e) => setDraft({ ...draft, label: e.target.value })}
        />
      </label>
      <label className="workspace-field">
        Recipient name
        <input
          className="workspace-input"
          required
          value={draft.recipient_name}
          maxLength={100}
          onChange={(e) =>
            setDraft({ ...draft, recipient_name: e.target.value })
          }
        />
      </label>
      <label className="workspace-field">
        UPI ID
        <input
          className="workspace-input"
          required
          value={draft.upi_id}
          onChange={(e) => setDraft({ ...draft, upi_id: e.target.value })}
        />
      </label>
      <label className="workspace-field">
        Or upload provider QR
        <input
          className="workspace-input"
          type="file"
          accept="image/png,image/jpeg"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file)
              void action.run(
                async () =>
                  post<Option>(base("options"), {
                    ...draft,
                    qr_image: await bytes(file),
                    inspect_only: true,
                  }),
                (decoded) =>
                  setDraft((current) => ({
                    ...current,
                    upi_id: decoded.upi_id,
                    recipient_name: decoded.recipient_name,
                  })),
                "Review the extracted receiving details before saving.",
              );
          }}
        />
      </label>
      <fieldset className="workspace-form">
        <legend>Available in</legend>
        {apps.map((a) => (
          <label className="workspace-choice" key={a.slug}>
            <input
              type="checkbox"
              checked={draft.apps.includes(a.slug)}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  apps: e.target.checked
                    ? [...draft.apps, a.slug]
                    : draft.apps.filter((id) => id !== a.slug),
                })
              }
            />{" "}
            {a.name}
          </label>
        ))}
      </fieldset>
      <label className="workspace-choice">
        <input
          type="checkbox"
          checked={draft.enabled}
          onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
        />{" "}
        Enabled
      </label>
      <div className="workspace-actions">
        <button className="button button--primary" disabled={action.working}>
          Save payment option
        </button>
        <button
          className="button button--secondary"
          type="button"
          onClick={close}
        >
          Cancel
        </button>
      </div>
      <ActionFeedback {...action} />
    </form>
  );
}

export function ProviderPaymentsPage({
  provider,
  zonity,
  contextID,
  canManage,
  operator = false,
}: {
  provider?: string;
  zonity?: string;
  operator?: boolean;
  contextID?: string;
  canManage: boolean;
}) {
  const query = new URLSearchParams(
    zonity ? { zonity_id: zonity } : { provider_id: provider || "" },
  );
  const base = (path: string) =>
    `${operator ? "/api/v1/operator/zonity-apps/bills/payments/" : zonity ? "/api/provider/v1/applications/bills/payments/" : "/api/provider/v1/offering/payments/"}${path}?${query}`;
  const scope = zonity || provider || "";
  const options = useResource(
    (signal) => get<Option[]>(base("options"), signal),
    { key: [operator ? "operator" : "provider", scope, "payment-options"] },
  );
  const contexts = useResource(
    (signal) => get<Payable[]>(base("contexts"), signal),
    { key: [operator ? "operator" : "provider", scope, "payment-contexts"] },
  );
  const credits = useResource(
    (signal) => get<Credit[]>(base("credits"), signal),
    { key: [operator ? "operator" : "provider", scope, "payment-credits"] },
  );
  const apps = useResource(
    async (signal) =>
      zonity
        ? [{ slug: "bills", name: "Bills" }]
        : (
            await createProviderOfferingsClient().listOperatorOfferings(
              provider!,
              signal,
            )
          )
            .filter((a) => a.enabled)
            .map((a) => ({ slug: a.slug, name: a.name })),
    { key: [operator ? "operator" : "provider", scope, "payment-apps"] },
  );
  const [editing, setEditing] = useState<Option>();
  const [selected, setSelected] = useState(contextID || "");
  const [importOption, selectImportOption] = useState("");
  const [report, setReport] = useState<File>();
  const action = useAction();
  const readyOptions = options.data ?? [];
  if (selected)
    return (
      <section className="workspace-page">
        <WorkspacePageHeading title="Collections" />
        <button
          className="button button--secondary"
          onClick={() => setSelected("")}
        >
          Back to collections
        </button>
        <ProviderCollection
          key={selected}
          base={base}
          id={selected}
          credits={credits.data ?? []}
          canManage={canManage}
          onSaved={() => {
            void credits.retry();
            void contexts.retry();
          }}
        />
      </section>
    );
  return (
    <section className="workspace-page">
      <WorkspacePageHeading title="Collections" />
      {operator && <a className="button button--secondary" href={`/operator/mini-apps/bills/?${query}`}>Back to Bills</a>}
      <section className="workspace-section">
        <h2>Payment options</h2>
        <ResourceState {...options} label="payment options" />
        {readyOptions.map((o) => (
          <article key={o.id} className="workspace-resource">
            <strong>{o.label}</strong>
            <p>
              {o.upi_id} · {o.enabled ? "Enabled" : "Disabled"}
            </p>
            <p>{o.apps.join(", ") || "No Zonapps selected"}</p>
            {canManage && (
              <button
                className="button button--secondary"
                onClick={() => setEditing(o)}
              >
                Edit
              </button>
            )}
          </article>
        ))}
        {canManage && (
          <>
            <ResourceState {...apps} label="Zonapps" />
            {editing ? (
              <OptionEditor
                key={editing.id || "new"}
                base={base}
                option={editing}
                apps={apps.data ?? []}
                close={() => setEditing(undefined)}
                onSaved={() => {
                  setEditing(undefined);
                  return options.retry();
                }}
              />
            ) : (
              <button
                className="button button--secondary"
                onClick={() =>
                  setEditing({ ...blankOption, apps: zonity ? ["bills"] : [] })
                }
              >
                Add UPI payment option
              </button>
            )}
          </>
        )}
      </section>
      <section className="workspace-section">
        <h2>Reconcile incoming payments</h2>
        <form
          className="workspace-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!report) return;
            void action.run(
              async () =>
                post(base("credits"), {
                  option_id: importOption,
                  csv: await report.text(),
                }),
              () => {
                setReport(undefined);
                return Promise.all([credits.retry(), contexts.retry()]);
              },
              "Incoming credits imported.",
            );
          }}
        >
          <label className="workspace-field">
            Receiving account
            <select
              className="workspace-input"
              required
              value={importOption}
              onChange={(e) => selectImportOption(e.target.value)}
            >
              <option value="">Choose account</option>
              {readyOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="workspace-field">
            Incoming credits CSV
            <input
              className="workspace-input"
              type="file"
              accept=".csv,text/csv"
              required
              onChange={(e) => setReport(e.target.files?.[0])}
            />
          </label>
          <small>
            Columns: reference, amount_minor, received_at (RFC3339). Include
            completed incoming credits only.
          </small>
          <button
            className="button button--primary"
            disabled={!report || !importOption || action.working}
          >
            Import report
          </button>
          <ActionFeedback {...action} />
        </form>
        <ResourceState {...credits} label="incoming credits" />
        {(credits.data ?? [])
          .filter((c) => !c.receipt_id)
          .map((c) => (
            <p key={c.id}>
              {money(c.amount_minor)} · {c.reference} · Unmatched
            </p>
          ))}
      </section>
      <section className="workspace-section">
        <h2>Payment requests</h2>
        <ResourceState {...contexts} label="payment requests" />
        {(contexts.data ?? []).map((c) => (
          <button
            key={c.id}
            className="button button--secondary"
            onClick={() => setSelected(c.id)}
          >
            {c.purpose} · {c.customer_id.slice(-8)} · {money(c.due_minor)}
          </button>
        ))}
      </section>
    </section>
  );
}
function ReceiptHistory({ url, id }: { url: string; id: string }) {
  const history = useResource((signal) => get<PaymentEvent[]>(url, signal), {
    key: ["provider", "payment-history", id],
    staleTime: 0,
  });
  const labels: Record<string, string> = {
    started: "Payment started",
    reported: "Payment reported",
    confirmed: "Payment confirmed",
    matched: "Bank credit matched",
    reversed: "Payment reversed",
  };
  return (
    <>
      <ResourceState {...history} label="payment history" />
      {history.data?.map((event, index) => (
        <p key={`${event.at}-${index}`}>
          {labels[event.kind] || event.kind} · {event.source} · {event.actor} ·{" "}
          {new Date(event.at).toLocaleString()}
        </p>
      ))}
    </>
  );
}

function ReceiptHistoryDetails({ url, id }: { url: string; id: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>Payment activity</summary>
      {expanded && <ReceiptHistory url={url} id={id} />}
    </details>
  );
}

function ProviderCollection({
  base,
  id,
  credits,
  canManage,
  onSaved,
}: {
  base: (path: string) => string;
  id: string;
  credits: Credit[];
  canManage: boolean;
  onSaved: () => void;
}) {
  const view = useResource(
    (signal) => get<View>(base(`contexts/${id}`), signal),
    { key: [isOperator(base("")) ? "operator" : "provider", "payment-context", id] },
  );
  const action = useAction();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("cash");
  const [optionID, selectOption] = useState("");
  const [reference, setReference] = useState("");
  const [key, setKey] = useState(randomUUID);
  const [receivedDate, setReceivedDate] = useState("");
  const data = view.data;
  const save = (path: string, body: object) =>
    void action.run(
      () => post(base(`contexts/${id}/${path}`), body),
      async () => {
        setKey(randomUUID());
        setReference("");
        setAmount("");
        onSaved();
        return view.retry();
      },
      "Payment updated.",
      view.retry,
    );
  return (
    <section className="workspace-section workspace-resource">
      <h2>{data?.context.purpose || "Payment"}</h2>
      <ResourceState {...view} label="payment" />
      {data && (
        <>
          <p>
            Customer {data.context.customer_id.slice(-8)} · Due{" "}
            {money(data.context.due_minor)}
          </p>
          {data.context.due_minor > 0 && (
            <form
              className="workspace-form"
              onSubmit={(e) => {
                e.preventDefault();
                save("record", {
                  key,
                  method,
                  option_id: method === "upi" ? optionID : "",
                  amount_minor: amount
                    ? amountMinor(amount)
                    : data.context.due_minor,
                  reference: method === "upi" ? reference.trim() : "",
                  ...(receivedDate
                    ? {
                        received_at: new Date(
                          receivedDate + "T00:00:00",
                        ).toISOString(),
                      }
                    : {}),
                });
              }}
            >
              <h3>Record payment received</h3>
              <label className="workspace-field">
                Amount (INR)
                <input
                  className="workspace-input"
                  inputMode="decimal"
                  readOnly={!data.context.partial}
                  value={amount || String(data.context.due_minor / 100)}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <label className="workspace-field">
                Method
                <select
                  className="workspace-input"
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                >
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                </select>
              </label>
              {method === "upi" && (
                <>
                  <label className="workspace-field">
                    Receiving account
                    <select
                      className="workspace-input"
                      value={optionID}
                      onChange={(e) => selectOption(e.target.value)}
                    >
                      <option value="">Not specified</option>
                      {data.options
                        .filter((o) => o.apps.includes(data.context.app))
                        .map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="workspace-field">
                    UPI reference (optional)
                    <input
                      className="workspace-input"
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                    />
                  </label>
                </>
              )}
              <label className="workspace-field">
                Date received (defaults to today)
                <input
                  className="workspace-input"
                  type="date"
                  value={receivedDate}
                  onChange={(e) => setReceivedDate(e.target.value)}
                />
              </label>
              <button
                className="button button--primary"
                disabled={action.working}
              >
                Confirm payment received
              </button>
            </form>
          )}
          {data.receipts.map((r) => (
            <article className="workspace-resource" key={r.id}>
              <strong>
                {money(r.amount_minor)} · {receiptStatus(r)}
              </strong>
              <p>
                {r.origin} ·{" "}
                {r.method === "external" ? "External receipt" : r.method} ·{" "}
                {r.initiated_by} · {new Date(r.initiated_at).toLocaleString()}
              </p>
              {r.confirmation && (
                <p>
                  Confirmed {r.confirmation} · {r.confirmed_by}
                  {r.confirmed_at
                    ? ` · ${new Date(r.confirmed_at).toLocaleString()}`
                    : ""}
                </p>
              )}
              {r.reference && <p>Reference {r.reference}</p>}
              {r.has_evidence && (isOperator(base("")) ?
                <button className="button button--secondary" disabled={action.working} onClick={() => void action.run(
                  () => requestBlobWithSession("", `${base(`contexts/${id}/evidence`)}&receipt_id=${r.id}`, {}),
                  blob => {
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement("a");
                    link.href = url; link.download = "payment-screenshot"; link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }, "Screenshot downloaded."
                )}>Download payment screenshot</button> :
                <a
                  href={`${base(`contexts/${id}/evidence`)}&receipt_id=${r.id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View payment screenshot
                </a>
              )}
              {(r.state === "started" || r.state === "reported") && (
                <button
                  className="button button--primary"
                  disabled={action.working}
                  onClick={() => save("confirm", { receipt_id: r.id })}
                >
                  Confirm received
                </button>
              )}
              {r.state === "confirmed" && canManage && (
                <button
                  className="button button--secondary"
                  disabled={action.working}
                  onClick={() => {
                    if (window.confirm("Record a reversal of this receipt?"))
                      save("reverse", { receipt_id: r.id });
                  }}
                >
                  Record reversal
                </button>
              )}
              {r.state !== "reversed" &&
                credits
                  .filter(
                    (c) =>
                      !c.receipt_id &&
                      c.amount_minor === r.amount_minor &&
                      c.option_id === r.option_id &&
                      (!r.reference || c.reference === r.reference),
                  )
                  .map((c) => (
                    <button
                      key={c.id}
                      className="button button--secondary"
                      disabled={action.working}
                      onClick={() =>
                        save("match", { receipt_id: r.id, credit_id: c.id })
                      }
                    >
                      Match credit {c.reference}
                    </button>
                  ))}
              <ReceiptHistoryDetails
                id={r.id}
                url={`${base(`contexts/${id}/history`)}&receipt_id=${encodeURIComponent(r.id)}`}
              />
            </article>
          ))}
          <ActionFeedback {...action} />
          <a
            className="button button--secondary"
            href={
              isOperator(base("")) ? `/operator/mini-apps/${data.context.app}/?${new URLSearchParams({zonity_id: data.context.payee_id})}` : workspaceApps("provider").find(
                (app) => app.id === data.context.app,
              )?.path
                ? `${workspaceApps("provider").find((app) => app.id === data.context.app)!.path}?${new URLSearchParams(data.context.payee_kind === "office" ? { zonity_id: data.context.payee_id } : { provider_id: data.context.payee_id })}`
                : "/provider/work"
            }
          >
            Back to Zonapp
          </a>
        </>
      )}
    </section>
  );
}
