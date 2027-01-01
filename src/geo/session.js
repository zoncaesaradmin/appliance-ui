import { clearAuth } from "../auth.ts";
import { workspaceSignInPath } from "../lib/workspace.ts";

export function requireGeoOperator(session) {
  if (session.operatorMember === false) {
    returnToGeoSignIn();
    const error = new Error("Operator sign-in required.");
    error.status = 401;
    throw error;
  }
  return session;
}

export function returnToGeoSignIn() {
  clearAuth();
  const { pathname, search, hash } = window.location;
  window.location.replace(workspaceSignInPath("/operator/login", pathname + search + hash));
}

export function redirectIfGeoSessionExpired(error) {
  if (error?.status !== 401) return false;
  returnToGeoSignIn();
  return true;
}
