// SPDX-License-Identifier: CC0-1.0
// Sepolia evidence run through a relay, for environments that can sign but cannot reach a Sepolia RPC.
//
// Every transaction is signed here with explicit nonce, gas limit and fees, executed on a local replica
// (chain id 11155111, same key, same nonces, so contract addresses and record identifiers are identical),
// and written out as a raw signed transaction. The raw transactions are then broadcast on Sepolia in order
// by any client that can reach an RPC; the receipts' logs are compared with the replica's.
//
//   SEF_SIM_PK=<key> PHASE=1 npx hardhat run scripts/evidence-relay.ts
//   SEF_SIM_PK=<key> PHASE=2 ENROLL_TS=<Sepolia timestamp of the ERC-8490 enroll block> npx hardhat run scripts/evidence-relay.ts
//   SEF_SIM_PK=<key> PHASE=3 ENROLL_TS=... REPORT_BLOCK=<Sepolia block of the cycle report> npx hardhat run scripts/evidence-relay.ts
//
// Phase N re-runs phases 1..N-1 identically (their raw transactions are reproduced byte for byte) and adds
// its own. Output: deployments/relay/phase-N.json.
// After the broadcast, scripts/relay-verify.ts replays the stored transactions at Sepolia's block numbers and
// timestamps and compares logs and read-backs with what Sepolia returned (deployments/relay/replay-report.json).
import { ethers, network } from "hardhat";
import { keccak256, sha256, toUtf8Bytes, ZeroHash, ZeroAddress, zeroPadValue, toBeHex, AbiCoder, Contract, Wallet, Interface } from "ethers";
import * as fs from "fs";
import * as path from "path";
import { recompute, compare, jcs } from "../clients/ts/sef-recompute";

const coder = AbiCoder.defaultAbiCoder();
const tag = (s: string) => keccak256(toUtf8Bytes(s));
const b32 = (s: string) => keccak256(toUtf8Bytes(s));
const EX = path.join(__dirname, "..", "assets", "erc-8568", "examples");
const load = (f: string) => JSON.parse(fs.readFileSync(path.join(EX, f), "utf8"));
const DESCRIPTOR = load("measure-reference-v1.json");
const ROLE_WORKER = tag("sai.role.worker");
const CHARTER = b32("charter:sef-evidence:v1");
// Sepolia now prices state creation far above the local replica's schedule (a 2.5 KB library costs about
// 4.2M gas there against 0.6M locally, a 19 KB library about 31M), so every transaction after the first
// carries a 50M gas limit; only gas used is charged. Transaction 0 was broadcast with the original
// 16M / 2 gwei parameters and keeps them so that its raw bytes stay identical.
const GAS_LIMIT_FIRST = 16_000_000n;
const MAX_FEE_FIRST = 2_000_000_000n;
const GAS_LIMIT = 50_000_000n;
const MAX_FEE = 1_000_000_000n;          // 1 gwei ceiling; actual charge is base fee + tip
const TIP = 1_000_000n;                  // 0.001 gwei
const PHASE = Number(process.env.PHASE || "1");
const ENROLL_TS = process.env.ENROLL_TS ? Number(process.env.ENROLL_TS) : 0;
const REPORT_BLOCK = process.env.REPORT_BLOCK ? Number(process.env.REPORT_BLOCK) : 0;

const out: any = { phase: PHASE, chainId: 11155111, deployer: "", synthetic: true, contracts: {}, txs: [] as any[], cases: {} as any, reads: {} as any };
let wallet: Wallet;
let nonce = 0;
let phaseOfNext = 1;

async function send(label: string, caseId: string, req: { to?: string | null; data: string; value?: bigint }) {
  const tx = { type: 2, chainId: 11155111, nonce, to: req.to ?? null, data: req.data, value: req.value ?? 0n, gasLimit: nonce === 0 ? GAS_LIMIT_FIRST : GAS_LIMIT, maxFeePerGas: nonce === 0 ? MAX_FEE_FIRST : MAX_FEE, maxPriorityFeePerGas: TIP };
  const raw = await wallet.signTransaction(tx);
  const hash = keccak256(raw);
  nonce += 1;
  const sent = await ethers.provider.send("eth_sendRawTransaction", [raw]);
  if (sent !== hash) throw new Error("hash mismatch");
  const rc = await ethers.provider.getTransactionReceipt(hash);
  if (!rc || rc.status !== 1) throw new Error(`local replica: ${label} reverted`);
  out.txs.push({ phase: phaseOfNext, nonce: tx.nonce, case: caseId, label, hash, raw, localGasUsed: rc.gasUsed.toString(), contractAddress: rc.contractAddress,
    logs: rc.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })) });
  return rc;
}
async function deploy(label: string, factory: any, args: any[] = []) {
  const d = await factory.getDeployTransaction(...args);
  const rc = await send(`deploy ${label}`, "setup", { to: null, data: d.data });
  return factory.attach(rc!.contractAddress!) as Contract;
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

async function main() {
  if (network.name !== "hardhat" || !process.env.SEF_SIM_PK) throw new Error("run on the in-process replica with SEF_SIM_PK set");
  if (PHASE >= 2 && !ENROLL_TS) throw new Error("PHASE>=2 needs ENROLL_TS");
  if (PHASE >= 3 && !REPORT_BLOCK) throw new Error("PHASE 3 needs REPORT_BLOCK");
  wallet = new Wallet(process.env.SEF_SIM_PK!);
  out.deployer = wallet.address;
  nonce = await ethers.provider.getTransactionCount(wallet.address);
  const signer = await ethers.getSigner(wallet.address);

  // ---------------- phase 1: registries, measure, two swarms, ERC-8490 enrolment ----------------
  phaseOfNext = 1;
  const lib = (n: string, extra: any = {}) => ethers.getContractFactory(`contracts/fixtures/erc8447/libraries/${n}.sol:${n}`, { signer, ...extra });
  const sv = await deploy("ERC-8447 SpecValidator", await lib("SpecValidator"));
  const lc = await deploy("ERC-8447 LifecycleLib", await lib("LifecycleLib", { libraries: { SpecValidator: await sv.getAddress() } }));
  const mb = await deploy("ERC-8447 MembershipLib", await lib("MembershipLib"));
  const rs = await deploy("ERC-8447 ResourceLib", await lib("ResourceLib"));
  const swarms = await deploy("ERC-8447 SwarmRegistry", await ethers.getContractFactory("contracts/fixtures/erc8447/SwarmRegistry.sol:SwarmRegistry", { signer, libraries: { LifecycleLib: await lc.getAddress(), MembershipLib: await mb.getAddress(), ResourceLib: await rs.getAddress() } }), [[], []]);
  const meditation = await deploy("ERC-8490 AgentMeditationRegistry", await ethers.getContractFactory("contracts/fixtures/erc8490/AgentMeditationRegistry.sol:AgentMeditationRegistry", signer));
  const measures = await deploy("SEFMeasureRegistry", await ethers.getContractFactory("SEFMeasureRegistry", signer));
  const registry = await deploy("SwarmEntropyRegistry", await ethers.getContractFactory("SwarmEntropyRegistry", signer), [await measures.getAddress()]);
  out.contracts = {
    SEFMeasureRegistry: await measures.getAddress(), SwarmEntropyRegistry: await registry.getAddress(),
    swarmRegistry8447: await swarms.getAddress(), meditationRegistry8490: await meditation.getAddress(),
    libraries8447: { SpecValidator: await sv.getAddress(), LifecycleLib: await lc.getAddress(), MembershipLib: await mb.getAddress(), ResourceLib: await rs.getAddress() },
    upstreamSource: "ERC-8447 and ERC-8490 reference registries vendored unchanged from ethereum/ERCs commit 70aee83d (except import paths)",
  };
  const measureInput = { descriptorHash: "0xfe87bc4de1eeff756a2f3948ab37ae119436da9c6e635e6f697f0924010bbb77", descriptorURI: "https://github.com/garyyang-finchip/swarm-entropy-framework/blob/main/assets/erc-8568/examples/measure-reference-v1.json",
    metrics: DESCRIPTOR.metrics.map((m: any) => ({ metricId: tag(m.id), algorithmId: tag(m.algorithm), unit: ({ MICROBIT: 0, PPM: 1, COUNT: 2, BYTES: 3, SECONDS: 4 } as any)[m.unit] })) };
  const measureId = await measures.measureIdOf(measureInput);
  out.measureId = measureId;
  await call("registerMeasure (reference measure)", "setup", measures, "registerMeasure", [measureInput]);

  const authorities = Array.from({ length: 16 }, () => ({ kind: 1, target: wallet.address, roleId: ZeroHash }));
  const spec = { roles: [{ roleId: ROLE_WORKER, min: 1, max: 0, eligibility: ZeroAddress, selfJoin: false }],
    phases: [{ name: b32("phase:work"), payoff: tag("sai.payoff.shared"), topology: tag("sai.topology.partitioned"), coordination: tag("sai.coordination.leader"), boundary: 1, admission: 0, inputWindow: 0, descriptorHash: ZeroHash }],
    authorities, activation: 1, contributions: 0, minMembers: 1, maxMembers: 0, recruitmentWindow: 86400, maxDuration: 0, inactivityTimeout: 86400 * 30, ineligibleGrace: 0, settlementWindow: 0, amendmentExitWindow: 0, descriptorHash: ZeroHash };
  const swarmIds: Record<string, string> = {};
  for (const label of ["alpha", "beta"]) {
    const objective = { objectiveHash: b32("objective:" + label), kind: 0, acceptanceAuthority: ZeroAddress, obligation: { chainId: 0, target: ZeroAddress, id: 0 }, milestoneCount: 0 };
    const rc = await call(`8447 form swarm ${label}`, "setup", swarms, "form", [spec, CHARTER, ZeroHash, "", ZeroHash, { kind: tag("sai.origin.initiator"), ref: ZeroHash }, objective]);
    swarmIds[label] = ev(swarms, rc, "SwarmFormed").args.swarmId;
  }
  out.swarms = swarmIds;
  const policy = { policyHash: ZeroHash, policyURI: "", supportedLayers: 0x0f, requiredLayers: 0, allowedTriggers: 0x0f, disclosure: 0, dueWindow: 0, pulseInterval: 0, maxInterval: [0, 0, 0, 0] };
  const baseline = [b32("l0"), b32("l1"), b32("l2"), b32("l3")];
  if (ENROLL_TS) await ethers.provider.send("evm_setNextBlockTimestamp", [ENROLL_TS]);
  await call("8490 enroll deployer", "B", meditation, "enroll", [baseline, policy, ZeroAddress, 0]);
  if (PHASE === 1) return finish();

  // ---------------- phase 2: swarm activation, the maintenance cycle, cases A, C, D, E, F and Case B readings ----------------
  phaseOfNext = 2;
  for (const label of ["alpha", "beta"]) {
    await call(`8447 admit deployer as worker (${label})`, "setup", swarms, "admit", [swarmIds[label], wallet.address, ROLE_WORKER]);
    await call(`8447 accept charter (${label})`, "setup", swarms, "acceptCharter", [swarmIds[label], CHARTER]);
    await call(`8447 activate (${label})`, "setup", swarms, "activate", [swarmIds[label]]);
  }
  const head = await meditation.headOf(wallet.address);
  const start = ENROLL_TS + 5, end = ENROLL_TS + 30;
  const report = { baseVersion: head.stateVersion, preRoot: head.root, postCommitments: [baseline[0], b32("l1-after-clean"), baseline[2], baseline[3]], layerMask: 0x02, completedLayers: 0x02, opsMask: 0x0010, outcome: 0, trigger: 3, policyVersion: head.policyVersion, reportedStartedAt: start, reportedEndedAt: end, completedAt: [0, ENROLL_TS + 20, 0, 0], nextPlannedAt: 0, restoresVersion: 0, recordHash: b32("cycle-record:sef-evidence"), recordURI: "" };
  const latest = Number((await ethers.provider.getBlock("latest"))!.timestamp);
  if (latest < end + 5) await ethers.provider.send("evm_setNextBlockTimestamp", [end + 5]);
  const repRc = await call("8490 report cycle (layer 1 clean)", "B", meditation, "report", [wallet.address, report]);
  const cycle = ev(meditation, repRc, "CycleRecorded");
  out.cycle = { seq: cycle.args.seq.toString(), baseVersion: cycle.args.baseVersion.toString(), newVersion: cycle.args.newVersion.toString(), changedLayers: Number(cycle.args.changedLayers), recordHash: report.recordHash, reportedStartedAt: start, reportedEndedAt: end, mustBroadcastAfterTimestamp: end };

  const subject = (id: string) => ({ kind: 0, chainId: 11155111n, registry: out.contracts.swarmRegistry8447, id });
  const seriesIn = (id: string, scopeRuleHash: string, over: any = {}) => ({ subject: subject(id), measureId, scopeRuleHash, planHash: b32("plan:sef-evidence:v1"), parentSeriesId: ZeroHash, selectionHash: ZeroHash, comparabilityClass: b32("class:reference"), salt: ZeroHash, ...over });
  const open = async (label: string, caseId: string, input: any) => ev(registry, await call(`openSeries ${label}`, caseId, registry, "openSeries", [input]), "SeriesOpened").args.seriesId as string;
  const rec = async (label: string, caseId: string, input: any) => ev(registry, await call(`record ${label}`, caseId, registry, "record", [input]), "ObservationRecorded").args.observationId as string;
  const cmp = async (label: string, caseId: string, left: string, right: string, oc: any) => ev(registry, await call(`recordComparison ${label}`, caseId, registry, "recordComparison", [{ left, right, questionHash: b32(label), policyHash: oc.policyHash, resultCommitment: oc.resultCommitment, metrics: oc.metrics }]), "ComparisonRecorded").args.comparisonId as string;
  const REP = 2;
  const alphaId = swarmIds.alpha, betaId = swarmIds.beta;

  // Case A
  const scopeFull = load("case-a-before.json").scopeRuleHash;
  const sA = await open("alpha/full", "A", seriesIn(alphaId, scopeFull));
  const a0 = await rec("case-a-before", "A", obsInput(sA, "case-a-before.json", REP));
  const a1 = await rec("case-a-after", "A", obsInput(sA, "case-a-after.json", REP));
  const a2 = await rec("case-a-inverted", "A", obsInput(sA, "case-a-inverted.json", REP));
  const cA1 = await cmp("A: before vs after", "A", a0, a1, toOnchain(compare(DESCRIPTOR, load("case-a-before.json"), load("case-a-after.json"), load("policy-direct.json"))));
  const cA2 = await cmp("A: after vs inverted", "A", a1, a2, toOnchain(compare(DESCRIPTOR, load("case-a-after.json"), load("case-a-inverted.json"), load("policy-direct.json"))));
  out.cases.A = { series: sA, observations: { before: a0, after: a1, inverted: a2 }, comparisons: { beforeVsAfter: cA1, afterVsInverted: cA2 } };

  // Case B readings (the association comes in phase 3, once the report's Sepolia block is known)
  const sB = await open("beta/full (case B)", "B", seriesIn(betaId, scopeFull, { salt: b32("B") }));
  const b0 = await rec("case-b-before", "B", obsInput(sB, "case-a-before.json", REP));
  const b1 = await rec("case-b-after", "B", obsInput(sB, "case-a-after.json", REP));
  out.cases.B = { series: sB, observations: { before: b0, after: b1 } };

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
  const directAll = Array.from({ length: 14 }, () => ({ verdict: 2, reasonCode: 0, delta: 0, deltaValidity: 1, adjustmentHash: ZeroHash }));
  out.cases.C = { childSeries: sC, childObservation: c1, replaySeries: sR, replayObservations: { before: r0, after: r1 }, comparisons: { parentVsChild: cC1, replay: cC2 },
    directProbe: { to: out.contracts.SwarmEntropyRegistry, from: wallet.address, data: registry.interface.encodeFunctionData("recordComparison", [{ left: a0, right: c1, questionHash: b32("parent vs child DIRECT"), policyHash: ZeroHash, resultCommitment: ZeroHash, metrics: directAll }]), expectedError: "SEF_DirectNeedsSameScopeRule(uint256)" } };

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
  const cE = await cmp("E: alpha vs beta standardized", "E", eA, eB, toOnchain(resE));
  const cEg = await cmp("E: alpha vs gamma (missing stratum)", "E", eA, eG, toOnchain(compare(DESCRIPTOR, mA, mG, load("policy-case-e-standardized.json"))));
  out.cases.E = { series: { alpha: sEa, beta: sEb }, observations: { alpha: eA, beta: eB, gamma: eG }, comparisons: { alphaVsBeta: cE, alphaVsGamma: cEg }, decomposition: resE.metrics[2].adjustment.decomposition };

  // Case F
  const sF = await open("beta/case F", "F", seriesIn(betaId, load("case-f-all-old.json").scopeRuleHash, { salt: b32("F") }));
  const f0 = await rec("case-f-all-old", "F", obsInput(sF, "case-f-all-old.json", REP));
  const f1 = await rec("case-f-all-new", "F", obsInput(sF, "case-f-all-new.json", REP));
  const cF = await cmp("F: old vs new", "F", f0, f1, toOnchain(compare(DESCRIPTOR, load("case-f-all-old.json"), load("case-f-all-new.json"), load("policy-direct.json"))));
  await call("annotate objection on case-f-all-new", "F", registry, "annotate", [f1, tag("sef.annotation.objection.v1"), b32("objection fixture"), ""]);
  await call("withdraw case-f-all-new", "F", registry, "withdraw", [f1]);
  out.cases.F = { series: sF, observations: { allOld: f0, allNew: f1 }, comparison: cF };
  if (PHASE === 2) return finish();

  // ---------------- phase 3: Case B association citing the report's Sepolia block, comparison, confounding note ----------------
  phaseOfNext = 3;
  const refs = [{ kind: tag("sef.evidence.maintenance-cycle.v1"), version: 1, chainId: 11155111n, registry: out.contracts.meditationRegistry8490, subject: zeroPadValue(wallet.address, 32), ref: zeroPadValue(toBeHex(cycle.args.seq), 32), blockNumber: REPORT_BLOCK, detailHash: keccak256(coder.encode(["uint64", "uint64", "uint8", "bytes32"], [cycle.args.baseVersion, cycle.args.newVersion, cycle.args.changedLayers, report.recordHash])), metricMask: 0x7f }];
  const asRc = await call("associate maintenance cycle with case-b-after", "B", registry, "associate", [b1, refs]);
  const cB = await cmp("B: before vs after across the maintenance window", "B", b0, b1, toOnchain(compare(DESCRIPTOR, load("case-a-before.json"), load("case-a-after.json"), load("policy-direct.json"))));
  await call("annotate comparison B as confounded", "B", registry, "annotate", [cB, tag("sef.annotation.confounded.v1"), b32("maintenance cycle and other changes overlap in the window"), ""]);
  out.cases.B.association = ev(registry, asRc, "EvidenceAssociated").args.associationId;
  out.cases.B.comparison = cB;
  out.cases.B.evidenceRef = { ...refs[0], chainId: "11155111" };

  // read-back calls (to be repeated on Sepolia with eth_call)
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
    ],
  };
  for (const c of out.reads.calls) c.localResult = await ethers.provider.call({ to: out.reads.to, data: c.data });
  return finish();
}

function finish() {
  const dir = path.join(__dirname, "..", "deployments", "relay");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `phase-${PHASE}.json`);
  fs.writeFileSync(file, JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  const mine = out.txs.filter((t: any) => t.phase === PHASE);
  console.log(`phase ${PHASE}: ${out.txs.length} txs replayed locally, ${mine.length} new (nonces ${mine[0]?.nonce}..${mine[mine.length - 1]?.nonce}); wrote ${file}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
