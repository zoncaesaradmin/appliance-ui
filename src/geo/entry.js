if (window.location.pathname === "/operator/geo/zones") {
  await import("./records.js");
} else if (window.location.pathname === "/operator/geo/snapshots") {
  await import("./snapshots.js");
} else {
  await import("./main.js");
}
