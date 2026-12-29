import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ResourceBoundary } from "../../platform/ResourceBoundary";
import { ProviderContextBoundary } from "./ProviderContext";
import { ProviderProfilePage } from "./ProfilePage";

const contextPath = "/api/provider/v1/provider/me";
const createPath = "/api/provider/v1/provider/providers";
const zonities = [
  { id: "63e48bb0-3f3a-4400-b97b-bb59ce77ab28", name: "North Court" },
  { id: "20bf3484-cd69-4377-97f4-2cd6fd517525", name: "South Court" }
];
const internalProfile = {
  id: "internal-provider", operator_account_id: "operator-one", provider_type: "internal",
  name: "South Court Administration", description: "", managed_zonities: [zonities[1]], active: true, created_at: "", updated_at: ""
};
const emptyContext = { user_id: "staff", providers: [] };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

let element: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);

});
afterEach(() => {
  act(() => root.unmount());
  element.remove();
  vi.unstubAllGlobals();
});

async function render(choosingWorkType = false) {
  await act(async () => root.render(<ResourceBoundary audience="provider">
    <ProviderContextBoundary allowUnselectedProvider><ProviderProfilePage choosingWorkType={choosingWorkType} /></ProviderContextBoundary>
  </ResourceBoundary>));
}
async function click(label: string) {
  const button = Array.from(element.querySelectorAll("button")).find((item) => item.textContent === label);
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
async function enterName(name: string) {
  const input = element.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function choose(label: string, value: string) {
  const field = [...element.querySelectorAll("label")].find(item => item.firstChild?.textContent === label)!;
  const select = field.querySelector("select")!;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("registers a first-time Service Provider from the Profile work type choice", async () => {
  const profile = { ...internalProfile, id: "external-provider", provider_type: "external", name: "Greenwood Laundry", managed_zonities: [] };
  let created = false;
  const fetchMock = vi.fn(async (path: string, init: RequestInit) => {
    if (path === contextPath) return json(created ? { ...emptyContext, providers: [profile], role: "provider-admin" } : emptyContext);
    if (path === createPath && init.method === "POST") {
      expect(JSON.parse(String(init.body))).toEqual({ name: profile.name, description: "" });
      created = true;
      return json(profile, 201);
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);

  await render(true);
  expect(element.querySelector("select")?.value).toBe("");
  expect(element.querySelector("input")).toBeNull();
  await choose("Work type", "external");
  await enterName(profile.name);
  await click("Save provider profile");

  expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([contextPath, createPath, contextPath]);
  expect(element.querySelector("dl")?.textContent).toContain("Service Provider");
  expect(element.querySelector("select")).toBeNull();
});

it("opens the operator-approved Admin Team workflow for a resident", async () => {
  const fetchMock = vi.fn(async (path: string) => {
    if (path === contextPath) return json(emptyContext);
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  await render(true);
  await choose("Work type", "internal");
  expect(element.querySelector('a[href="/provider/office"]')).not.toBeNull();
  expect(element.querySelector('button[type="submit"]')).toBeNull();
  expect(fetchMock.mock.calls.map(([path])=>path)).toEqual([contextPath]);
});

it("allows external registration after an internal provider has been set up", async () => {
  const external = { ...internalProfile, id: "external-provider", name: "Water Delivery", provider_type: "external", managed_zonities: [] };
  let created = false;
  const fetchMock = vi.fn(async (path: string, init: RequestInit) => {
    if (path === contextPath) return json({ ...emptyContext, role: "provider-admin", providers: created ? [internalProfile, external] : [internalProfile] });
    if (path === contextPath + "?provider_id=" + external.id) return json({...emptyContext,role:"provider-admin",providers:[internalProfile,external],selected_provider_id:external.id});
    if (path === "/api/provider/v1/provider/providers" && init.method === "POST") {
      created = true;
      return json(external, 201);
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  await render();
  await click("Become Provider");
  expect(element.querySelector<HTMLInputElement>("input")?.value).toBe("");
  await enterName("Water Delivery");
  await click("Save provider profile");
  const writes = fetchMock.mock.calls.filter(([, init]) => init.method === "POST");
  expect(writes).toHaveLength(1);
  expect(JSON.parse(String(writes[0][1].body))).toEqual({ name: "Water Delivery", description: "" });
  expect([...element.querySelectorAll("option")].map(option => option.textContent)).toEqual(["Choose a provider", "South Court Administration", "Water Delivery"]);
  expect(element.querySelector<HTMLInputElement>("input")?.value).toBe("Water Delivery");
});

it("keeps a Service Provider from opening a second work type", async () => {
  const profile = { ...internalProfile, id:"external-provider",name:"Water Delivery",provider_type:"external",managed_zonities:[] };
  vi.stubGlobal("fetch",vi.fn(async (path:string)=>{
    if(path===contextPath)return json({...emptyContext,providers:[profile],role:"provider-admin"});
    throw new Error(`Unexpected request: ${path}`);
  }));
  await render();
  expect(element.textContent).not.toContain("Set up Zonity Admin Team");
  expect(element.querySelector('input')?.value).toBe("Water Delivery");
});

it("shows the saved internal profile without an editor, even when an old description exists", async () => {
  const fetchMock = vi.fn(async (path: string) => {
    if (path === contextPath) return json({
      ...emptyContext, providers: [{ ...internalProfile, description: "Resident services" }], role: "provider-admin",
    });
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  await render();
  expect(Array.from(element.querySelectorAll("dl dd"), item => item.textContent))
    .toEqual(["Zonity Admin Team", "South Court"]);
  expect(element.querySelector("form, textarea")).toBeNull();
  expect(element.textContent).not.toMatch(/Resident services|Save provider profile/);
  expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([contextPath]);
});
