import { useState } from "react";
import { ResourceState } from "../../platform/components/AsyncFeedback";
import { useResource } from "../../platform/useResource";
import { commerceAPI, money, type WaterKhataOverview as Overview } from "./api";
import { KhataAmountTotals, KhataCanTotals, PeriodPicker, WaterKhata } from "./WaterKhata";

type Customer = Overview["customers"][number];
const pageSize = 50;

export function WaterKhataOverview({ provider, canRecord }: { provider: string; canRecord: boolean }) {
  const [period, setPeriod] = useState<{ month: string; current: string }>();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<{ orderID: string; opener: HTMLElement }>();
  const month = period && period.month !== period.current ? period.month : "";
  const overview = useResource(signal => commerceAPI.waterKhataOverview(provider, month, search, offset, signal),
    { key: ["provider", "water-khata-overview", provider, month, search, offset], staleTime: 0 });
  const data = overview.data;
  const current = data?.current_month ?? period?.current;
  const chosenMonth = data?.month ?? period?.month;

  function selectPage(next: number) {
    if (data) setPeriod({ month: data.month, current: data.current_month });
    setOffset(next);
  }

  return <section className="workspace-page offering-menu-stack">
    <h1>Water Can khata</h1>
    {chosenMonth && current && <PeriodPicker month={chosenMonth} current={current} disabled={overview.refreshing}
      onSelect={next => { setPeriod({ month: next, current }); setOffset(0); }} />}
    <ResourceState {...overview} label="Water Can khata" />
    {data && <>
      <section className="workspace-resource offering-menu-stack" aria-label="Monthly totals">
        <h2>Monthly totals</h2>
        <p className="workspace-muted">{data.customer_count} {data.customer_count === 1 ? "customer" : "customers"}</p>
        <div className="water-khata-summary-grid">
          <div className="offering-menu-stack">
            <h3>Payments and demand</h3>
            {data.totals.map(account => <KhataAmountTotals key={account.currency} account={account} />)}
            {!data.totals.length && <p>No monthly charges or outstanding payment balances.</p>}
          </div>
          <div className="offering-menu-stack">
            <h3>Can balance</h3>
            <KhataCanTotals inventory={data.can_inventory} combined />
          </div>
        </div>
      </section>
      <section className="workspace-resource offering-menu-stack">
        <h2>Delivered items</h2>
        {data.items.length ? <table className="workspace-table water-khata-item-table" aria-label="Delivered item totals">
          <thead><tr><th scope="col">Item</th><th scope="col">Delivered</th><th scope="col">Demand</th></tr></thead>
          <tbody>{data.items.map(item => <tr key={`${item.item_id}:${item.currency}`}>
            <th scope="row">{item.name}</th><td>{item.cans}</td><td>{money(item.charges_minor, item.currency)}</td>
          </tr>)}</tbody>
        </table> : <p className="workspace-muted">No deliveries recorded this month.</p>}
      </section>
      <section className="offering-menu-stack" aria-label="Customer statements">
        <h2>Customers</h2>
        <form className="workspace-actions water-khata-search" onSubmit={event => {
          event.preventDefault();
          if (data) setPeriod({ month: data.month, current: data.current_month });
          setSearch(searchInput.trim());
          setOffset(0);
        }}>
          <label className="workspace-field">Search customers
            <input type="search" className="workspace-input" value={searchInput} maxLength={128}
              placeholder="Delivery address or order reference" onChange={event => setSearchInput(event.target.value)} />
          </label>
          <button type="submit" className="button button--secondary" disabled={overview.refreshing}>Search</button>
        </form>
        {data.customers.length ? <ul className="offering-menu-list" aria-label="Customers with Khata activity">
          {data.customers.map(customer => <CustomerRow key={customer.order_id} customer={customer}
            disabled={!!overview.error} onOpen={(orderID, opener) => setSelected({ orderID, opener })} />)}
        </ul> : <p className="workspace-muted">{search ? "No customers match your search." : "No customer Khata activity for this period."}</p>}
        {(offset > 0 || offset + data.customers.length < data.matching_customers) && <div className="workspace-actions">
          <button type="button" className="button button--secondary" disabled={!offset || overview.refreshing}
            onClick={() => selectPage(Math.max(0, offset - pageSize))}>Previous customers</button>
          <button type="button" className="button button--secondary" disabled={offset + data.customers.length >= data.matching_customers || overview.refreshing}
            onClick={() => selectPage(offset + pageSize)}>Next customers</button>
        </div>}
      </section>
    </>}
    {selected && <WaterKhata provider={provider} orderID={selected.orderID} canRecord={canRecord} opener={selected.opener}
      initialMonth={chosenMonth} onChanged={() => { void overview.retry(); }} onClose={() => setSelected(undefined)} />}
  </section>;
}

function CustomerRow({ customer, disabled, onOpen }: {
  customer: Customer; disabled: boolean; onOpen: (orderID: string, opener: HTMLElement) => void;
}) {
  const reference = `Order ${customer.order_reference.slice(0, 8).toUpperCase()}`;
  const title = customer.fulfillment_details || reference;
  return <li className="workspace-resource offering-menu-stack water-khata-customer">
    <div><h3>{title}</h3>{customer.fulfillment_details && <p className="workspace-muted">{reference}</p>}</div>
    {customer.accounts.map(account => <div key={account.currency} className="water-khata-customer-account">
      <dl className="water-khata-totals water-khata-customer-totals">
        <div><dt>Monthly demand</dt><dd>{money(account.charges_minor, account.currency)}</dd></div>
        <div><dt>Balance due</dt><dd>{money(account.balance_minor, account.currency)}</dd></div>
      </dl>
      <button type="button" className="button button--secondary" disabled={disabled}
        aria-label={`Customer khata${customer.accounts.length > 1 ? ` (${account.currency})` : ""} for ${title}`}
        onClick={event => onOpen(account.order_id, event.currentTarget)}>Customer khata{customer.accounts.length > 1 ? ` (${account.currency})` : ""}</button>
    </div>)}
    {customer.can_inventory.tracked && <dl className="water-khata-totals water-khata-customer-totals">
      <div><dt>Cans delivered</dt><dd>{customer.can_inventory.delivered_cans}</dd></div>
      <div><dt>Empty cans returned</dt><dd>{customer.can_inventory.returned_cans}</dd></div>
      <div><dt>Cans with customer</dt><dd>{customer.can_inventory.cans_with_customer}</dd></div>
    </dl>}
    {!customer.accounts.length && <div><button type="button" className="button button--secondary" disabled={disabled}
      aria-label={`Customer khata for ${title}`} onClick={event => onOpen(customer.order_id, event.currentTarget)}>Customer khata</button></div>}
  </li>;
}
