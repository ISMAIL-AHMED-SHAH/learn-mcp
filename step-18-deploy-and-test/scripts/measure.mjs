// How long does a call take, from here? The same question ten times, one after another, as test user a on staging.
// It only reads. RELEASE.md uses it to decide if the Worker should run near the database.
//   node scripts/measure.mjs        after a sign-in: node scripts/login.mjs a
import { connectAs } from "./mcp.mjs";

const client = await connectAs("a");
const times = [];
// The first call wakes the database and is not counted.
for (let i = 0; i <= 10; i++) {
  const started = performance.now();
  const result = await client.callTool({ name: "get_sales_summary", arguments: { group_by: "month", from_date: "2026-01-01", to_date: "2026-06-30" } });
  if (result.isError) throw new Error(result.content[0]?.text);
  if (i > 0) times.push(Math.round(performance.now() - started));
}
await client.close();
times.sort((a, b) => a - b);
console.log(`ms: ${times.join(" ")}\nmedian: ${Math.round((times[4] + times[5]) / 2)} ms`);
