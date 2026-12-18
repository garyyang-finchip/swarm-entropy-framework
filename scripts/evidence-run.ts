// SPDX-License-Identifier: CC0-1.0
// Sepolia (or local) evidence run for cases A-F.
//
//   npx hardhat run scripts/evidence-run.ts --network sepolia     (needs SEPOLIA_RPC_URL and DEPLOYER_PK in the environment)
//   npx hardhat run scripts/evidence-run.ts                       (local Hardhat network, rehearsal)
//
// Optional environment:
//   SWARM_REGISTRY_8447   address of a live ERC-8447 registry to use as the native subject source; it is used only if it
//                         reports the ISwarmRegistry interface id 0x085203a4; otherwise the vendored reference registry
//                         (ethereum/ERCs @ 70aee83d) is deployed and the fallback is recorded.
//   MEDITATION_REGISTRY_8490  address of a live ERC-8490 registry; otherwise the vendored reference registry is deployed.
//
// Every transaction is recorded in deployments/<network>.json with hash, block, gas and the case it belongs to; the
// counts are the synthetic fixtures of assets/erc-9999/examples (declared as such in the record).
import { ethers, network, artifacts } from "hardhat";
import { keccak256, sha256, toUtf8Bytes, ZeroHash, ZeroAddress, zeroPadValue, toBeHex, AbiCoder, Contract } from "ethers";
import * as fs from "fs";
import * as path from "path";
import { recompute, compare, jcs } from "../clients/ts/sef-recompute";

const coder = AbiCoder.defaultAbiCoder();
const tag = (s: string) => keccak256(toUtf8Bytes(s));
const b32 = (s: string) => keccak256(toUtf8Bytes(s));
const EX = path.join(__dirname, "..", "assets", "erc-9999", "examples");
const load = (f: string) => JSON.parse(fs.readFileSync(path.join(EX, f), "utf8"));
const DESCRIPTOR = load("measure-reference-v1.json");
const ROLE_WORKER = tag("sai.role.worker");
const CHARTER = b32("charter:sef-evidence:v1");

const record: any = { network: network.name, chainId: 0, synthetic: true, note: "Counts are the synthetic fixtures of assets/erc-9999/examples; they do not describe real AI behaviour. Only the transactions listed here are on-chain evidence.", deployer: "", contracts: {}, txs: [] as any[], cases: {} as any, pending: [] as string[] };

async function tx(label: string, caseId: string, p: Promise<any>) {
  const t = await p;
  const rc = await t.wait();
  record.txs.push({ case: caseId, label, hash: rc.hash, block: rc.blockNumber, gasUsed: rc.gasUsed.toString(), status: rc.status });
  console.log(`[${caseId}] ${label}: ${rc.hash} (block ${rc.blockNumber}, gas ${rc.gasUsed})`);
  return rc;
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

async function deploy8447(deployer: any) {
  const SpecValidator = await ethers.getContractFactory("contracts/fixtures/erc8447/libraries/SpecValidator.sol:SpecValidator", deployer);
  const sv = await SpecValidator.deploy(); await sv.waitForDeployment();
  const LifecycleLib = await ethers.getContractFactory("contracts/fixtures/erc8447/libraries/LifecycleLib.sol:LifecycleLib", { libraries: { SpecValidator: await sv.getAddress() }, signer: deployer });
  const lc = await LifecycleLib.deploy(); await lc.waitForDeployment();
  const MembershipLib = await ethers.getContractFactory("contracts/fixtures/erc8447/libraries/MembershipLib.sol:MembershipLib", deployer);
  const mb = await MembershipLib.deploy(); await mb.waitForDeployment();
  const ResourceLib = await ethers.getContractFactory("contracts/fixtures/erc8447/libraries/ResourceLib.sol:ResourceLib", deployer);
  const rs = await ResourceLib.deploy(); await rs.waitForDeployment();
  const F = await ethers.getContractFactory("contracts/fixtures/erc8447/SwarmRegistry.sol:SwarmRegistry", { libraries: { LifecycleLib: await lc.getAddress(), MembershipLib: await mb.getAddress(), ResourceLib: await rs.getAddress() }, signer: deployer });
  const reg = await F.deploy([], []); await reg.waitForDeployment();
  record.contracts.swarmRegistry8447 = { address: await reg.getAddress(), source: "vendored reference, ethereum/ERCs @ 70aee83d", libraries: { SpecValidator: await sv.getAddress(), LifecycleLib: await lc.getAddress(), MembershipLib: await mb.getAddress(), ResourceLib: await rs.getAddress() } };
  return reg;
}

async function main() {
  const [deployer] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();
  record.chainId = Number(net.chainId); record.deployer = deployer.address;
  console.log("network", network.name, "chain", net.chainId.toString(), "deployer", deployer.address, "balance", ethers.formatEther(await ethers.provider.getBalance(deployer.address)));

  // --- upstream registries: live if usable, otherwise the vendored reference ---
  let swarms: Contract;
  const live8447 = process.env.SWARM_REGISTRY_8447;
  if (live8447) {
    const probe = new Contract(live8447, ["function supportsInterface(bytes4) view returns (bool)"], deployer);
    let ok = false; try { ok = await probe.supportsInterface("0x085203a4"); } catch {}
    if (ok) { swarms = await ethers.getContractAt("contracts/fixtures/erc8447/SwarmRegistry.sol:SwarmRegistry", live8447, deployer); record.contracts.swarmRegistry8447 = { address: live8447, source: "live registry supplied by SWARM_REGISTRY_8447" }; }
    else { record.pending.push(`SWARM_REGISTRY_8447=${live8447} does not report interface 0x085203a4; the vendored reference registry was deployed instead`); swarms = await deploy8447(deployer); }
  } else swarms = await deploy8447(deployer);
  let meditation: Contract;
  if (process.env.MEDITATION_REGISTRY_8490) { meditation = await ethers.getContractAt("contracts/fixtures/erc8490/AgentMeditationRegistry.sol:AgentMeditationRegistry", process.env.MEDITATION_REGISTRY_8490, deployer); record.contracts.meditationRegistry8490 = { address: process.env.MEDITATION_REGISTRY_8490, source: "live" }; }
  else { const F = await ethers.getContractFactory("contracts/fixtures/erc8490/AgentMeditationRegistry.sol:AgentMeditationRegistry", deployer); meditation = await F.deploy(); await meditation.waitForDeployment(); record.contracts.meditationRegistry8490 = { address: await meditation.getAddress(), source: "vendored reference, ethereum/ERCs @ 70aee83d" }; }

  // --- SEF registries ---
  const Measures = await ethers.getContractFactory("SEFMeasureRegistry", deployer);
  const measures = await Measures.deploy(); await measures.waitForDeployment();
  const Registry = await ethers.getContractFactory("SwarmEntropyRegistry", deployer);
  const registry = await Registry.deploy(await measures.getAddress()); await registry.waitForDeployment();
  record.contracts.SEFMeasureRegistry = { address: await measures.getAddress() };
  record.contracts.SwarmEntropyRegistry = { address: await registry.getAddress() };
  console.log("SEFMeasureRegistry", await measures.getAddress(), "SwarmEntropyRegistry", await registry.getAddress());

  const measureInput = { descriptorHash: "0xfe87bc4de1eeff756a2f3948ab37ae119436da9c6e635e6f697f0924010bbb77", descriptorURI: "https://github.com/garyyang-finchip/swarm-entropy-framework/blob/main/assets/erc-9999/examples/measure-reference-v1.json",
    metrics: DESCRIPTOR.metrics.map((m: any) => ({ metricId: tag(m.id), algorithmId: tag(m.algorithm), unit: ({ MICROBIT: 0, PPM: 1, COUNT: 2, BYTES: 3, SECONDS: 4 } as any)[m.unit] })) };
  const measureId = await measures.measureIdOf(measureInput);
  await tx("registerMeasure (reference measure)", "setup", measures.registerMeasure(measureInput));
  record.measureId = measureId;

  // --- two minimal swarms with the deployer as every authority and as the only worker ---
  const authorities = Array.from({ length: 16 }, () => ({ kind: 1, target: deployer.address, roleId: ZeroHash }));
  const spec = { roles: [{ roleId: ROLE_WORKER, min: 1, max: 0, eligibility: ZeroAddress, selfJoin: false }],
    phases: [{ name: b32("phase:work"), payoff: tag("sai.payoff.shared"), topology: tag("sai.topology.partitioned"), coordination: tag("sai.coordination.leader"), boundary: 1, admission: 0, inputWindow: 0, descriptorHash: ZeroHash }],
    authorities, activation: 1, contributions: 0, minMembers: 1, maxMembers: 0, recruitmentWindow: 86400, maxDuration: 0, inactivityTimeout: 86400 * 30, ineligibleGrace: 0, settlementWindow: 0, amendmentExitWindow: 0, descriptorHash: ZeroHash };
  async function formSwarm(label: string) {
    const objective = { objectiveHash: b32("objective:" + label), kind: 0, acceptanceAuthority: ZeroAddress, obligation: { chainId: 0, target: ZeroAddress, id: 0 }, milestoneCount: 0 };
    const rc = await tx(`form swarm ${label}`, "setup", swarms.form(spec, CHARTER, ZeroHash, "", ZeroHash, { kind: tag("sai.origin.initiator"), ref: ZeroHash }, objective));
    const swarmId: string = ev(swarms, rc, "SwarmFormed").args.swarmId;
    await tx(`admit deployer as worker (${label})`, "setup", swarms.admit(swarmId, deployer.address, ROLE_WORKER));
    await tx(`accept charter (${label})`, "setup", swarms.acceptCharter(swarmId, CHARTER));
    await tx(`activate (${label})`, "setup", swarms.activate(swarmId));
    return swarmId;
  }
  const alphaId = await formSwarm("alpha");
  const betaId = await formSwarm("beta");
  record.swarms = { alpha: alphaId, beta: betaId };
  const subject = (id: string) => ({ kind: 0, chainId: net.chainId, registry: record.contracts.swarmRegistry8447.address, id });
  const seriesIn = (id: string, scopeRuleHash: string, over: any = {}) => ({ subject: subject(id), measureId, scopeRuleHash, planHash: b32("plan:sef-evidence:v1"), parentSeriesId: ZeroHash, selectionHash: ZeroHash, comparabilityClass: b32("class:reference"), salt: ZeroHash, ...over });
  async function open(label: string, caseId: string, input: any) { const rc = await tx(`openSeries ${label}`, caseId, registry.openSeries(input)); return ev(registry, rc, "SeriesOpened").args.seriesId as string; }
  async function rec(label: string, caseId: string, input: any) { const rc = await tx(`record ${label}`, caseId, registry.record(input)); return ev(registry, rc, "ObservationRecorded").args.observationId as string; }
  async function cmp(label: string, caseId: string, left: string, right: string, oc: any) { const rc = await tx(`recordComparison ${label}`, caseId, registry.recordComparison({ left, right, questionHash: b32(label), policyHash: oc.policyHash, resultCommitment: oc.resultCommitment, metrics: oc.metrics })); return ev(registry, rc, "ComparisonRecorded").args.comparisonId as string; }
  const REPRESENTATIVE = 2;

  // Case A
  const scopeFull = load("case-a-before.json").scopeRuleHash;
  const sA = await open("alpha/full", "A", seriesIn(alphaId, scopeFull));
  const a0 = await rec("case-a-before", "A", obsInput(sA, "case-a-before.json", REPRESENTATIVE));
  const a1 = await rec("case-a-after", "A", obsInput(sA, "case-a-after.json", REPRESENTATIVE));
  const a2 = await rec("case-a-inverted", "A", obsInput(sA, "case-a-inverted.json", REPRESENTATIVE));
  const cA1 = await cmp("A: before vs after", "A", a0, a1, toOnchain(compare(DESCRIPTOR, load("case-a-before.json"), load("case-a-after.json"), load("policy-direct.json"))));
  const cA2 = await cmp("A: after vs inverted", "A", a1, a2, toOnchain(compare(DESCRIPTOR, load("case-a-after.json"), load("case-a-inverted.json"), load("policy-direct.json"))));
  record.cases.A = { series: sA, observations: [a0, a1, a2], comparisons: [cA1, cA2], expected: "H(role|task) 1000000 -> 0; inverted keeps entropies, mismatch 0 -> 1000000", actual: { hRoleGivenTask: [(await registry.observationValues(a0))[2].value.toString(), (await registry.observationValues(a1))[2].value.toString()], mismatchInverted: (await registry.observationValues(a2))[6].value.toString() } };

  // Case B: maintenance cycle (ERC-8490) by the deployer + a seat change (second worker joins and leaves) associated with the after-observation
  const policy = { policyHash: ZeroHash, policyURI: "", supportedLayers: 0x0f, requiredLayers: 0, allowedTriggers: 0x0f, disclosure: 0, dueWindow: 0, pulseInterval: 0, maxInterval: [0, 0, 0, 0] };
  const baseline = [b32("l0"), b32("l1"), b32("l2"), b32("l3")];
  let head = await meditation.headOf(deployer.address);
  if (!head.enrolled) { await tx("8490 enroll deployer", "B", meditation.enroll(baseline, policy, ZeroAddress, 0)); head = await meditation.headOf(deployer.address); }
  if (network.name === "hardhat") { await ethers.provider.send("evm_increaseTime", [300]); await ethers.provider.send("evm_mine", []); }
  else { await new Promise((r) => setTimeout(r, 15000)); }
  const nowTs = Number((await ethers.provider.getBlock("latest"))!.timestamp);
  const enrolledAt = Number(head.enrolledAt);
  const startAt = Math.max(enrolledAt, nowTs - 60), endAt = nowTs - 10;
  const report = { baseVersion: head.stateVersion, preRoot: head.root, postCommitments: [baseline[0], b32("l1-after-clean:" + nowTs), baseline[2], baseline[3]], layerMask: 0x02, completedLayers: 0x02, opsMask: 0x0010, outcome: 0, trigger: 3, policyVersion: head.policyVersion, reportedStartedAt: startAt, reportedEndedAt: endAt, completedAt: [0, endAt - 5, 0, 0], nextPlannedAt: 0, restoresVersion: 0, recordHash: b32("cycle-record:" + nowTs), recordURI: "" };
  const repRc = await tx("8490 report cycle (layer 1 clean)", "B", meditation.report(deployer.address, report));
  const cycle = ev(meditation, repRc, "CycleRecorded");
  const sB = await open("beta/full (case B)", "B", seriesIn(betaId, scopeFull, { salt: b32("B") }));
  const b0 = await rec("case-b-before", "B", obsInput(sB, "case-a-before.json", REPRESENTATIVE));
  const b1 = await rec("case-b-after", "B", obsInput(sB, "case-a-after.json", REPRESENTATIVE));
  const refs = [{ kind: tag("sef.evidence.maintenance-cycle.v1"), version: 1, chainId: net.chainId, registry: record.contracts.meditationRegistry8490.address, subject: zeroPadValue(deployer.address, 32), ref: zeroPadValue(toBeHex(cycle.args.seq), 32), blockNumber: repRc.blockNumber, detailHash: keccak256(coder.encode(["uint64", "uint64", "uint8", "bytes32"], [cycle.args.baseVersion, cycle.args.newVersion, cycle.args.changedLayers, report.recordHash])), metricMask: 0x7f }];
  const assocRc = await tx("associate maintenance cycle with case-b-after", "B", registry.associate(b1, refs));
  const cB = await cmp("B: before vs after across the maintenance window", "B", b0, b1, toOnchain(compare(DESCRIPTOR, load("case-a-before.json"), load("case-a-after.json"), load("policy-direct.json"))));
  await tx("annotate comparison as confounded", "B", registry.annotate(cB, tag("sef.annotation.confounded.v1"), b32("maintenance cycle and other changes overlap in the window"), ""));
  record.cases.B = { series: sB, observations: [b0, b1], cycleSeq: cycle.args.seq.toString(), association: ev(registry, assocRc, "EvidenceAssociated").args.associationId, comparison: cB, expected: "association recorded without any magnitude; comparison delta on H(role|task) = -1000000 comes from the counts alone" };

  // Case C
  const child = load("case-c-child-task1.json");
  const sC = await open("alpha/task-1 child", "C", seriesIn(alphaId, child.scopeRuleHash, { parentSeriesId: sA, selectionHash: b32("selection: task-1 items only") }));
  const c1 = await rec("case-c-child-task1", "C", obsInput(sC, "case-c-child-task1.json", REPRESENTATIVE));
  let directRefused = false;
  try { await registry.recordComparison.staticCall({ left: a0, right: c1, questionHash: b32("parent vs child DIRECT"), policyHash: ZeroHash, resultCommitment: ZeroHash, metrics: Array.from({ length: 14 }, () => ({ verdict: 2, reasonCode: 0, delta: 0, deltaValidity: 1, adjustmentHash: ZeroHash })) }); } catch (e: any) { directRefused = String(e.message || e).includes("SEF_DirectNeedsSameScopeRule"); }
  const cC1 = await cmp("C: parent vs child (INCOMPARABLE)", "C", a0, c1, toOnchain(compare(DESCRIPTOR, load("case-a-before.json"), child, load("policy-direct.json"))));
  const replay = load("case-c-replay-before.json");
  const sR = await open("alpha/retained-group replay", "C", seriesIn(alphaId, replay.scopeRuleHash, { parentSeriesId: sA, selectionHash: b32("selection: retained group") }));
  const r0 = await rec("case-c-replay-before", "C", obsInput(sR, "case-c-replay-before.json", REPRESENTATIVE));
  const r1 = await rec("case-c-replay-after", "C", obsInput(sR, "case-c-replay-after.json", REPRESENTATIVE));
  const cC2 = await cmp("C: replay before vs after (ADJUSTED)", "C", r0, r1, toOnchain(compare(DESCRIPTOR, replay, load("case-c-replay-after.json"), load("policy-case-c-replay.json"))));
  record.cases.C = { childSeries: sC, childObservation: c1, directRefusedBySEF_DirectNeedsSameScopeRule: directRefused, uValidityOnChild: (await registry.observationValues(c1))[5].validity.toString(), comparisons: [cC1, cC2], expected: "DIRECT refused; U UNDEFINED (validity 2); INCOMPARABLE 0x0104 recorded; replay ADJUSTED 0x0302" };

  // Case D: recomputation attestations
  const alphaRe = recompute(DESCRIPTOR, load("case-e-swarm-alpha.json"));
  const sD = await open("alpha/case D", "D", seriesIn(alphaId, scopeFull, { salt: b32("D") }));
  const d0 = await rec("case-d (alpha fixture)", "D", obsInput(sD, "case-e-swarm-alpha.json", REPRESENTATIVE));
  const matchRc = await tx("attestRecomputation MATCH (from counts)", "D", registry.attestRecomputation({ observationId: d0, methodHash: b32("sef_recompute.py v0.1.0"), commitments: { counts: alphaRe.countsCommitment, evidence: alphaRe.evidenceCommitment, results: alphaRe.resultsCommitment }, level: 1, outcome: 0, values: [] }));
  const altered = load("case-e-swarm-alpha.json"); altered.tables[0].counts[0][0] = 2; const divRe = recompute(DESCRIPTOR, altered);
  const divRc = await tx("attestRecomputation DIVERGENT (one cell changed)", "D", registry.attestRecomputation({ observationId: d0, methodHash: b32("sef-recompute.ts v0.1.0"), commitments: { counts: divRe.countsCommitment, evidence: divRe.evidenceCommitment, results: divRe.resultsCommitment }, level: 1, outcome: 1, values: divRe.results.map((x: any) => (x.validity === "VALID" ? { value: x.value, validity: 1 } : { value: 0, validity: 2 })) }));
  const unRc = await tx("attestRecomputation MATERIAL_UNAVAILABLE", "D", registry.attestRecomputation({ observationId: d0, methodHash: b32("manual"), commitments: { counts: ZeroHash, evidence: ZeroHash, results: ZeroHash }, level: 0, outcome: 2, values: [] }));
  record.cases.D = { observation: d0, recomputations: [ev(registry, matchRc, "RecomputationAttested").args.recomputationId, ev(registry, divRc, "RecomputationAttested").args.recomputationId, ev(registry, unRc, "RecomputationAttested").args.recomputationId], observationStatusAfter: (await registry.getObservation(d0)).status.toString(), expected: "three attestations; observation stays RECORDED (1) with its original commitments" };

  // Case E
  const mA = load("case-e-swarm-alpha.json"), mB = load("case-e-swarm-beta.json"), mG = load("case-e-swarm-gamma-missing-stratum.json");
  const sEa = await open("alpha/case E", "E", seriesIn(alphaId, mA.scopeRuleHash, { salt: b32("E") }));
  const sEb = await open("beta/case E", "E", seriesIn(betaId, mB.scopeRuleHash, { salt: b32("E") }));
  const eA = await rec("case-e-swarm-alpha", "E", obsInput(sEa, "case-e-swarm-alpha.json", REPRESENTATIVE));
  const eB = await rec("case-e-swarm-beta", "E", obsInput(sEb, "case-e-swarm-beta.json", REPRESENTATIVE));
  const eG = await rec("case-e-swarm-gamma", "E", obsInput(sEb, "case-e-swarm-gamma-missing-stratum.json", REPRESENTATIVE, { window: { start: 1766019600, end: 1766023200 } }));
  const resE = compare(DESCRIPTOR, mA, mB, load("policy-case-e-standardized.json"));
  const cE = await cmp("E: alpha vs beta standardized", "E", eA, eB, toOnchain(resE));
  const cEg = await cmp("E: alpha vs gamma (missing stratum)", "E", eA, eG, toOnchain(compare(DESCRIPTOR, mA, mG, load("policy-case-e-standardized.json"))));
  const storedE = await registry.comparisonMetrics(cE);
  record.cases.E = { observations: [eA, eB, eG], comparisons: [cE, cEg], decomposition: resE.metrics[2].adjustment.decomposition, onchainHRoleGivenTask: { verdict: storedE[2].verdict.toString(), reasonCode: storedE[2].reasonCode.toString(), delta: storedE[2].delta.toString() }, expected: "raw -250000, within +500000, composition -750000, standardized +500000 (ADJUSTED 0x0301); gamma INSUFFICIENT 0x0202" };

  // Case F
  const sF = await open("beta/case F", "F", seriesIn(betaId, load("case-f-all-old.json").scopeRuleHash, { salt: b32("F") }));
  const f0 = await rec("case-f-all-old", "F", obsInput(sF, "case-f-all-old.json", REPRESENTATIVE));
  const f1 = await rec("case-f-all-new", "F", obsInput(sF, "case-f-all-new.json", REPRESENTATIVE));
  const cF = await cmp("F: old vs new", "F", f0, f1, toOnchain(compare(DESCRIPTOR, load("case-f-all-old.json"), load("case-f-all-new.json"), load("policy-direct.json"))));
  const stateBefore = (await registry.comparisonState(cF)).toString();
  await tx("annotate objection on case-f-all-new", "F", registry.annotate(f1, tag("sef.annotation.objection.v1"), b32("objection fixture"), ""));
  const stateAfterObjection = (await registry.comparisonState(cF)).toString();
  await tx("withdraw case-f-all-new", "F", registry.withdraw(f1));
  const stateAfterWithdraw = (await registry.comparisonState(cF)).toString();
  record.cases.F = { series: sF, observations: [f0, f1], comparison: cF, comparisonState: { afterRecord: stateBefore, afterObjection: stateAfterObjection, afterWithdraw: stateAfterWithdraw }, expected: "CURRENT (1) after record and after the objection; STALE (2) after withdrawal" };

  fs.mkdirSync(path.join(__dirname, "..", "deployments"), { recursive: true });
  const out = path.join(__dirname, "..", "deployments", `${network.name}.json`);
  fs.writeFileSync(out, JSON.stringify(record, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  console.log("wrote", out, "with", record.txs.length, "transactions");
}

main().catch((e) => { console.error(e); process.exit(1); });
