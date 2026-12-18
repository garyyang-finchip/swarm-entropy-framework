// SPDX-License-Identifier: CC0-1.0
import { ethers } from "hardhat";
import { AbiCoder, keccak256, toUtf8Bytes, ZeroHash, ZeroAddress, Contract, Signer } from "ethers";

export const coder = AbiCoder.defaultAbiCoder();
export const tag = (s: string) => keccak256(toUtf8Bytes(s));
export const b32 = (s: string) => keccak256(toUtf8Bytes(s));

export const TYPE = {
  MEASURE: tag("sef.type.measure.v1"),
  SERIES: tag("sef.type.series.v1"),
  OBSERVATION: tag("sef.type.observation.v1"),
  COMPARISON: tag("sef.type.comparison.v1"),
  RECOMPUTATION: tag("sef.type.recomputation.v1"),
  ASSOCIATION: tag("sef.type.association.v1"),
  ANNOTATION: tag("sef.type.annotation.v1"),
};

export const Unit = { MICROBIT: 0, PPM: 1, COUNT: 2, BYTES: 3, SECONDS: 4 };
export const Validity = { NOT_REPORTED: 0, VALID: 1, UNDEFINED: 2, INSUFFICIENT_PRECISION: 3, UNSUPPORTED: 4 };
export const Role = { EXTERNAL: 0, SWARM_ACCOUNT: 1, REPRESENTATIVE: 2, MEMBER: 3 };
export const Coverage = { UNKNOWN: 0, NONE_WITHIN_COVERAGE: 1, OBSERVED: 2 };
export const Verdict = { INCOMPARABLE: 0, INSUFFICIENT: 1, DIRECT: 2, ADJUSTED: 3 };
export const DeltaValidity = { NONE: 0, VALID: 1, INSUFFICIENT_PRECISION: 2 };
export const Level = { COMMITMENT_ONLY: 0, FROM_COUNTS: 1, FROM_RAW_EVIDENCE: 2 };
export const Outcome = { MATCH: 0, DIVERGENT: 1, MATERIAL_UNAVAILABLE: 2 };
export const SeriesStatus = { NONE: 0, OPEN: 1, SEALED: 2 };
export const ObsStatus = { NONE: 0, RECORDED: 1, SUPERSEDED: 2, WITHDRAWN: 3 };
export const CmpState = { NONE: 0, CURRENT: 1, STALE: 2 };
export const SubjectKind = { NATIVE_SWARM: 0, EXTERNAL: 1 };

export const REASON = { SCOPE_RULE_DIFFERS: 0x0104, NO_COMMON_STRATUM: 0x0202, VALUE_UNDEFINED: 0x0207, STANDARDIZED_WEIGHTS: 0x0301, COMMON_SCOPE_REPLAY: 0x0302, EVIDENCE_MISSING: 0x0201 };

export const ROLE_WORKER = tag("sai.role.worker");
export const DP = { ACTIVATE: 0, ABORT: 1, SUSPEND: 2, RESUME: 3, ADVANCE: 4, CONCLUDE: 5, DISSOLVE: 6, SUCCEED: 7, ADMIT: 8, REMOVE: 9, REINSTATE: 10, AMEND: 11, ATTACH: 12, DETACH: 13, SET_ACCOUNT: 14, REPRESENT: 15 };

/** The reference measure of assets/erc-9999/examples/measure-reference-v1.json (14 metrics). */
export const REFERENCE_METRICS = [
  ["sef:allocation/h-task/v1", "sef:joint-counts/v1", Unit.MICROBIT],
  ["sef:allocation/h-role/v1", "sef:joint-counts/v1", Unit.MICROBIT],
  ["sef:allocation/h-role-given-task/v1", "sef:joint-counts/v1", Unit.MICROBIT],
  ["sef:allocation/h-task-given-role/v1", "sef:joint-counts/v1", Unit.MICROBIT],
  ["sef:allocation/mi-task-role/v1", "sef:joint-counts/v1", Unit.MICROBIT],
  ["sef:allocation/u-task-from-role/v1", "sef:joint-counts/v1", Unit.PPM],
  ["sef:allocation/mismatch/v1", "sef:joint-counts/v1", Unit.PPM],
  ["sef:propagation/h-version/v1", "sef:joint-counts/v1", Unit.MICROBIT],
  ["sef:propagation/target-coverage/v1", "sef:share/v1", Unit.PPM],
  ["sef:propagation/on-time-lower/v1", "sef:share/v1", Unit.PPM],
  ["sef:propagation/on-time-upper/v1", "sef:share/v1", Unit.PPM],
  ["sef:knowledge/duplicate-share/v1", "sef:share/v1", Unit.PPM],
  ["sef:knowledge/conflict-share/v1", "sef:share/v1", Unit.PPM],
  ["sef:knowledge/entries/v1", "sef:joint-counts/v1", Unit.COUNT],
] as const;

export const REFERENCE_DESCRIPTOR_HASH = "0xfe87bc4de1eeff756a2f3948ab37ae119436da9c6e635e6f697f0924010bbb77";
export const REFERENCE_MEASURE_ID = "0xd9441bb09c4da167ca991fddd8746e093e0227633ae15149de79b33290bbc968";

export function referenceMeasureInput() {
  return {
    descriptorHash: REFERENCE_DESCRIPTOR_HASH,
    descriptorURI: "https://github.com/garyyang-finchip/swarm-entropy-framework/blob/main/assets/erc-9999/examples/measure-reference-v1.json",
    metrics: REFERENCE_METRICS.map(([id, algo, unit]) => ({ metricId: tag(id), algorithmId: tag(algo), unit })),
  };
}

/** values: array of 14 numbers or null (null -> UNDEFINED). */
export function values(vals: (number | null)[]) {
  return vals.map((v) => (v === null ? { value: 0, validity: Validity.UNDEFINED } : { value: v, validity: Validity.VALID }));
}

export function subjectNative(registry: string, swarmId: string, chainId: bigint) {
  return { kind: SubjectKind.NATIVE_SWARM, chainId, registry, id: swarmId };
}
export function subjectExternal(label: string) {
  return { kind: SubjectKind.EXTERNAL, chainId: 0n, registry: ZeroAddress, id: tag(label) };
}

export function seriesInput(subject: any, measureId: string, over: Partial<any> = {}) {
  return {
    subject,
    measureId,
    scopeRuleHash: b32("scope:full"),
    planHash: b32("plan:v1"),
    parentSeriesId: ZeroHash,
    selectionHash: ZeroHash,
    comparabilityClass: b32("class:reference"),
    salt: ZeroHash,
    ...over,
  };
}

export function observationInput(seriesId: string, vals: (number | null)[], over: Partial<any> = {}) {
  return {
    seriesId,
    window: { start: 1766016000, end: 1766019600 },
    scopeInstanceHash: b32("instance:1"),
    contextHash: b32("context:baseline"),
    source: { blockNumber: 0, blockHash: ZeroHash },
    commitments: { counts: b32("counts:1"), evidence: b32("evidence:1"), results: b32("results:1") },
    values: values(vals),
    role: Role.EXTERNAL,
    flows: { members: Coverage.UNKNOWN, information: Coverage.UNKNOWN, resources: Coverage.UNKNOWN },
    revises: ZeroHash,
    ...over,
  };
}

export function metricCmp(verdict: number, reasonCode = 0, delta: bigint | number = 0, deltaValidity = DeltaValidity.NONE, adjustmentHash = ZeroHash) {
  return { verdict, reasonCode, delta, deltaValidity, adjustmentHash };
}

/** Fourteen DIRECT entries with the given deltas (right minus left). */
export function directAll(deltas: (number | bigint)[]) {
  return deltas.map((d) => metricCmp(Verdict.DIRECT, 0, d, DeltaValidity.VALID));
}

export async function deploySEF() {
  const Measures = await ethers.getContractFactory("SEFMeasureRegistry");
  const measures = await Measures.deploy();
  const Registry = await ethers.getContractFactory("SwarmEntropyRegistry");
  const registry = await Registry.deploy(await measures.getAddress());
  return { measures, registry };
}

/** Deploys the vendored ERC-8447 reference registry (ethereum/ERCs @ 70aee83d) with its external libraries. */
export async function deploySwarmRegistry8447() {
  const SpecValidator = await ethers.getContractFactory("contracts/fixtures/erc8447/libraries/SpecValidator.sol:SpecValidator");
  const specValidator = await SpecValidator.deploy();
  const LifecycleLib = await ethers.getContractFactory("contracts/fixtures/erc8447/libraries/LifecycleLib.sol:LifecycleLib", {
    libraries: { SpecValidator: await specValidator.getAddress() },
  });
  const lifecycle = await LifecycleLib.deploy();
  const MembershipLib = await ethers.getContractFactory("contracts/fixtures/erc8447/libraries/MembershipLib.sol:MembershipLib");
  const membership = await MembershipLib.deploy();
  const ResourceLib = await ethers.getContractFactory("contracts/fixtures/erc8447/libraries/ResourceLib.sol:ResourceLib");
  const resource = await ResourceLib.deploy();
  const SwarmRegistry = await ethers.getContractFactory("contracts/fixtures/erc8447/SwarmRegistry.sol:SwarmRegistry", {
    libraries: {
      LifecycleLib: await lifecycle.getAddress(),
      MembershipLib: await membership.getAddress(),
      ResourceLib: await resource.getAddress(),
    },
  });
  const swarms = await SwarmRegistry.deploy([], []);
  return swarms;
}

export async function deployMeditation8490() {
  const F = await ethers.getContractFactory("contracts/fixtures/erc8490/AgentMeditationRegistry.sol:AgentMeditationRegistry");
  return F.deploy();
}

export const CHARTER_HASH = b32("charter:test:v1");

/** Minimal-profile spec: one worker role, one GATED phase, every decision point held by `authority`. */
export function minimalSpec(authority: string) {
  const authorities = Array.from({ length: 16 }, () => ({ kind: 1, target: authority, roleId: ZeroHash }));
  return {
    roles: [{ roleId: ROLE_WORKER, min: 1, max: 0, eligibility: ZeroAddress, selfJoin: false }],
    phases: [{
      name: b32("phase:work"), payoff: tag("sai.payoff.shared"), topology: tag("sai.topology.partitioned"),
      coordination: tag("sai.coordination.leader"), boundary: 1, admission: 0, inputWindow: 0, descriptorHash: ZeroHash,
    }],
    authorities,
    activation: 1, // AUTHORITY
    contributions: 0,
    minMembers: 1,
    maxMembers: 0,
    recruitmentWindow: 86400,
    maxDuration: 0,
    inactivityTimeout: 86400 * 30,
    ineligibleGrace: 0,
    settlementWindow: 0,
    amendmentExitWindow: 0,
    descriptorHash: ZeroHash,
  };
}

/** Forms a swarm, admits + activates `members` as workers, sets a TestSwarmAccount, activates the swarm. */
export async function formActiveSwarm(swarms: Contract, initiator: Signer, members: Signer[], label = "swarm") {
  const spec = minimalSpec(await initiator.getAddress());
  const objective = { objectiveHash: b32("objective:" + label), kind: 0, acceptanceAuthority: ZeroAddress, obligation: { chainId: 0, target: ZeroAddress, id: 0 }, milestoneCount: 0 };
  const origin = { kind: tag("sai.origin.initiator"), ref: ZeroHash };
  const tx = await (swarms.connect(initiator) as Contract).form(spec, CHARTER_HASH, ZeroHash, "", ZeroHash, origin, objective);
  const rc = await tx.wait();
  const ev = rc!.logs.map((l: any) => { try { return swarms.interface.parseLog(l); } catch { return null; } }).find((e: any) => e && e.name === "SwarmFormed");
  const swarmId: string = ev!.args.swarmId;
  for (const m of members) {
    await (swarms.connect(initiator) as Contract).admit(swarmId, await m.getAddress(), ROLE_WORKER);
    await (swarms.connect(m) as Contract).acceptCharter(swarmId, CHARTER_HASH);
  }
  const Account = await ethers.getContractFactory("TestSwarmAccount");
  const account = await Account.deploy(swarmId, await swarms.getAddress(), await initiator.getAddress());
  await (swarms.connect(initiator) as Contract).setAccount(swarmId, await account.getAddress());
  await (swarms.connect(initiator) as Contract).activate(swarmId);
  return { swarmId, account };
}

export function parseEvent(contract: Contract, receipt: any, name: string) {
  for (const l of receipt.logs) {
    try { const e = contract.interface.parseLog(l); if (e && e.name === name) return e; } catch { /* other contract */ }
  }
  throw new Error("event not found: " + name);
}

export async function chainId() {
  return (await ethers.provider.getNetwork()).chainId;
}
