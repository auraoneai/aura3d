// Compact JSON of these tuples is the archive identity shared by the installed
// consumer, closure ledger and production evidence. Plan order is immaterial.
export function archiveSet(packages) {
  if (!Array.isArray(packages) || !packages.length) throw new Error("Missing candidate packages");
  const names = new Set();
  return packages.map(({ name, version, sha256 }) => {
    if (typeof name !== "string" || !name || names.has(name) || typeof version !== "string" || !version ||
        typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error("Invalid candidate package");
    names.add(name);
    return [name, version, sha256];
  }).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}
