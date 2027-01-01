// Read the complete bounded collection for geographic map views. Registry
// list views use the same endpoint and retain their own page window.
export async function loadAllZones(request) {
  const zones = [];
  const limit = 100;
  let total;
  let editable = true;
  do {
    const page = await request(`zones?limit=${limit}&offset=${zones.length}`);
    if (!Array.isArray(page.zones) || !Number.isInteger(page.total) || page.total < zones.length + page.zones.length || page.zones.length > limit) {
      throw new Error("Invalid zone collection page.");
    }
    total = page.total;
    editable = editable && page.editable !== false;
    if (!page.zones.length && zones.length < total) throw new Error("Incomplete zone collection.");
    zones.push(...page.zones);
  } while (zones.length < total);
  if (new Set(zones.map(zone => zone.id)).size !== zones.length) throw new Error("Zone collection changed. Try Refresh.");
  return { zones, editable };
}
