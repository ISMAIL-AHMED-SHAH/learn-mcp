// Which version gets how much traffic? No network here, so test/release.spec.ts tests it.
// A deployment is { versions: [{ version_id, percentage }] }. The newest one is first in the list.

export function listOf(answer, key) {
  const list = Array.isArray(answer) ? answer : (answer?.[key] ?? answer?.items ?? answer?.result);
  if (!Array.isArray(list)) throw new Error("cf answered with something else than a list. Did its output change?");
  return list;
}

const only = (deployment) => (deployment?.versions.length === 1 ? deployment.versions[0].version_id : undefined);

export function split(deployments, version, percent) {
  if (!deployments.length) throw new Error("Nothing is live yet. The first release is deployed by hand (SETUP.md).");
  const live = only(deployments[0]);
  if (!live) throw new Error("Another release is still halfway. Finish it or roll it back first.");
  if (live === version) throw new Error("This version already has all the traffic.");
  return [{ version_id: version, percentage: percent }, { version_id: live, percentage: 100 - percent }];
}

// The last version that had all the traffic, before the one that is live now.
// Halfway through a release that is the old one, which still has the 90 percent.
export function rollbackTarget(deployments) {
  const now = only(deployments[0]);
  const target = deployments.map(only).find((version) => version && version !== now);
  if (!target) throw new Error("There is no older version to go back to.");
  return target;
}

export const describe = (deployments) =>
  deployments.slice(0, 5).map((d) => `${d.created_on}  ${d.versions.map((v) => `${v.percentage}% ${v.version_id}`).join("  ")}`).join("\n") || "Nothing is live yet.";
