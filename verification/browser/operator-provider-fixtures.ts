import type { Route } from "@playwright/test";
import type { components } from "../../src/openapi-types";

type ProviderSummary = components["schemas"]["ProviderSummary"];
type Zonity = components["schemas"]["OperatorZonityAdministrator"];
type OfficeTeam = components["schemas"]["OperatorOfficeView"];

export const terraceCommons = { id: "53efcd7e-c95b-4c5a-a94b-6f7df0b937ae", name: "Terrace Commons" };
const ridgeCourt = { id: "774fe76f-1745-4e36-8f96-2fa4626d4740", name: "Ridge Court Apartments and East Courtyard Residences" };
export const assignmentPhone = "+12025550101";
export const transferPhone = "+12025550102";

export function operatorProviderFixtures(failRead: boolean, failUpdate: boolean) {
  const timestamp = "2026-12-10T05:30:00Z";
  let failedZonities = false;
  const providers: ProviderSummary[] = [{
    id: "greenwood-laundry", name: "Greenwood Laundry", provider_type: "external",
    operator_account_id: "fixture-operator", managed_zonities: [],
    description: "Doorstep pickup and return.", active: true, created_at: timestamp, updated_at: timestamp
  }, {
    id: "ridge-court-administration", name: "Ridge Court Administration", provider_type: "internal",
    operator_account_id: "fixture-operator", managed_zonities: [ridgeCourt],
    description: "", active: true, created_at: timestamp, updated_at: timestamp
  }, {
    id: "lakeside-repairs", name: "Lakeside Repairs", provider_type: "external",
    operator_account_id: "fixture-operator", managed_zonities: [],
    description: "", active: false, created_at: timestamp, updated_at: timestamp
  }];
  const terrace: Zonity = { ...terraceCommons, revision: "unassigned" };
  const ridge: Zonity = { ...ridgeCourt, provider_name: "Ridge Court Administration", revision: "ridge-court:2" };

  const teams = new Map<string, OfficeTeam>([
    [terrace.id,{zonity:terraceCommons,members:[],apps:["bills"],requests:[{id:"resident-appointment",zonity_id:terrace.id,user_id:"resident-one",phone:assignmentPhone,role:"admin",status:"pending",requester_audience:"member",requested_at:timestamp}]}],
    [ridge.id,{zonity:ridgeCourt,members:[{user_id:"ridge-admin",phone:transferPhone,role:"admin",eligible:true}],apps:[],requests:[]}]
  ]);
  return async (route: Route, url: URL) => {
    const request = route.request();
    const reply = async (json: unknown, status = 200) => {
      await route.fulfill({ status, json });
      return true;
    };
    const method = request.method();
    if (url.pathname === "/api/v1/operator/providers" && method === "GET") {
      if (failRead) { failRead = false; return reply({ title: "Provider network unavailable" }, 503); }
      return reply({ providers });
    }
    if (url.pathname === "/api/v1/operator/providers/zonity-office") {
      const team = teams.get(url.searchParams.get("zonity_id") || "");
      if (!team) return reply({title:"Unknown Zonity"},404);
      if(method==="GET") return reply(team);
      const body:components["schemas"]["OperatorOfficeAction"]=request.postDataJSON();
      if(body.action==="appoint"){
        if(body.phone!==assignmentPhone && body.phone!==transferPhone) return reply({title:"The administrator must be an active member of this Zonity."},403);
        team.members.push({user_id:"direct-appointment",phone:body.phone,role:body.role!,eligible:true});
      } else if(body.action==="revoke"){
        team.members=team.members.filter(member=>member.user_id!==body.user_id);
      } else {
        const appointment=team.requests.find(request=>request.id===body.request_id);
        if(!appointment)return reply({title:"Appointment decision changed"},409);
        if(body.action==="approve")team.members.push({user_id:appointment.user_id,phone:appointment.phone!,role:appointment.role,eligible:true});
        team.requests=team.requests.filter(request=>request.id!==body.request_id);
      }
      return reply(team);
    }
    if (url.pathname !== "/api/v1/operator/providers/zonity-administrators") return undefined;
    if (method === "GET") {
      if (failUpdate && !failedZonities) {
        failedZonities = true;
        return reply({ title: "Zonity search unavailable" }, 503);
      }
      const term = url.searchParams.get("q")?.toLowerCase() || "";
      const matches = [terrace, ridge].filter(zone => zone.name.toLowerCase().includes(term));
      const offset = Number(url.searchParams.get("offset") || "0");
      return reply({
        zonities: matches.slice(offset, offset + 1),
        ...(offset ? { previous_offset: 0 } : {}),
        ...(matches.length > offset + 1 ? { next_offset: offset + 1 } : {})
      });
    }
    return undefined;
  };
}
