// SPDX-License-Identifier: CC0-1.0
// Exact replay of both Sepolia evidence runs (revision 0, then revision 1), block by block, on a local replica, and
// comparison with what was observed on Sepolia.
//
// The raw transactions of deployments/relay/phase-3.json (nonces 0-55) and deployments/relay/rev1.json (nonces
// 56-98) are mined locally at Sepolia's block numbers and timestamps and in Sepolia's order
// (deployments/relay/sepolia-observed.json and sepolia-observed-rev1.json). Every receipt's logs are then compared
// with the Sepolia receipt's logs digest, every revision-1 read-back with the Sepolia eth_call digest, and every
// revision-1 probe with the revert data or return data Sepolia gave. Gas used differs (Sepolia prices state creation
// higher); nothing else may.
//
//   SEF_SIM_PK=<key> SEF_REPLAY=1 npx hardhat run scripts/relay-verify-rev1.ts
//
// SEF_SIM_PK only configures the replica's funded account and may be any key; the script funds the deployer on the
// replica and the replay itself sends the stored signed bytes.
import { ethers } from "hardhat";
import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";

const DIR = path.join(__dirname, "..", "deployments", "relay");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8"));

async function main() {
  const p = ethers.provider;
  const phases = [
    { revision: 0, plan: read("phase-3.json"), seen: read("sepolia-observed.json") },
    { revision: 1, plan: read("rev1.json"), seen: read("sepolia-observed-rev1.json") },
  ];

  // The replica funds only SEF_SIM_PK's account; the stored transactions are the deployer's, so fund it here.
  await p.send("hardhat_setBalance", [phases[0].seen.deployer, "0x3635c9adc5dea00000"]);
  await p.send("evm_setAutomine", [false]);
  let replayedBlocks = 0;
  for (const ph of phases) {
    const byNonce = new Map<number, any>(ph.plan.txs.map((t: any) => [t.nonce, t]));
    for (const bn of Object.keys(ph.seen.blocks).map(Number).sort((a, b) => a - b)) {
      const cur = Number(await p.send("eth_blockNumber", []));
      const gap = bn - cur - 1;
      if (gap < 0) throw new Error(`replica already past block ${bn}`);
      if (gap > 0) await p.send("hardhat_mine", ["0x" + gap.toString(16), "0x1"]);
      for (const t of ph.seen.txs.filter((x: any) => x.block === bn).sort((a: any, b: any) => a.nonce - b.nonce)) {
        if ((await p.send("eth_sendRawTransaction", [byNonce.get(t.nonce).raw])) !== t.hash) throw new Error(`hash mismatch at nonce ${t.nonce}`);
      }
      await p.send("evm_mine", [ph.seen.blocks[String(bn)].timestamp]);
      replayedBlocks += 1;
    }
  }

  const report: any = { chainId: 11155111, replayedBlocks, txs: [], reads: [], probes: [], allMatch: true };
  for (const ph of phases) {
    for (const t of ph.seen.txs) {
      const rc = await p.send("eth_getTransactionReceipt", [t.hash]);
      const blk = await p.send("eth_getBlockByNumber", [rc.blockNumber, false]);
      const logs = rc.logs.map((l: any) => [l.address.toLowerCase(), l.topics, l.data]);
      const digest = sha(JSON.stringify(logs)).slice(0, 16);
      const row = {
        revision: ph.revision, nonce: t.nonce, hash: t.hash, block: Number(rc.blockNumber), status: rc.status,
        contractAddress: rc.contractAddress, sepoliaGasUsed: t.gasUsed, replicaGasUsed: Number(rc.gasUsed), logs: logs.length, logsDigest: digest,
        match: Number(rc.blockNumber) === t.block && Number(blk.timestamp) === ph.seen.blocks[String(t.block)].timestamp && rc.status === t.status && digest === t.logsDigest && logs.length === t.logs,
      };
      if (!row.match) report.allMatch = false;
      report.txs.push(row);
    }
  }

  const plan = phases[1].plan, seen = phases[1].seen;
  const at = "0x" + seen.reads.block.toString(16);
  const calls = plan.reads.calls.map((c: any) => [c.name, c.data]);
  report.readsCallsMatch = sha(JSON.stringify(calls)) === seen.reads.callsDigest;
  if (!report.readsCallsMatch) report.allMatch = false;
  for (let i = 0; i < calls.length; i++) {
    const out = await p.send("eth_call", [{ to: plan.reads.to, data: calls[i][1] }, at]);
    const exp = seen.reads.results[i];
    const match = exp.name === calls[i][0] && sha(out) === exp.sha256;
    if (!match) report.allMatch = false;
    report.reads.push({ name: calls[i][0], match, result: out });
  }

  for (let i = 0; i < plan.probes.length; i++) {
    const pr = plan.probes[i], exp = seen.probes[i];
    let outcome = "success", data = "";
    try { data = await p.send("eth_call", [{ from: pr.from, to: pr.to, data: pr.data }, at]); }
    catch (e: any) { outcome = "revert"; data = e?.data ?? e?.error?.data ?? ""; }
    const match = exp.name === pr.name && exp.outcome === outcome && exp.data === data && outcome === pr.expect;
    if (!match) report.allMatch = false;
    report.probes.push({ name: pr.name, expected: pr.error ?? "success", outcome, data, match });
  }

  fs.writeFileSync(path.join(DIR, "replay-report-rev1.json"), JSON.stringify(report, null, 2) + "\n");
  const bad = report.txs.filter((r: any) => !r.match).map((r: any) => r.nonce);
  console.log(`replayed ${report.txs.length} txs in ${replayedBlocks} Sepolia blocks; logs mismatches: ${bad.length ? bad.join(",") : "none"}; ` +
    `reads ${report.reads.filter((r: any) => r.match).length}/${report.reads.length}; probes ${report.probes.filter((r: any) => r.match).length}/${report.probes.length}; allMatch=${report.allMatch}`);
  if (!report.allMatch) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
