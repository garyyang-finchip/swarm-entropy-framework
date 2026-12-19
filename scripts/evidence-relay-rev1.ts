// SPDX-License-Identifier: CC0-1.0
// Revision 1 Sepolia evidence run through the relay (see scripts/evidence-relay.ts for the method).
//
// The replica first replays the 56 revision-0 transactions of deployments/relay/phase-3.json at Sepolia's block
// numbers and timestamps (deployments/relay/sepolia-observed.json), so that it holds Sepolia's state. It then
// signs the revision-1 transactions from nonce 56 on:
//   - a revision-1 SwarmEntropyRegistry over the deployed SEFMeasureRegistry (unchanged);
//   - cases A-F again on it, over the same ERC-8447 swarms and the same ERC-8490 cycle (Case B cites block 12366190);
//   - a sealed series whose window is corrected twice (corrections form one chain).
// It also prepares eth_call probes, each with the revert data the replica returns: the three DIRECT / reason-code
// refusals on the Case E readings and the two refusals on the sealed series, against revision 1; and the same
// three comparisons against the revision-0 registry and its Case E readings, where they are accepted.
//
//   SEF_SIM_PK=<key> SEF_REPLAY=1 npx hardhat run scripts/evidence-relay-rev1.ts
//
// Output: deployments/relay/rev1.json.
import { ethers, network } from "hardhat";
import { keccak256, sha256, toUtf8Bytes, ZeroHash, zeroPadValue, toBeHex, AbiCoder, Contract, Wallet } from "ethers";
import * as fs from "fs";
import * as path from "path";
import { recompute, compare, jcs } from "../clients/ts/sef-recompute";

const coder = AbiCoder.defaultAbiCoder();
const tag = (s: string) => keccak256(toUtf8Bytes(s));
const b32 = (s: string) => keccak256(toUtf8Bytes(s));
const DIR = path.join(__dirname, "..", "deployments", "relay");
const EX = path.join(__dirname, "..", "assets", "erc-8568", "examples");
const load = (f: string) => JSON.parse(fs.readFileSync(path.join(EX, f), "utf8"));
const DESCRIPTOR = load("measure-reference-v1.json");
const GAS_LIMIT = 50_000_000n;
const MAX_FEE = 1_000_000_000n;
const TIP = 1_000_000n;

const out: any = { revision: 1, chainId: 11155111, deployer: "", synthetic: true, contracts: {}, txs: [] as any[], cases: {} as any, probes: [] as any[], reads: {} as any };
let wallet: Wallet;
let nonce = 0;

async function send(label: string, caseId: string, req: { to?: string | null; data: string }) {
  const tx = { type: 2, chainId: 11155111, nonce, to: req.to ?? null, data: req.data, value: 0n, gasLimit: GAS_LIMIT, maxFeePerGas: MAX_FEE, maxPriorityFeePerGas: TIP };
  const raw = await wallet.signTransaction(tx);
  const hash = keccak256(raw);
  nonce += 1;
  if ((await ethers.provider.send("eth_sendRawTransaction", [raw])) !== hash) throw new Error("hash mismatch");
  const rc = await ethers.provider.getTransactionReceipt(hash);
  if (!rc || rc.status !== 1) throw new Error(`local replica: ${label} reverted`);
  out.txs.push({ nonce: tx.nonce, case: caseId, label, hash, raw, localGasUsed: rc.gasUsed.toString(), contractAddress: rc.contractAddress,
    logs: rc.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })) });
  return rc;
}
async function call(label: string, caseId: string, c: Contract, fn: string, args: any[]) {
  return send(label, caseId, { to: await c.getAddress(), data: c.interface.encodeFunctionData(fn, args) });
}
function ev(c: Contract, rc: any, name: string) {
  for (const l of rc.logs) { try { const e = c.interface.parseLog(l); if (e && e.name === name) return e; } catch {} }
  throw new Error("event not found " + name);
}
function toOnchain(result: any) {
  const V: Record<string, number> = { INCOMPARABLE: 0, INSUFFICIENT: 1, DIRECT: 2, ADJUSTED: 3 };
  return {
    metrics: result.metrics.map((m: any) => ({ verdict: V[m.verdict], reasonCode: m.reasonCode, delta: m.deltaValidity === "VALID" ? BigInt(m.delta) : 0n, deltaValidity: m.deltaValidity === "VALID" ? 1 : 0, adjustmentHash: m.verdict === "ADJUSTED" ? sha256(toUtf8Bytes(jcs(m.adjustment))) : ZeroHash })),
    policyHash: result.policyHash, resultCommitment: sha256(toUtf8Bytes(jcs(result.metrics))),
  };
}
function obsInput(seriesId: string, file: string, role: number, over: any = {}) {
  const m = load(file); const r = recompute(DESCRIPTOR, m);
  return { seriesId, window: m.window, scopeInstanceHash: b32("instance:" + file), contextHash: m.contextHash, source: { blockNumber: 0, blockHash: ZeroHash },
    commitments: { counts: r.countsCommitment, evidence: r.evidenceCommitment, results: r.resultsCommitment },
    values: r.results.map((x: any) => (x.validity === "VALID" ? { value: x.value, validity: 1 } : { value: 0, validity: 2 })),
    role, flows: { members: 0, information: 0, resources: 0 }, revises: ZeroHash, ...over };
}

/** Replays the stored revision-0 transactions at Sepolia's block numbers and timestamps. */
async function replayRevision0(plan: any, seen: any) {
  const p = ethers.provider;
  const byNonce = new Map<number, any>(plan.txs.map((t: any) => [t.nonce, t]));
  await p.send("evm_setAutomine", [false]);
  for (const bn of Object.keys(seen.blocks).map(Number).sort((a, b) => a - b)) {
    const gap = bn - Number(await p.send("eth_blockNumber", [])) - 1;
    if (gap < 0) throw new Error(`replica already past block ${bn}`);
    if (gap > 0) await p.send("hardhat_mine", ["0x" + gap.toString(16), "0x1"]);
    for (const t of seen.txs.filter((x: any) => x.block === bn).sort((a: any, b: any) => a.nonce - b.nonce)) {
      if ((await p.send("eth_sendRawTransaction", [byNonce.get(t.nonce).raw])) !== t.hash) throw new Error(`hash mismatch at nonce ${t.nonce}`);
    }
    await p.send("evm_mine", [seen.blocks[String(bn)].timestamp]);
  }
  await p.send("evm_setAutomine", [true]);
}

async function probe(name: string, registry: Contract, input: any, fn: string, expected: string | null, expectArgs: any[] | null) {
  const data = registry.interface.encodeFunctionData(fn, [input]);
  const to = await registry.getAddress();
  let revertData: string | null = null, result: string | null = null;
  try { result = await ethers.provider.call({ from: wallet.address, to, data }); }
  catch (e: any) { revertData = e?.data ?? e?.info?.error?.data ?? e?.error?.data ?? null; if (!revertData) throw e; }
  if (expected) {
    if (!revertData) throw new Error(`probe ${name}: expected ${expected}, call succeeded`);
    const err = registry.interface.parseError(revertData);
    if (!err || err.name !== expected) throw new Error(`probe ${name}: expected ${expected}, got ${err?.name}`);
    if (expectArgs) expectArgs.forEach((a, i) => { if (String(err.args[i]) !== String(a)) throw new Error(`probe ${name}: arg ${i} ${err.args[i]} != ${a}`); });
    out.probes.push({ name, to, from: wallet.address, data, expect: "revert", error: `${expected}(${err.args.map(String).join(", ")})`, revertData });
  } else {
    if (revertData) throw new Error(`probe ${name}: expected success, reverted ${revertData}`);
    out.probes.push({ name, to, from: wallet.address, data, expect: "success", result });
  }
}

async function main() {
  if (network.name !== "hardhat" || !process.env.SEF_SIM_PK || !process.env.SEF_REPLAY) throw new Error("run on the replica with SEF_SIM_PK and SEF_REPLAY set");
  const plan0 = JSON.parse(fs.readFileSync(path.join(DIR, "phase-3.json"), "utf8"));
  const seen0 = JSON.parse(fs.readFileSync(path.join(DIR, "sepolia-observed.json"), "utf8"));
  wallet = new Wallet(process.env.SEF_SIM_PK!);
  out.deployer = wallet.address;
  await replayRevision0(plan0, seen0);
  nonce = await ethers.provider.getTransactionCount(wallet.address);
  if (nonce !== 56) throw new Error(`expected nonce 56 after the revision-0 replay, got ${nonce}`);
  const signer = await ethers.getSigner(wallet.address);

  const meditation = (await ethers.getContractFactory("contracts/fixtures/erc8490/AgentMeditationRegistry.sol:AgentMeditationRegistry", signer)).attach(plan0.contracts.meditationRegistry8490) as Contract;
  const F = await ethers.getContractFactory("SwarmEntropyRegistry", signer);
  const reg0 = F.attach(plan0.contracts.SwarmEntropyRegistry) as Contract;
  const dep = await send("deploy SwarmEntropyRegistry (revision 1)", "setup", { to: null, data: (await F.getDeployTransaction(plan0.contracts.SEFMeasureRegistry)).data });
  const registry = F.attach(dep!.contractAddress!) as Contract;
  out.contracts = { ...plan0.contracts, SwarmEntropyRegistry: await registry.getAddress(), SwarmEntropyRegistryRevision0: plan0.contracts.SwarmEntropyRegistry };
  const measureId = plan0.measureId;
  out.measureId = measureId;
  out.swarms = plan0.swarms;

  const subject = (id: string) => ({ kind: 0, chainId: 11155111n, registry: plan0.contracts.swarmRegistry8447, id });
  const seriesIn = (id: string, scopeRuleHash: string, over: any = {}) => ({ subject: subject(id), measureId, scopeRuleHash, planHash: b32("plan:sef-evidence:v1"), parentSeriesId: ZeroHash, selectionHash: ZeroHash, comparabilityClass: b32("class:reference"), salt: ZeroHash, ...over });
  const open = async (label: string, caseId: string, input: any) => ev(registry, await call(`openSeries ${label}`, caseId, registry, "openSeries", [input]), "SeriesOpened").args.seriesId as string;
  const rec = async (label: string, caseId: string, input: any) => ev(registry, await call(`record ${label}`, caseId, registry, "record", [input]), "ObservationRecorded").args.observationId as string;
  const cmp = async (label: string, caseId: string, left: string, right: string, oc: any) => ev(registry, await call(`recordComparison ${label}`, caseId, registry, "recordComparison", [{ left, right, questionHash: b32(label), policyHash: oc.policyHash, resultCommitment: oc.resultCommitment, metrics: oc.metrics }]), "ComparisonRecorded").args.comparisonId as string;
  const REP = 2;
  const alphaId = plan0.swarms.alpha, betaId = plan0.swarms.beta;

  // Case A
  const scopeFull = load("case-a-before.json").scopeRuleHash;
  const sA = await open("alpha/full", "A", seriesIn(alphaId, scopeFull));
  const a0 = await rec("case-a-before", "A", obsInput(sA, "case-a-before.json", REP));
  const a1 = await rec("case-a-after", "A", obsInput(sA, "case-a-after.json", REP));
  const a2 = await rec("case-a-inverted", "A", obsInput(sA, "case-a-inverted.json", REP));
  const cA1 = await cmp("A: before vs after", "A", a0, a1, toOnchain(compare(DESCRIPTOR, load("case-a-before.json"), load("case-a-after.json"), load("policy-direct.json"))));
  const cA2 = await cmp("A: after vs inverted", "A", a1, a2, toOnchain(compare(DESCRIPTOR, load("case-a-after.json"), load("case-a-inverted.json"), load("policy-direct.json"))));
  out.cases.A = { series: sA, observations: { before: a0, after: a1, inverted: a2 }, comparisons: { beforeVsAfter: cA1, afterVsInverted: cA2 } };

  // Case B: the same ERC-8490 cycle (seq 1, reported in Sepolia block 12366190) associated with the after reading
  const sB = await open("beta/full (case B)", "B", seriesIn(betaId, scopeFull, { salt: b32("B") }));
  const b0 = await rec("case-b-before", "B", obsInput(sB, "case-a-before.json", REP));
  const b1 = await rec("case-b-after", "B", obsInput(sB, "case-a-after.json", REP));
  const cyc = plan0.cycle;
  const reportBlock = seen0.txs.find((t: any) => t.nonce === 18).block;
  const refs = [{ kind: tag("sef.evidence.maintenance-cycle.v1"), version: 1, chainId: 11155111n, registry: plan0.contracts.meditationRegistry8490, subject: zeroPadValue(wallet.address, 32), ref: zeroPadValue(toBeHex(BigInt(cyc.seq)), 32), blockNumber: reportBlock, detailHash: keccak256(coder.encode(["uint64", "uint64", "uint8", "bytes32"], [cyc.baseVersion, cyc.newVersion, cyc.changedLayers, cyc.recordHash])), metricMask: 0x7f }];
  const head = await meditation.headOf(wallet.address);
  if (String(head.stateVersion) !== String(cyc.newVersion)) throw new Error("ERC-8490 head is not the cited cycle's version");
  const asRc = await call("associate maintenance cycle with case-b-after", "B", registry, "associate", [b1, refs]);
  const cB = await cmp("B: before vs after across the maintenance window", "B", b0, b1, toOnchain(compare(DESCRIPTOR, load("case-a-before.json"), load("case-a-after.json"), load("policy-direct.json"))));
  await call("annotate comparison B as confounded", "B", registry, "annotate", [cB, tag("sef.annotation.confounded.v1"), b32("maintenance cycle and other changes overlap in the window"), ""]);
  out.cases.B = { series: sB, observations: { before: b0, after: b1 }, association: ev(registry, asRc, "EvidenceAssociated").args.associationId, comparison: cB, evidenceRef: { ...refs[0], chainId: "11155111" } };

  // Case C
  const child = load("case-c-child-task1.json");
  const sC = await open("alpha/task-1 child", "C", seriesIn(alphaId, child.scopeRuleHash, { parentSeriesId: sA, selectionHash: b32("selection: task-1 items only") }));
  const c1 = await rec("case-c-child-task1", "C", obsInput(sC, "case-c-child-task1.json", REP));
  const cC1 = await cmp("C: parent vs child (INCOMPARABLE)", "C", a0, c1, toOnchain(compare(DESCRIPTOR, load("case-a-before.json"), child, load("policy-direct.json"))));
  const replay = load("case-c-replay-before.json");
  const sR = await open("alpha/retained-group replay", "C", seriesIn(alphaId, replay.scopeRuleHash, { parentSeriesId: sA, selectionHash: b32("selection: retained group") }));
  const r0 = await rec("case-c-replay-before", "C", obsInput(sR, "case-c-replay-before.json", REP));
  const r1 = await rec("case-c-replay-after", "C", obsInput(sR, "case-c-replay-after.json", REP));
  const cC2 = await cmp("C: replay before vs after (ADJUSTED)", "C", r0, r1, toOnchain(compare(DESCRIPTOR, replay, load("case-c-replay-after.json"), load("policy-case-c-replay.json"))));
  out.cases.C = { childSeries: sC, childObservation: c1, replaySeries: sR, replayObservations: { before: r0, after: r1 }, comparisons: { parentVsChild: cC1, replay: cC2 } };

  // Case D
  const alphaRe = recompute(DESCRIPTOR, load("case-e-swarm-alpha.json"));
  const sD = await open("alpha/case D", "D", seriesIn(alphaId, scopeFull, { salt: b32("D") }));
  const d0 = await rec("case-d (alpha fixture)", "D", obsInput(sD, "case-e-swarm-alpha.json", REP));
  const rcM = await call("attestRecomputation MATCH (from counts)", "D", registry, "attestRecomputation", [{ observationId: d0, methodHash: b32("sef_recompute.py v0.1.0"), commitments: { counts: alphaRe.countsCommitment, evidence: alphaRe.evidenceCommitment, results: alphaRe.resultsCommitment }, level: 1, outcome: 0, values: [] }]);
  const altered = load("case-e-swarm-alpha.json"); altered.tables[0].counts[0][0] = 2; const divRe = recompute(DESCRIPTOR, altered);
  const rcD = await call("attestRecomputation DIVERGENT (one cell changed)", "D", registry, "attestRecomputation", [{ observationId: d0, methodHash: b32("sef-recompute.ts v0.1.0"), commitments: { counts: divRe.countsCommitment, evidence: divRe.evidenceCommitment, results: divRe.resultsCommitment }, level: 1, outcome: 1, values: divRe.results.map((x: any) => (x.validity === "VALID" ? { value: x.value, validity: 1 } : { value: 0, validity: 2 })) }]);
  const rcU = await call("attestRecomputation MATERIAL_UNAVAILABLE", "D", registry, "attestRecomputation", [{ observationId: d0, methodHash: b32("manual"), commitments: { counts: ZeroHash, evidence: ZeroHash, results: ZeroHash }, level: 0, outcome: 2, values: [] }]);
  out.cases.D = { series: sD, observation: d0, recomputations: { match: ev(registry, rcM, "RecomputationAttested").args.recomputationId, divergent: ev(registry, rcD, "RecomputationAttested").args.recomputationId, unavailable: ev(registry, rcU, "RecomputationAttested").args.recomputationId } };

  // Case E
  const mA = load("case-e-swarm-alpha.json"), mB = load("case-e-swarm-beta.json"), mG = load("case-e-swarm-gamma-missing-stratum.json");
  const sEa = await open("alpha/case E", "E", seriesIn(alphaId, mA.scopeRuleHash, { salt: b32("E") }));
  const sEb = await open("beta/case E", "E", seriesIn(betaId, mB.scopeRuleHash, { salt: b32("E") }));
  const eA = await rec("case-e-swarm-alpha", "E", obsInput(sEa, "case-e-swarm-alpha.json", REP));
  const eB = await rec("case-e-swarm-beta", "E", obsInput(sEb, "case-e-swarm-beta.json", REP));
  const eG = await rec("case-e-swarm-gamma", "E", obsInput(sEb, "case-e-swarm-gamma-missing-stratum.json", REP, { window: { start: 1766019600, end: 1766023200 } }));
  const resE = compare(DESCRIPTOR, mA, mB, load("policy-case-e-standardized.json"));
  const resEg = compare(DESCRIPTOR, mA, mG, load("policy-case-e-standardized.json"));
  const cE = await cmp("E: alpha vs beta standardized", "E", eA, eB, toOnchain(resE));
  const cEg = await cmp("E: alpha vs gamma (missing stratum)", "E", eA, eG, toOnchain(resEg));
  out.cases.E = { series: { alpha: sEa, beta: sEb }, observations: { alpha: eA, beta: eB, gamma: eG }, comparisons: { alphaVsBeta: cE, alphaVsGamma: cEg } };

  // Case F
  const sF = await open("beta/case F", "F", seriesIn(betaId, load("case-f-all-old.json").scopeRuleHash, { salt: b32("F") }));
  const f0 = await rec("case-f-all-old", "F", obsInput(sF, "case-f-all-old.json", REP));
  const f1 = await rec("case-f-all-new", "F", obsInput(sF, "case-f-all-new.json", REP));
  const cF = await cmp("F: old vs new", "F", f0, f1, toOnchain(compare(DESCRIPTOR, load("case-f-all-old.json"), load("case-f-all-new.json"), load("policy-direct.json"))));
  await call("annotate objection on case-f-all-new", "F", registry, "annotate", [f1, tag("sef.annotation.objection.v1"), b32("objection fixture"), ""]);
  await call("withdraw case-f-all-new", "F", registry, "withdraw", [f1]);
  out.cases.F = { series: sF, observations: { allOld: f0, allNew: f1 }, comparison: cF };

  // Corrections on a sealed series form one chain
  const sS = await open("alpha/sealed corrections", "S", seriesIn(alphaId, scopeFull, { salt: b32("S: sealed corrections") }));
  const s1 = await rec("sealed: case-a-before", "S", obsInput(sS, "case-a-before.json", REP));
  await call("sealSeries (sealed corrections)", "S", registry, "sealSeries", [sS]);
  const s2 = await rec("sealed: correction 1 of the window", "S", obsInput(sS, "case-a-before.json", REP, { revises: s1, contextHash: b32("erratum 1") }));
  const s3 = await rec("sealed: correction 2 (of correction 1)", "S", obsInput(sS, "case-a-before.json", REP, { revises: s2, contextHash: b32("erratum 2") }));
  out.cases.S = { series: sS, chain: [s1, s2, s3] };

  // Probes, revision 1 (refused) and revision 0 (accepted)
  const comparisonInput = (left: string, right: string, oc: any, question: string, edit: (m: any[]) => void) => {
    const metrics = oc.metrics.map((m: any) => ({ ...m })); edit(metrics);
    return { left, right, questionHash: b32(question), policyHash: oc.policyHash, resultCommitment: oc.resultCommitment, metrics };
  };
  const D = (delta: bigint, reasonCode = 0) => ({ verdict: 2, reasonCode, delta, deltaValidity: 1, adjustmentHash: ZeroHash });
  const ocE = toOnchain(resE), ocEg = toOnchain(resEg);
  const e0 = plan0.cases.E.observations;
  const forBoth = async (name: string, mk: (l: string, r: string, g: string) => any, err: string, args: any[]) => {
    await probe(`revision 1: ${name}`, registry, mk(eA, eB, eG), "recordComparison", err, args);
    await probe(`revision 0: ${name}`, reg0, mk(e0.alpha, e0.beta, e0.gamma), "recordComparison", null, null);
  };
  await forBoth("DIRECT +5000000 on H(A|T), stored difference -250000", (l, r) => comparisonInput(l, r, ocE, "probe: DIRECT delta contradicts readings", (m) => { m[2] = D(5000000n); }), "SEF_DirectDeltaMismatch", [2, -250000, 5000000]);
  await forBoth("DIRECT +7 on the entry count, stored 16 and 16", (l, r) => comparisonInput(l, r, ocE, "probe: DIRECT count delta", (m) => { m[13] = D(7n); }), "SEF_DirectDeltaMismatch", [13, 0, 7]);
  await forBoth("DIRECT on U where gamma's U is UNDEFINED", (l, _r, g) => comparisonInput(l, g, ocEg, "probe: DIRECT over undefined", (m) => { m[5] = D(123456n); }), "SEF_DirectNeedsValidReadings", [5]);
  await forBoth("DIRECT with reason code 0x0101", (l, r) => comparisonInput(l, r, ocE, "probe: reason class", (m) => { m[0] = { ...m[0], verdict: 2, reasonCode: 0x0101, deltaValidity: 1, delta: m[0].delta, adjustmentHash: ZeroHash }; }), "SEF_ReasonClassMismatch", [0, 0x0101]);
  await probe("revision 1: DIRECT across scope rules (parent vs child)", registry, { left: a0, right: c1, questionHash: b32("parent vs child DIRECT"), policyHash: ZeroHash, resultCommitment: ZeroHash, metrics: Array.from({ length: 14 }, () => D(0n)) }, "recordComparison", "SEF_DirectNeedsSameScopeRule", [0]);
  await probe("revision 1: sealed series, competing correction of the replaced reading", registry, obsInput(sS, "case-a-before.json", REP, { revises: s1, contextHash: b32("competing erratum") }), "record", "SEF_BadRevision", [s1]);
  await probe("revision 1: sealed series, new window", registry, obsInput(sS, "case-a-after.json", REP), "record", "SEF_SeriesSealed", [sS]);

  // Read-back calls (repeated on Sepolia with eth_call)
  const I = registry.interface;
  out.reads = {
    to: out.contracts.SwarmEntropyRegistry,
    calls: [
      { name: "A after: observationValues", data: I.encodeFunctionData("observationValues", [a1]) },
      { name: "A inverted: observationValues", data: I.encodeFunctionData("observationValues", [a2]) },
      { name: "C child: observationValues", data: I.encodeFunctionData("observationValues", [c1]) },
      { name: "D: getObservation", data: I.encodeFunctionData("getObservation", [d0]) },
      { name: "E: comparisonMetrics alpha vs beta", data: I.encodeFunctionData("comparisonMetrics", [cE]) },
      { name: "E: comparisonMetrics alpha vs gamma", data: I.encodeFunctionData("comparisonMetrics", [cEg]) },
      { name: "F: comparisonState", data: I.encodeFunctionData("comparisonState", [cF]) },
      { name: "F: getObservation all-new", data: I.encodeFunctionData("getObservation", [f1]) },
      { name: "B: getAssociation", data: I.encodeFunctionData("getAssociation", [out.cases.B.association]) },
      { name: "B: comparisonState", data: I.encodeFunctionData("comparisonState", [cB]) },
      { name: "S: getObservation first", data: I.encodeFunctionData("getObservation", [s1]) },
      { name: "S: getObservation correction 1", data: I.encodeFunctionData("getObservation", [s2]) },
      { name: "S: getObservation correction 2", data: I.encodeFunctionData("getObservation", [s3]) },
      { name: "S: getSeries", data: I.encodeFunctionData("getSeries", [sS]) },
    ],
  };
  for (const c of out.reads.calls) (c as any).localResult = await ethers.provider.call({ to: out.reads.to, data: c.data });

  const file = path.join(DIR, "rev1.json");
  fs.writeFileSync(file, JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  console.log(`revision 1: ${out.txs.length} txs (nonces ${out.txs[0].nonce}..${out.txs[out.txs.length - 1].nonce}), ${out.probes.length} probes, ${out.reads.calls.length} reads; registry ${out.contracts.SwarmEntropyRegistry}; wrote ${file}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
