// SPDX-License-Identifier: CC0-1.0
import { expect } from "chai";
import { ethers } from "hardhat";
import { ZeroAddress, ZeroHash } from "ethers";
import { deploySEF, deploySwarmRegistry8447, formActiveSwarm, referenceMeasureInput, REFERENCE_MEASURE_ID, seriesInput, subjectNative, subjectExternal, observationInput, Role, chainId, b32, parseEvent } from "./helpers";

const VALS = [1000000, 1000000, 1000000, 1000000, 0, 0, 500000, 0, 0, 625000, 750000, 266667, 66667, 15];

describe("Subjects and issuer identity against the ERC-8447 reference registry", () => {
  async function setup() {
    const [initiator, member, outsider] = await ethers.getSigners();
    const { measures, registry } = await deploySEF();
    await measures.registerMeasure(referenceMeasureInput());
    const swarms = await deploySwarmRegistry8447();
    const { swarmId, account } = await formActiveSwarm(swarms, initiator, [member]);
    const cid = await chainId();
    const subject = subjectNative(await swarms.getAddress(), swarmId, cid);
    return { initiator, member, outsider, measures, registry, swarms, swarmId, account, cid, subject };
  }

  it("accepts a native subject that exists and refuses one that does not", async () => {
    const { registry, swarms, subject, cid } = await setup();
    await expect(registry.openSeries(seriesInput(subject, REFERENCE_MEASURE_ID))).to.emit(registry, "SeriesOpened");
    const missing = subjectNative(await swarms.getAddress(), b32("no-such-swarm"), cid);
    await expect(registry.openSeries(seriesInput(missing, REFERENCE_MEASURE_ID))).to.be.revertedWithCustomError(registry, "SEF_SubjectUnverifiable");
    const Empty = await ethers.getContractFactory("EmptySwarmRegistry");
    const empty = await Empty.deploy();
    await expect(registry.openSeries(seriesInput(subjectNative(await empty.getAddress(), b32("x"), cid), REFERENCE_MEASURE_ID))).to.be.revertedWithCustomError(registry, "SEF_SubjectUnverifiable");
    // a contract that does not report the ERC-8447 interface
    await expect(registry.openSeries(seriesInput(subjectNative(await registry.getAddress(), b32("x"), cid), REFERENCE_MEASURE_ID))).to.be.revertedWithCustomError(registry, "SEF_SubjectUnverifiable");
    // wrong chain
    await expect(registry.openSeries(seriesInput({ ...subject, chainId: cid + 1n }, REFERENCE_MEASURE_ID))).to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(7);
    // no code
    await expect(registry.openSeries(seriesInput(subjectNative(ZeroAddress, b32("x"), cid), REFERENCE_MEASURE_ID))).to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(8);
  });

  it("records an external subject without any check, but refuses native roles on it", async () => {
    const { registry, outsider } = await setup();
    const r = registry.connect(outsider) as any;
    const seriesId = await r.openSeries.staticCall(seriesInput(subjectExternal("ext"), REFERENCE_MEASURE_ID));
    await r.openSeries(seriesInput(subjectExternal("ext"), REFERENCE_MEASURE_ID));
    await expect(r.record(observationInput(seriesId, VALS, { role: Role.MEMBER }))).to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(9);
    await expect(r.record(observationInput(seriesId, VALS, { role: Role.EXTERNAL }))).to.emit(registry, "ObservationRecorded");
  });

  it("EXTERNAL: anyone may observe a native subject; the phase boundary is snapshotted", async () => {
    const { registry, outsider, subject } = await setup();
    const r = registry.connect(outsider) as any;
    const seriesId = await r.openSeries.staticCall(seriesInput(subject, REFERENCE_MEASURE_ID));
    await r.openSeries(seriesInput(subject, REFERENCE_MEASURE_ID));
    const obsId = await r.record.staticCall(observationInput(seriesId, VALS));
    await r.record(observationInput(seriesId, VALS));
    const o = await registry.getObservation(obsId);
    expect(o.role).to.equal(Role.EXTERNAL);
    expect(o.ruleBoundary).to.equal(2); // GATED
    expect(o.retrospective).to.equal(true); // the series was opened after the window started (fixture window is in the past)
  });

  it("MEMBER: only an ACTIVE member; the seat epoch is recorded; a seat that exited is refused", async () => {
    const { registry, swarms, member, outsider, subject, swarmId } = await setup();
    const asMember = registry.connect(member) as any;
    const seriesId = await asMember.openSeries.staticCall(seriesInput(subject, REFERENCE_MEASURE_ID));
    await asMember.openSeries(seriesInput(subject, REFERENCE_MEASURE_ID));
    const obsId = await asMember.record.staticCall(observationInput(seriesId, VALS, { role: Role.MEMBER }));
    await asMember.record(observationInput(seriesId, VALS, { role: Role.MEMBER }));
    expect((await registry.getObservation(obsId)).issuerSeatEpoch).to.equal(0n);
    // an outsider claiming MEMBER on its own series is refused
    const asOut = registry.connect(outsider) as any;
    const s2 = await asOut.openSeries.staticCall(seriesInput(subject, REFERENCE_MEASURE_ID));
    await asOut.openSeries(seriesInput(subject, REFERENCE_MEASURE_ID));
    await expect(asOut.record(observationInput(s2, VALS, { role: Role.MEMBER }))).to.be.revertedWithCustomError(registry, "SEF_RoleNotHeld").withArgs(Role.MEMBER, outsider.address);
    // after leaving, the member is refused too — the registry reads the ledger at submission, never an earlier answer
    await (swarms.connect(member) as any).leave(swarmId);
    await expect(asMember.record(observationInput(seriesId, VALS, { role: Role.MEMBER, window: { start: 1766019600, end: 1766023200 } }))).to.be.revertedWithCustomError(registry, "SEF_RoleNotHeld");
  });

  it("REPRESENTATIVE: isAuthorized(swarmId, REPRESENT, caller) must hold", async () => {
    const { registry, initiator, outsider, subject } = await setup();
    const asInit = registry.connect(initiator) as any;
    const seriesId = await asInit.openSeries.staticCall(seriesInput(subject, REFERENCE_MEASURE_ID));
    await asInit.openSeries(seriesInput(subject, REFERENCE_MEASURE_ID));
    await expect(asInit.record(observationInput(seriesId, VALS, { role: Role.REPRESENTATIVE }))).to.emit(registry, "ObservationRecorded");
    const asOut = registry.connect(outsider) as any;
    const s2 = await asOut.openSeries.staticCall(seriesInput(subject, REFERENCE_MEASURE_ID));
    await asOut.openSeries(seriesInput(subject, REFERENCE_MEASURE_ID));
    await expect(asOut.record(observationInput(s2, VALS, { role: Role.REPRESENTATIVE }))).to.be.revertedWithCustomError(registry, "SEF_RoleNotHeld");
  });

  it("SWARM_ACCOUNT: the bound account itself, while the swarm is not dissolved", async () => {
    const { registry, swarms, initiator, account, subject, swarmId } = await setup();
    const iface = registry.interface;
    const sIn = seriesInput(subject, REFERENCE_MEASURE_ID);
    const openTx = await account.exec(await registry.getAddress(), iface.encodeFunctionData("openSeries", [sIn]));
    const seriesId: string = parseEvent(registry as any, await openTx.wait(), "SeriesOpened").args.seriesId;
    const oIn = observationInput(seriesId, VALS, { role: Role.SWARM_ACCOUNT });
    await account.exec(await registry.getAddress(), iface.encodeFunctionData("record", [oIn]));
    expect((await registry.getSeries(seriesId)).observationCount).to.equal(1n);
    // the initiator is not the account
    const asInit = registry.connect(initiator) as any;
    const s2 = await asInit.openSeries.staticCall(sIn);
    await asInit.openSeries(sIn);
    await expect(asInit.record(observationInput(s2, VALS, { role: Role.SWARM_ACCOUNT }))).to.be.revertedWithCustomError(registry, "SEF_RoleNotHeld");
    // after conclusion and dissolution the account no longer speaks for the swarm
    await (swarms.connect(initiator) as any).conclude(swarmId, 1, ZeroHash);
    await (swarms.connect(initiator) as any).dissolve(swarmId);
    const oIn2 = observationInput(seriesId, VALS, { role: Role.SWARM_ACCOUNT, window: { start: 1766019600, end: 1766023200 } });
    await expect(account.exec(await registry.getAddress(), iface.encodeFunctionData("record", [oIn2]))).to.be.revertedWithCustomError(registry, "SEF_RoleNotHeld");
  });

  it("a failing registry read refuses the observation instead of reusing an earlier identity", async () => {
    const { registry, member, cid } = await setup();
    const Flaky = await ethers.getContractFactory("FlakySwarmRegistry");
    const flaky = await Flaky.deploy();
    const subject = subjectNative(await flaky.getAddress(), await flaky.SWARM(), cid);
    const r = registry.connect(member) as any;
    const seriesId = await r.openSeries.staticCall(seriesInput(subject, REFERENCE_MEASURE_ID));
    await r.openSeries(seriesInput(subject, REFERENCE_MEASURE_ID));
    await expect(r.record(observationInput(seriesId, VALS, { role: Role.MEMBER }))).to.emit(registry, "ObservationRecorded");
    await flaky.setBroken(true);
    const second = observationInput(seriesId, VALS, { role: Role.MEMBER, window: { start: 1766019600, end: 1766023200 } });
    await expect(r.record(second)).to.be.revertedWithCustomError(registry, "SEF_IdentityUnverifiable");
    // even an EXTERNAL observation needs the swarm read for the boundary snapshot; it is refused while the read fails
    await expect(r.record({ ...second, role: Role.EXTERNAL })).to.be.revertedWithCustomError(registry, "SEF_IdentityUnverifiable");
    await flaky.setBroken(false);
    await expect(r.record(second)).to.emit(registry, "ObservationRecorded");
  });

  it("a child series needs the same subject, a different scope rule and a selection basis", async () => {
    const { registry, subject } = await setup();
    const parentIn = seriesInput(subject, REFERENCE_MEASURE_ID);
    const parentId = await registry.openSeries.staticCall(parentIn);
    await registry.openSeries(parentIn);
    await expect(registry.openSeries(seriesInput(subject, REFERENCE_MEASURE_ID, { parentSeriesId: parentId, scopeRuleHash: b32("scope:task1") }))).to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(6);
    await expect(registry.openSeries(seriesInput(subject, REFERENCE_MEASURE_ID, { parentSeriesId: parentId, selectionHash: b32("sel") }))).to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(15);
    await expect(registry.openSeries(seriesInput(subjectExternal("other"), REFERENCE_MEASURE_ID, { parentSeriesId: parentId, scopeRuleHash: b32("scope:task1"), selectionHash: b32("sel") }))).to.be.revertedWithCustomError(registry, "SEF_BadInput").withArgs(16);
    await expect(registry.openSeries(seriesInput(subject, REFERENCE_MEASURE_ID, { parentSeriesId: b32("ghost"), scopeRuleHash: b32("scope:task1"), selectionHash: b32("sel") }))).to.be.revertedWithCustomError(registry, "SEF_BadParent");
    const tx = await registry.openSeries(seriesInput(subject, REFERENCE_MEASURE_ID, { parentSeriesId: parentId, scopeRuleHash: b32("scope:task1"), selectionHash: b32("sel") }));
    const ev = parseEvent(registry as any, await tx.wait(), "SeriesOpened");
    expect(ev.args.parentSeriesId).to.equal(parentId);
  });
});
