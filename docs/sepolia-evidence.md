# Sepolia evidence — status: PENDING (deployer not yet funded)

Chain: Sepolia (chain id 11155111). Deployer: `0xd05e8d04ab2AADe5B8787E7132fb7a983f3077E6` (session-generated; key held only in the build session).

Nothing has been sent to Sepolia yet. The complete run was rehearsed on the local Hardhat network (`deployments/hardhat.json`: 48 transactions, cases A-F, every expected result met). The same script performs the Sepolia run once the deployer is funded:

```bash
SEPOLIA_RPC_URL=<rpc> DEPLOYER_PK=<key> \
SWARM_REGISTRY_8447=0x2C1065a0a892619c1c4288abaf319326C303a1bc \
npx hardhat run scripts/evidence-run.ts --network sepolia
```

- `SWARM_REGISTRY_8447` names the live ERC-8447 reference deployment (revision 2.1). It is used as the native subject source only if it reports the current `ISwarmRegistry` identifier `0x085203a4`; otherwise the script deploys the vendored reference registry (ethereum/ERCs @ 70aee83d) and records the fallback in `deployments/sepolia.json`.
- `MEDITATION_REGISTRY_8490` may name a live ERC-8490 registry; without it the vendored reference registry is deployed. Either way the Case B cycle is a real `report` transaction by the deployer, recorded with its sequence number, block and the `CycleRecorded` fields.
- Gas: about 51 M in the rehearsal (21 M of it deployments). At 3 gwei that is about 0.15 Sepolia ETH; 0.5 Sepolia ETH leaves room for a price spike. If both live upstream registries are usable the deployment part shrinks by about 20 M.

## What the record will contain (per transaction)

`deployments/sepolia.json`: chain id, deployer, every contract address with its source (live or vendored), every transaction with case, label, hash, block, gas and status, the swarm identifiers, the measure identifier, and per case the expected result next to the value read back from the registry (the local rehearsal has the same structure). All counts are the synthetic fixtures of `assets/erc-8568/examples` and are declared as such in the record; they are not measurements of real AI behaviour.

## Pending items

1. Fund the deployer.
2. Run `scripts/evidence-run.ts` on Sepolia (performed from the build session once funded; the EC2 route with the same command is the fallback).
3. Verify the two SEF registries on Sourcify.
4. Paste the resulting `deployments/sepolia.json` into this document's tables and add the Sepolia note to the Magicians first post.
