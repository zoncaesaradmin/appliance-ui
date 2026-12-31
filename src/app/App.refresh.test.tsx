import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { loadAuth, saveAuth } from "../auth";
import { requestViewSync, resetViewSyncForTests } from "../lib/viewSync";
import { resetDomStorage } from "../test/domStorage";
import { ApiError } from "../platform/api/transport";

const api = vi.hoisted(() => ({ getSetupStatus: vi.fn(), getCapabilities: vi.fn(), getSession: vi.fn() }));
vi.mock("../lib/api", () => ({ client: api }));
vi.mock("../shell/Shell", () => ({ Shell: () => <p>Appliance console</p> }));
vi.mock("./OperatorShell", () => ({ OperatorShell: () => <p>Operator workspace</p> }));
vi.mock("./AuthLayout", () => ({ AuthLayout: () => <p>Sign in</p> }));
let element: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.resetAllMocks(); resetDomStorage(); resetViewSyncForTests();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.history.replaceState({}, "", "/home");
  saveAuth({ accessToken: "fixture-access", refreshToken: "fixture-refresh", accessExpiresAt: "" });
  api.getSetupStatus.mockResolvedValue({ initialized: true });
  api.getCapabilities.mockResolvedValue({ profile: "application-core", capabilities: [] });
  api.getSession.mockImplementation(async () => ({ operatorUserId: "admin-fixture", username: "admin", authMethod: "password", permissions: [] }));
  element = document.createElement("div"); document.body.append(element); root = createRoot(element);
});
afterEach(() => { act(() => root.unmount()); element.remove(); vi.useRealTimers(); });

it("keeps bootstrap invalidation bounded when the session response is a fresh object", async () => {
  await act(async () => root.render(<App />));
  expect(api.getSession).toHaveBeenCalledTimes(1);
  await act(async () => requestViewSync({ regions: ["shell.bootstrap"] }));
  await act(async () => {});
  expect(api.getSession).toHaveBeenCalledTimes(2);
  expect(api.getCapabilities).toHaveBeenCalledTimes(2);
  expect(element.textContent).toBe("Appliance console");
});

it("retains the current session after transient refresh failure", async () => {
  await act(async () => root.render(<App />));
  api.getSession.mockRejectedValueOnce(new ApiError(503, "Unavailable"));
  await act(async () => requestViewSync({ regions: ["shell.bootstrap"] }));
  expect(loadAuth()).not.toBeNull(); expect(element.textContent).toBe("Appliance console");
});

it("uses operator branding for explicit operator routes on a LAN host", async () => {
  window.history.replaceState({}, "", "/operator");
  await act(async () => root.render(<App />));
  expect(document.title).toBe("Zonited operator");
});

it("does not replay a prior session's bootstrap event on a fresh mount", async () => {
  requestViewSync({ regions: ["shell.bootstrap"] });
  await act(async () => root.render(<App />));
  expect(api.getSession).toHaveBeenCalledTimes(1);
  expect(api.getCapabilities).toHaveBeenCalledTimes(1);
});

it("does not clear a new login when an earlier bootstrap request returns unauthorized", async () => {
  await act(async () => root.render(<App />));
  let reject!: (reason: Error) => void;
  api.getSession.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  await act(async () => requestViewSync({ regions: ["shell.bootstrap"] }));
  saveAuth({ accessToken: "new-login", refreshToken: "new-refresh", accessExpiresAt: "" });
  await act(async () => reject(new ApiError(401, "Previous session expired")));
  expect(loadAuth()?.accessToken).toBe("new-login");
  expect(element.textContent).toBe("Appliance console");
});

it("automatically recovers a transient initial session failure without losing the login", async () => {
  vi.useFakeTimers();
  api.getSession.mockRejectedValueOnce(new ApiError(503, "Unavailable"));
  await act(async () => root.render(<App />));
  expect(element.textContent).toContain("Reconnecting automatically");
  expect(loadAuth()?.accessToken).toBe("fixture-access");
  await act(async () => vi.advanceTimersByTimeAsync(4_000));
  expect(api.getSession).toHaveBeenCalledTimes(2);
  expect(element.textContent).toBe("Appliance console");
});

it("does not retry a rejected session or discard a working login on a profile read failure", async () => {
  vi.useFakeTimers();
  api.getCapabilities.mockRejectedValueOnce(new ApiError(502, "Unavailable"));
  api.getSession.mockRejectedValueOnce(new ApiError(401, "Expired"));
  await act(async () => root.render(<App />));
  expect(loadAuth()?.accessToken).toBe("fixture-access");
  await act(async () => vi.advanceTimersByTimeAsync(4_000));
  expect(loadAuth()).toBeNull();
  expect(element.textContent).toBe("Sign in");
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(api.getSession).toHaveBeenCalledTimes(1);
});
