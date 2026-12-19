// SPDX-License-Identifier: CC0-1.0
// Builds deployments/sepolia.json from the relay plan (deployments/relay/phase-3.json), what was observed on
// Sepolia (deployments/relay/sepolia-observed.json), the exact replay (deployments/relay/replay-report.json) and the
// source verification (deployments/sourcify.json).
// The read-backs are decoded from the replay, whose results are identical to Sepolia's by SHA-256.
//
//   npx ts-node --transpile-only scripts/make-sepolia-record.ts
import { Interface } from "ethers";
import * as fs from "fs";
import * as path from "path";

const ROOT = path.join(__dirname, "..");
const DIR = path.join(ROOT, "deployments", "relay");
const rd = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const plan = rd(path.join(DIR, "phase-3.json"));
const seen = rd(path.join(DIR, "sepolia-observed.json"));
const replay = rd(path.join(DIR, "replay-report.json"));
const reg = new Interface(rd(path.join(ROOT, "artifacts/contracts/SwarmEntropyRegistry.sol/SwarmEntropyRegistry.json")).abi);
const METRICS: string[] = rd(path.join(ROOT, "assets/erc-8568/examples/measure-reference-v1.json")).metrics.map((m: any) => m.id);
const VALIDITY = ["NOT_REPORTED", "VALID", "UNDEFINED", "INSUFFICIENT_PRECISION", "UNSUPPORTED"];
const VERDICT = ["INCOMPARABLE", "INSUFFICIENT", "DIRECT", "ADJUSTED"];
const CSTATE = ["NONE", "CURRENT", "STALE"];
const OSTATE = ["NONE", "RECORDED", "SUPERSEDED", "WITHDRAWN"];
const ROLE = ["EXTERNAL", "SWARM_ACCOUNT", "REPRESENTATIVE", "MEMBER"];
const BOUNDARY = ["UNKNOWN", "OPEN", "GATED", "CLOSED"];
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
    ...(m.adjustmentHash !== "0x" + "0".repeat(64) ? { adjustmentHash: m.adjustmentHash } : {}),
  }]));
};
const cstate = (name: string) => CSTATE[Number(reg.decodeFunctionResult("comparisonState", call(name).result)[0])];
const observation = (name: string) => {
  const o = reg.decodeFunctionResult("getObservation", call(name).result)[0];
  return { seriesId: o.seriesId, issuer: o.issuer, role: ROLE[Number(o.role)], ruleBoundary: BOUNDARY[Number(o.ruleBoundary)],
    status: OSTATE[Number(o.status)], registeredAt: Number(o.registeredAt), registeredBlock: Number(o.registeredBlock) };
};
const association = (name: string) => {
  const a = reg.decodeFunctionResult("getAssociation", call(name).result)[0];
  const e = a.ref ?? a[3];
  return { observationId: a.observationId, issuer: a.issuer, registeredAt: Number(a.registeredAt),
    ref: { kind: e.kind, version: Number(e.version), chainId: Number(e.chainId), registry: e.registry, subject: e.subject, ref: e.ref, blockNumber: Number(e.blockNumber), detailHash: e.detailHash, metricMask: "0x" + Number(e.metricMask).toString(16) } };
};

const seenBy = new Map<number, any>(seen.txs.map((t: any) => [t.nonce, t]));
const txs = plan.txs.map((t: any) => {
  const s = seenBy.get(t.nonce);
  const r = replay.txs.find((x: any) => x.nonce === t.nonce);
  return { nonce: t.nonce, case: t.case, label: t.label, hash: t.hash, block: s.block, index: s.index, status: s.status === "0x1" ? 1 : 0,
    gasUsed: s.gasUsed, ...(t.contractAddress ? { contractAddress: t.contractAddress } : {}), logs: s.logs, logsMatchReplay: r.match };
});
const gasTotal = txs.reduce((a: number, t: any) => a + t.gasUsed, 0);
const gasDeploy = txs.filter((t: any) => t.contractAddress).reduce((a: number, t: any) => a + t.gasUsed, 0);
const byLabel = (l: string) => txs.find((t: any) => t.label === l)!;
const caseTx = (c: string) => txs.filter((t: any) => t.case === c).map((t: any) => ({ label: t.label, hash: t.hash, block: t.block }));

const aAfter = values("A after: observationValues"), aInv = values("A inverted: observationValues");
const eAB = comparison("E: comparisonMetrics alpha vs beta"), eAG = comparison("E: comparisonMetrics alpha vs gamma");
const H_RGT = "sef:allocation/h-role-given-task/v1", MISMATCH = "sef:allocation/mismatch/v1";

const rec = {
  network: "sepolia", chainId: 11155111, synthetic: true,
  note: "All counts are the synthetic fixtures of assets/erc-8568/examples; they are not measurements of real AI behaviour.",
  deployer: plan.deployer,
  method: {
    summary: "Transactions signed in the build session, executed first on a local replica (same chain id, key and nonces), broadcast unchanged on Sepolia through a browser relay to https://ethereum-sepolia-rpc.publicnode.com, then replayed locally at Sepolia's block numbers and timestamps.",
    replayCheck: { script: "scripts/relay-verify.ts", transactions: replay.txs.length, blocks: replay.replayedBlocks,
      logsIdentical: replay.txs.every((r: any) => r.match), readBacksIdentical: replay.reads.every((r: any) => r.match), directProbeIdentical: replay.directProbe.match, allMatch: replay.allMatch },
    gasNote: "Sepolia charges state creation far above the replica's schedule (SpecValidator: 4,176,080 gas on Sepolia, 608,214 on the replica). Gas used is the only field that differs.",
  },
  blocks: { first: txs[0].block, last: txs[txs.length - 1].block, timestamps: Object.fromEntries(Object.entries(seen.blocks).map(([k, v]: any) => [k, v.timestamp])) },
  contracts: {
    SEFMeasureRegistry: { address: plan.contracts.SEFMeasureRegistry, tx: byLabel("deploy SEFMeasureRegistry").hash, block: byLabel("deploy SEFMeasureRegistry").block },
    SwarmEntropyRegistry: { address: plan.contracts.SwarmEntropyRegistry, tx: byLabel("deploy SwarmEntropyRegistry").hash, block: byLabel("deploy SwarmEntropyRegistry").block },
    swarmRegistry8447: { address: plan.contracts.swarmRegistry8447, source: "vendored ERC-8447 reference registry", tx: byLabel("deploy ERC-8447 SwarmRegistry").hash },
    meditationRegistry8490: { address: plan.contracts.meditationRegistry8490, source: "vendored ERC-8490 reference registry", tx: byLabel("deploy ERC-8490 AgentMeditationRegistry").hash },
    libraries8447: plan.contracts.libraries8447,
    upstreamSource: plan.contracts.upstreamSource,
    whyVendored: "Every transaction is generated against a local replica before it is broadcast, so the subject registries must exist in the replica with identical state; a live registry's state cannot be reproduced there.",
  },
  measureId: plan.measureId,
  swarms: plan.swarms,
  gas: { total: gasTotal, deployments: gasDeploy, effectiveGasPriceWei: "about 1.0001e6 (base fee about 100 wei plus 0.001 gwei tip)" },
  cases: {
    A: { ...plan.cases.A, txs: caseTx("A"),
      expected: "H(role|task) 1000000 -> 0; inverted keeps the entropies, mismatch 0 -> 1000000",
      readBack: { after: { [H_RGT]: aAfter[H_RGT], [MISMATCH]: aAfter[MISMATCH] }, inverted: { [H_RGT]: aInv[H_RGT], [MISMATCH]: aInv[MISMATCH] } } },
    B: { ...plan.cases.B, txs: caseTx("B"),
      expected: "the ERC-8490 cycle is associated with the after observation as sef.evidence.maintenance-cycle.v1; the comparison stays CURRENT and carries a confounded annotation",
      readBack: { association: association("B: getAssociation"), comparisonState: cstate("B: comparisonState") } },
    C: { ...plan.cases.C, txs: caseTx("C"),
      expected: "parent vs child INCOMPARABLE; replay ADJUSTED; a DIRECT comparison across scope rules is refused",
      readBack: { childValues: values("C child: observationValues") },
      directProbeOnSepolia: { revertData: seen.directProbe.revertData, decoded: seen.directProbe.decoded } },
    D: { ...plan.cases.D, txs: caseTx("D"),
      expected: "three recomputation attestations: MATCH, DIVERGENT, MATERIAL_UNAVAILABLE; the observation stays RECORDED",
      readBack: { observation: observation("D: getObservation") } },
    E: { ...plan.cases.E, txs: caseTx("E"),
      expected: "alpha vs beta: H(role|task) ADJUSTED 0x0301 delta +500000 (raw -250000 = within +500000 + composition -750000); alpha vs gamma: INSUFFICIENT 0x0202 (missing stratum)",
      readBack: { alphaVsBeta: { [H_RGT]: eAB[H_RGT] }, alphaVsGamma: { [H_RGT]: eAG[H_RGT] }, alphaVsBetaAll: eAB, alphaVsGammaAll: eAG } },
    F: { ...plan.cases.F, txs: caseTx("F"),
      expected: "after the objection and the withdrawal of all-new, the comparison old vs new reads STALE",
      readBack: { comparisonState: cstate("F: comparisonState"), withdrawnObservation: observation("F: getObservation all-new") } },
  },
  txs,
  sourceVerification: (() => {
    const v = rd(path.join(ROOT, "deployments", "sourcify.json"));
    return { service: v.service, compilerVersion: v.compilerVersion, record: "deployments/sourcify.json",
      contracts: v.contracts.map((c: any) => ({ address: c.address, contract: c.contract.split(":")[1], match: c.match, view: c.view })) };
  })(),
};
fs.writeFileSync(path.join(ROOT, "deployments", "sepolia.json"), JSON.stringify(rec, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
console.log(JSON.stringify({
  A: rec.cases.A.readBack, B: rec.cases.B.readBack.comparisonState, Bassoc: rec.cases.B.readBack.association.ref.blockNumber,
  E: { ab: eAB[H_RGT], ag: eAG[H_RGT] }, F: rec.cases.F.readBack, D: rec.cases.D.readBack, gas: rec.gas, blocks: [rec.blocks.first, rec.blocks.last],
}, null, 1));
