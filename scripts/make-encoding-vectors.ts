// SPDX-License-Identifier: CC0-1.0
// Writes assets/erc-8568/vectors/encoding-vectors.json from the example manifests through the TypeScript client.
// The Python client re-derives every entry (scripts/check-encoding-vectors.py); the Hardhat tests re-derive the on-chain ids.
import * as fs from "fs";
import * as path from "path";
import { recompute, measureId, tag, tableHash, countsCommitment, evidenceCommitment } from "../clients/ts/sef-recompute";

const EX = path.join(__dirname, "..", "assets", "erc-8568", "examples");
const load = (f: string) => JSON.parse(fs.readFileSync(path.join(EX, f), "utf8"));
const descriptor = load("measure-reference-v1.json");
const manifests = fs.readdirSync(EX).filter((f) => f.startsWith("case-")).sort();
const entries = manifests.map((f) => {
  const r = recompute(descriptor, load(f));
  return { manifest: f, countsCommitment: r.countsCommitment, evidenceCommitment: r.evidenceCommitment, resultsCommitment: r.resultsCommitment, values: r.values, validity: r.validity };
});
const out = {
  note: "Byte-level vectors. Every identifier is keccak256(abi.encode(...)) over the fixed types of ERC Section 6; descriptorHash is SHA-256 over the JCS form of the descriptor document.",
  domainTags: Object.fromEntries(["sef.type.measure.v1", "sef.type.series.v1", "sef.type.observation.v1", "sef.type.comparison.v1", "sef.type.recomputation.v1", "sef.type.association.v1", "sef.type.annotation.v1", "sef.commit.counts.v1", "sef.commit.evidence.v1", "sef.commit.results.v1"].map((s) => [s, tag(s)])),
  metricIds: Object.fromEntries(descriptor.metrics.map((m: any) => [m.id, tag(m.id)])),
  algorithmIds: Object.fromEntries(["sef:joint-counts/v1", "sef:share/v1", "sef:composition-decomposition/v1", "sef:paired-decomposition/v1"].map((s) => [s, tag(s)])),
  measure: { file: "measure-reference-v1.json", ...measureId(descriptor) },
  tableHashExample: {
    description: "tableHash('allocation', [task:[task-1,task-2], role:[role-1..role-4]], shape [2,4], counts [3,3,3,3,4,0,0,0], eligible 16, unknown 0)",
    value: tableHash("allocation", [["task", ["task-1", "task-2"]], ["role", ["role-1", "role-2", "role-3", "role-4"]]], [2, 4], [3, 3, 3, 3, 4, 0, 0, 0], 16, 0),
  },
  emptyEvidenceCommitment: evidenceCommitment([]),
  emptyCountsCommitment: countsCommitment([]),
  manifests: entries,
  negative: {
    oneCellChanged: { base: "case-e-swarm-alpha.json", change: "allocation[0][0] 3 -> 2", countsCommitment: (() => { const m = load("case-e-swarm-alpha.json"); m.tables[0].counts[0][0] = 2; return recompute(descriptor, m).countsCommitment; })() },
    axisOrderSwapped: { base: "case-e-swarm-alpha.json", change: "role labels reversed with the columns", countsCommitment: (() => { const m = load("case-e-swarm-alpha.json"); m.axes.role = [...m.axes.role].reverse(); m.tables[0].counts = m.tables[0].counts.map((r: number[]) => [...r].reverse()); return recompute(descriptor, m).countsCommitment; })() },
  },
};
fs.writeFileSync(path.join(__dirname, "..", "assets", "erc-8568", "vectors", "encoding-vectors.json"), JSON.stringify(out, null, 2) + "\n");
console.log("wrote encoding-vectors.json with", entries.length, "manifests");
