// Did the model choose the right tool, with the right arguments? No network here, so test/evals.spec.ts tests it.

// An app does not show the model a tool that only a widget may call.
export const forModel = (tools) => tools.filter((t) => t._meta?.ui?.visibility?.includes("model") ?? true);

// The expected value is a part of the real one: the model may send more fields. Text is compared without upper
// and lower case. { "has": "x" } means: the text contains x.
export function matches(expected, actual) {
  if (Array.isArray(expected)) return Array.isArray(actual) && expected.every((e) => actual.some((a) => matches(e, a)));
  if (typeof expected === "object" && expected !== null) {
    if (typeof expected.has === "string") return typeof actual === "string" && actual.toLowerCase().includes(expected.has.toLowerCase());
    return typeof actual === "object" && actual !== null && Object.entries(expected).every(([key, value]) => matches(value, actual[key]));
  }
  if (typeof expected === "string") return typeof actual === "string" && actual.trim().toLowerCase() === expected.toLowerCase();
  return expected === actual;
}

// calls: [{ name, input }], in the order the model made them. Only the first counts: a second, different call can
// be a sensible follow-up, but a wrong first one is what the user would see.
export function judge(test, calls) {
  const [first] = calls;
  if (test.tools.length === 0) return first ? { pass: false, why: `should call no tool, called ${first.name}` } : { pass: true, why: "" };
  if (!first) return { pass: false, why: "called no tool" };
  if (!test.tools.includes(first.name)) return { pass: false, why: `called ${first.name}` };
  if (!matches(test.arguments ?? {}, first.input)) return { pass: false, why: `right tool, other arguments: ${JSON.stringify(first.input)}` };
  return { pass: true, why: "" };
}
