// SPDX-License-Identifier: CC0-1.0
// Builds deployments/sepolia-rev1.json, the record of the revision-1 Sepolia evidence run, from the relay plan
// (deployments/relay/rev1.json), what was observed on Sepolia (deployments/relay/sepolia-observed-rev1.json), the
// exact replay of both runs (deployments/relay/replay-report-rev1.json) and the source verification
// (deployments/sourcify.json, revision1).
// The read-backs are decoded from the replay, whose results are identical to Sepolia's by SHA-256.
//
//   npx ts-node --transpile-only scripts/make-sepolia-record-rev1.ts
import { Interface } from "ethers";
import * as fs from "fs";
import * as path from "path";

const ROOT = path.join(__dirname, "..");
const DIR = path.join(ROOT, "deployments", "relay");
const rd = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const plan = rd(path.join(DIR, "rev1.json"));
const seen = rd(path.join(DIR, "sepolia-observed-rev1.json"));
const replay = rd(path.join(DIR, "replay-report-rev1.json"));
const reg = new Interface(rd(path.join(ROOT, "artifacts/contracts/SwarmEntropyRegistry.sol/SwarmEntropyRegistry.json")).abi);
const METRICS: string[] = rd(path.join(ROOT, "assets/erc-8568/examples/measure-reference-v1.json")).metrics.map((m: any) => m.id);
const VALIDITY = ["NOT_REPORTED", "VALID", "UNDEFINED", "INSUFFICIENT_PRECISION", "UNSUPPORTED"];
const VERDICT = ["INCOMPARABLE", "INSUFFICIENT", "DIRECT", "ADJUSTED"];
const CSTATE = ["NONE", "CURRENT", "STALE"];
const OSTATE = ["NONE", "RECORDED", "SUPERSEDED", "WITHDRAWN"];
const SSTATE = ["NONE", "OPEN", "SEALED"];
const ROLE = ["EXTERNAL", "SWARM_ACCOUNT", "REPRESENTATIVE", "MEMBER"];
const BOUNDARY = ["UNKNOWN", "OPEN", "GATED", "CLOSED"];
const ZERO = "0x" + "0".repeat(64);
const hex = (n: number) => "0x" + n.toString(16).padStart(4, "0");

const call = (name: string) => {
  const i = plan.reads.calls.findIndex((c: any) => c.name === name);
  const r = replay.reads[i];
  if (!r || r.name !== name || !r.match) throw new Error(`read ${name} not matched`);
  return { data: plan.reads.calls[i].data, result: r.result };
};
const values = (name: string) => {
  const { data, result } = call(name);
  const [vals] = reg.decodeFunctionResult(reg.parseTransaction({ data })!.name, result);
  return Object.fromEntries(vals.map((v: any, k: number) => [METRICS[k], v.validity === 1n ? Number(v.value) : VALIDITY[Number(v.validity)]]));
};
const comparison = (name: string) => {
  const { result } = call(name);
  const [ms] = reg.decodeFunctionResult("comparisonMetrics", result);
  return Object.fromEntries(ms.map((m: any, k: number) => [METRICS[k], {
    verdict: VERDICT[Number(m.verdict)], reasonCode: hex(Number(m.reasonCode)),
    ...(Number(m.deltaValidity) === 1 ? { delta: Number(m.delta) } : {}),
    ...(m.adjustmentHash !== ZERO ? { adjustmentHash: m.adjustmentHash } : {}),
  }]));
};
const cstate = (name: string) => CSTATE[Number(reg.decodeFunctionResult("comparisonState", call(name).result)[0])];
const observation = (name: string) => {
  const o = reg.decodeFunctionResult("getObservation", call(name).result)[0];
  return { seriesId: o.seriesId, issuer: o.issuer, role: ROLE[Number(o.role)], ruleBoundary: BOUNDARY[Number(o.ruleBoundary)],
    status: OSTATE[Number(o.status)], registeredAt: Number(o.registeredAt), registeredBlock: Number(o.registeredBlock),
    ...(o.revises !== ZERO ? { revises: o.revises } : {}), ...(o.supersededBy !== ZERO ? { supersededBy: o.supersededBy } : {}) };
};
const series = (name: string) => {
  const s = reg.decodeFunctionResult("getSeries", call(name).result)[0];
  return { status: SSTATE[Number(s.status)], openedAt: Number(s.openedAt), sealedAt: Number(s.sealedAt), observationCount: Number(s.observationCount) };
};
const association = (name: string) => {
  const a = reg.decodeFunctionResult("getAssociation", call(name).result)[0];
  const e = a.ref ?? a[3];
  return { observationId: a.observationId, issuer: a.issuer, registeredAt: Number(a.registeredAt),
    ref: { kind: e.kind, version: Number(e.version), chainId: Number(e.chainId), registry: e.registry, subject: e.subject, ref: e.ref, blockNumber: Number(e.blockNumber), detailHash: e.detailHash, metricMask: "0x" + Number(e.metricMask).toString(16) } };
};
const decodeRevert = (data: string) => { const e = reg.parseError(data); return e ? `${e.name}(${e.args.map(String).join(", ")})` : data; };

const seenBy = new Map<number, any>(seen.txs.map((t: any) => [t.nonce, t]));
const txs = plan.txs.map((t: any) => {
  const s = seenBy.get(t.nonce);
  const r = replay.txs.find((x: any) => x.nonce === t.nonce);
  return { nonce: t.nonce, case: t.case, label: t.label, hash: t.hash, block: s.block, index: s.index, status: s.status === "0x1" ? 1 : 0,
    gasUsed: s.gasUsed, ...(t.contractAddress ? { contractAddress: t.contractAddress } : {}), logs: s.logs, logsMatchReplay: r.match };
});
const gasTotal = txs.reduce((a: number, t: any) => a + t.gasUsed, 0);
const caseTx = (c: string) => txs.filter((t: any) => t.case === c).map((t: any) => ({ label: t.label, hash: t.hash, block: t.block }));
const deploy = txs.find((t: any) => t.contractAddress)!;

const aAfter = values("A after: observationValues"), aInv = values("A inverted: observationValues");
const eAB = comparison("E: comparisonMetrics alpha vs beta"), eAG = comparison("E: comparisonMetrics alpha vs gamma");
const H_RGT = "sef:allocation/h-role-given-task/v1", MISMATCH = "sef:allocation/mismatch/v1";
const rev1Replay = replay.txs.filter((r: any) => r.revision === 1);

const rec = {
  network: "sepolia", chainId: 11155111, revision: 1, synthetic: true,
  note: "All counts are the synthetic fixtures of assets/erc-8568/examples; they are not measurements of real AI behaviour.",
  deployer: plan.deployer,
  method: {
    summary: "Revision 1 SwarmEntropyRegistry deployed over the revision-0 SEFMeasureRegistry, the same ERC-8447 swarms and the same ERC-8490 cycle. Transactions signed in the build session against a local replica that first replayed the revision-0 run, broadcast unchanged on Sepolia through a browser relay, then both runs replayed locally at Sepolia's block numbers and timestamps.",
    replayCheck: { script: "scripts/relay-verify-rev1.ts", transactions: replay.txs.length, revision1Transactions: rev1Replay.length, blocks: replay.replayedBlocks,
      logsIdentical: replay.txs.every((r: any) => r.match), readBacksIdentical: replay.reads.every((r: any) => r.match), probesIdentical: replay.probes.every((r: any) => r.match), allMatch: replay.allMatch },
    gasNote: "Sepolia charges state creation far above the replica's schedule. Gas used is the only field that differs.",
  },
  blocks: { first: txs[0].block, last: txs[txs.length - 1].block, timestamps: Object.fromEntries(Object.entries(seen.blocks).map(([k, v]: any) => [k, v.timestamp])) },
  contracts: {
    SwarmEntropyRegistry: { address: plan.contracts.SwarmEntropyRegistry, revision: 1, tx: deploy.hash, block: deploy.block },
    SwarmEntropyRegistryRevision0: { address: plan.contracts.SwarmEntropyRegistryRevision0, record: "deployments/sepolia.json" },
    SEFMeasureRegistry: { address: plan.contracts.SEFMeasureRegistry, record: "deployments/sepolia.json", note: "unchanged by revision 1; reused" },
    swarmRegistry8447: { address: plan.contracts.swarmRegistry8447, record: "deployments/sepolia.json" },
    meditationRegistry8490: { address: plan.contracts.meditationRegistry8490, record: "deployments/sepolia.json" },
  },
  measureId: plan.measureId,
  swarms: plan.swarms,
  gas: { total: gasTotal, deployment: deploy.gasUsed },
  cases: {
    A: { ...plan.cases.A, txs: caseTx("A"),
      expected: "H(role|task) 1000000 -> 0; inverted keeps the entropies, mismatch 0 -> 1000000",
      readBack: { after: { [H_RGT]: aAfter[H_RGT], [MISMATCH]: aAfter[MISMATCH] }, inverted: { [H_RGT]: aInv[H_RGT], [MISMATCH]: aInv[MISMATCH] } } },
    B: { ...plan.cases.B, txs: caseTx("B"),
      expected: "the ERC-8490 cycle (reported in block 12366190) is associated with the after observation; the comparison stays CURRENT and carries a confounded annotation",
      readBack: { association: association("B: getAssociation"), comparisonState: cstate("B: comparisonState") } },
    C: { ...plan.cases.C, txs: caseTx("C"),
      expected: "parent vs child INCOMPARABLE; replay ADJUSTED; a DIRECT comparison across scope rules is refused",
      readBack: { childValues: values("C child: observationValues") } },
    D: { ...plan.cases.D, txs: caseTx("D"),
      expected: "three recomputation attestations: MATCH, DIVERGENT, MATERIAL_UNAVAILABLE; the observation stays RECORDED",
      readBack: { observation: observation("D: getObservation") } },
    E: { ...plan.cases.E, txs: caseTx("E"),
      expected: "alpha vs beta: H(role|task) ADJUSTED 0x0301 delta +500000; alpha vs gamma: INSUFFICIENT 0x0202 (missing stratum)",
      readBack: { alphaVsBeta: { [H_RGT]: eAB[H_RGT] }, alphaVsGamma: { [H_RGT]: eAG[H_RGT] }, alphaVsBetaAll: eAB, alphaVsGammaAll: eAG } },
    F: { ...plan.cases.F, txs: caseTx("F"),
      expected: "after the objection and the withdrawal of all-new, the comparison old vs new reads STALE",
      readBack: { comparisonState: cstate("F: comparisonState"), withdrawnObservation: observation("F: getObservation all-new") } },
    S: { ...plan.cases.S, txs: caseTx("S"),
      expected: "after sealing, the window is corrected twice; the corrections form one chain: first and correction 1 SUPERSEDED, correction 2 RECORDED",
      readBack: { first: observation("S: getObservation first"), correction1: observation("S: getObservation correction 1"),
        correction2: observation("S: getObservation correction 2"), series: series("S: getSeries") } },
  },
  probes: plan.probes.map((p: any, i: number) => {
    const s = seen.probes[i];
    return { name: p.name, registry: p.to === plan.contracts.SwarmEntropyRegistry ? "revision 1" : "revision 0",
      expected: p.expect === "revert" ? p.error : "accepted", sepolia: s.outcome === "revert" ? decodeRevert(s.data) : "accepted",
      sepoliaData: s.data, matchesReplay: replay.probes[i].match };
  }),
  probeBlock: seen.reads.block,
  txs,
  sourceVerification: (() => {
    const v = rd(path.join(ROOT, "deployments", "sourcify.json"));
    return { service: v.service, compilerVersion: v.compilerVersion, record: "deployments/sourcify.json (revision1)",
      contracts: v.revision1.contracts.map((c: any) => ({ address: c.address, contract: c.contract.split(":")[1], match: c.match, view: c.view })) };
  })(),
};
fs.writeFileSync(path.join(ROOT, "deployments", "sepolia-rev1.json"), JSON.stringify(rec, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
console.log(JSON.stringify({
  A: rec.cases.A.readBack, B: rec.cases.B.readBack.comparisonState, Bassoc: rec.cases.B.readBack.association.ref.blockNumber,
  E: { ab: eAB[H_RGT], ag: eAG[H_RGT] }, F: rec.cases.F.readBack.comparisonState, S: rec.cases.S.readBack, gas: rec.gas, blocks: [rec.blocks.first, rec.blocks.last],
  probes: rec.probes.map((p: any) => [p.name, p.expected, p.sepolia, p.matchesReplay]),
}, null, 1));
