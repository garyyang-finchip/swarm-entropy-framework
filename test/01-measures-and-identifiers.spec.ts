// SPDX-License-Identifier: CC0-1.0
import { expect } from "chai";
import { ethers } from "hardhat";
import { keccak256, ZeroHash, ZeroAddress, Interface } from "ethers";
import * as fs from "fs";
import * as path from "path";
import { coder, tag, TYPE, Unit, deploySEF, referenceMeasureInput, REFERENCE_MEASURE_ID, seriesInput, subjectExternal, observationInput, chainId } from "./helpers";
import { measureId as clientMeasureId, recompute } from "../clients/ts/sef-recompute";

const EX = path.join(__dirname, "..", "assets", "erc-9999", "examples");
const load = (f: string) => JSON.parse(fs.readFileSync(path.join(EX, f), "utf8"));

describe("Measures and identifiers", () => {
  it("derives measureId from content only and matches the off-chain client", async () => {
    const { measures } = await deploySEF();
    const input = referenceMeasureInput();
    const onchain = await measures.measureIdOf(input);
    const client = clientMeasureId(load("measure-reference-v1.json"));
    expect(onchain).to.equal(client.measureId);
    expect(onchain).to.equal(REFERENCE_MEASURE_ID);
    // the URI is not part of the identifier
    const other = { ...input, descriptorURI: "ipfs://somewhere-else" };
    expect(await measures.measureIdOf(other)).to.equal(onchain);
  });

  it("registers once; a second registration by anyone returns the same id and emits nothing", async () => {
    const { measures } = await deploySEF();
    const [a, b] = await ethers.getSigners();
    const input = referenceMeasureInput();
    await expect(measures.connect(a).registerMeasure(input)).to.emit(measures, "MeasureRegistered");
    const before = await measures.getMeasure(REFERENCE_MEASURE_ID);
    await expect(measures.connect(b).registerMeasure(input)).to.not.emit(measures, "MeasureRegistered");
    const after = await measures.getMeasure(REFERENCE_MEASURE_ID);
    expect(after.registeredBy).to.equal(before.registeredBy);
    expect(after.metricCount).to.equal(14);
    expect((await measures.metricAt(REFERENCE_MEASURE_ID, 5)).unit).to.equal(Unit.PPM);
  });

  it("rejects empty, oversized, zero and duplicate metric ids", async () => {
    const { measures } = await deploySEF();
    const base = referenceMeasureInput();
    await expect(measures.registerMeasure({ ...base, metrics: [] })).to.be.revertedWithCustomError(measures, "SEF_BadInput").withArgs(1);
    const dup = { ...base, metrics: [base.metrics[0], base.metrics[0]] };
    await expect(measures.registerMeasure(dup)).to.be.revertedWithCustomError(measures, "SEF_BadInput").withArgs(2);
    const zero = { ...base, metrics: [{ metricId: ZeroHash, algorithmId: tag("x"), unit: 0 }] };
    await expect(measures.registerMeasure(zero)).to.be.revertedWithCustomError(measures, "SEF_BadInput").withArgs(2);
    const tooMany = { ...base, metrics: Array.from({ length: 65 }, (_, i) => ({ metricId: tag("m" + i), algorithmId: tag("a"), unit: 0 })) };
    await expect(measures.registerMeasure(tooMany)).to.be.revertedWithCustomError(measures, "SEF_BadInput").withArgs(1);
  });

  it("derives seriesId and observationId exactly as the ERC specifies (reproducible off-chain)", async () => {
    const { measures, registry } = await deploySEF();
    const [controller] = await ethers.getSigners();
    await measures.registerMeasure(referenceMeasureInput());
    const cid = await chainId();
    const sIn = seriesInput(subjectExternal("ext:1"), REFERENCE_MEASURE_ID);
    const content = keccak256(coder.encode(
      ["tuple(uint8 kind,uint64 chainId,address registry,bytes32 id)", "bytes32", "bytes32", "bytes32", "bytes32", "bytes32", "bytes32", "bytes32"],
      [sIn.subject, sIn.measureId, sIn.scopeRuleHash, sIn.planHash, sIn.parentSeriesId, sIn.selectionHash, sIn.comparabilityClass, sIn.salt]));
    const expectedSeries = keccak256(coder.encode(["bytes32", "uint256", "address", "address", "bytes32"], [TYPE.SERIES, cid, await registry.getAddress(), controller.address, content]));
    const seriesId = await registry.openSeries.staticCall(sIn);
    expect(seriesId).to.equal(expectedSeries);
    await registry.openSeries(sIn);

    const r = recompute(load("measure-reference-v1.json"), load("case-a-before.json"));
    const oIn = observationInput(seriesId, r.results.map((x: any) => x.value), { commitments: { counts: r.countsCommitment, evidence: r.evidenceCommitment, results: r.resultsCommitment } });
    const valuesHash = keccak256(coder.encode(["tuple(uint64 value,uint8 validity)[]"], [oIn.values]));
    const oContent = keccak256(coder.encode(
      ["bytes32", "tuple(uint48 start,uint48 end)", "bytes32", "bytes32", "tuple(uint64 blockNumber,bytes32 blockHash)", "tuple(bytes32 counts,bytes32 evidence,bytes32 results)", "bytes32", "uint8", "tuple(uint8 members,uint8 information,uint8 resources)", "bytes32"],
      [oIn.seriesId, oIn.window, oIn.scopeInstanceHash, oIn.contextHash, oIn.source, oIn.commitments, valuesHash, oIn.role, oIn.flows, oIn.revises]));
    const expectedObs = keccak256(coder.encode(["bytes32", "uint256", "address", "address", "bytes32"], [TYPE.OBSERVATION, cid, await registry.getAddress(), controller.address, oContent]));
    expect(await registry.record.staticCall(oIn)).to.equal(expectedObs);
    await expect(registry.record(oIn)).to.emit(registry, "ObservationRecorded");
    expect(await registry.seriesObservationAt(seriesId, 0)).to.equal(expectedObs);
    const stored = await registry.observationValues(expectedObs);
    expect(stored.length).to.equal(14);
    expect(stored[2].value).to.equal(1000000n); // H(role|task) of [[2,2],[2,2]]
  });

  it("reports ERC-165 interface identifiers and writes them to the vectors file", async () => {
    const { measures, registry } = await deploySEF();
    const idOf = (abi: any[]) => {
      const iface = new Interface(abi);
      let x = 0n;
      iface.forEachFunction((f) => { x ^= BigInt(f.selector); });
      return "0x" + x.toString(16).padStart(8, "0");
    };
    const mArt = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "artifacts", "contracts", "interfaces", "ISEFMeasureRegistry.sol", "ISEFMeasureRegistry.json"), "utf8"));
    const rArt = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "artifacts", "contracts", "interfaces", "ISwarmEntropyRegistry.sol", "ISwarmEntropyRegistry.json"), "utf8"));
    const mId = idOf(mArt.abi), rId = idOf(rArt.abi);
    expect(await measures.supportsInterface(mId)).to.equal(true);
    expect(await registry.supportsInterface(rId)).to.equal(true);
    expect(await registry.supportsInterface("0x01ffc9a7")).to.equal(true);
    expect(await registry.supportsInterface("0xffffffff")).to.equal(false);
    const out = { ISEFMeasureRegistry: mId, ISwarmEntropyRegistry: rId, note: "ERC-165 identifiers computed from the interface ABIs; verified against supportsInterface of the reference deployment" };
    fs.mkdirSync(path.join(__dirname, "..", "assets", "erc-9999", "vectors"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "..", "assets", "erc-9999", "vectors", "interface-ids.json"), JSON.stringify(out, null, 2) + "\n");
  });

  it("refuses a registry address without code", async () => {
    const F = await ethers.getContractFactory("SwarmEntropyRegistry");
    await expect(F.deploy(ZeroAddress)).to.be.revertedWithCustomError(F, "SEF_BadInput").withArgs(8);
  });
});
