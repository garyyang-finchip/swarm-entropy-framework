import { HardhatUserConfig, subtask } from "hardhat/config";
import { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } from "hardhat/builtin-tasks/task-names";
import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-chai-matchers";
import path from "path";

// The sandbox cannot reach binaries.soliditylang.org; use the solc-js build shipped by the `solc` npm package.
subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args: { solcVersion: string }, hre, runSuper) => {
  if (args.solcVersion === "0.8.28") {
    const compilerPath = path.join(__dirname, "node_modules", "solc", "soljson.js");
    return { compilerPath, isSolcJs: true, version: args.solcVersion, longVersion: "0.8.28+commit.7893614a" };
  }
  return runSuper();
});

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.28",
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun", viaIR: true }
  },
  paths: { sources: "./contracts", tests: "./test" },
  mocha: { timeout: 120000 },
  networks: {
    hardhat: process.env.SEF_SIM_PK
      ? {
          // Local replica of Sepolia for the browser-relay evidence run: same chain id, same deployer key,
          // so the signed transactions produced here are byte-identical to the ones broadcast on Sepolia.
          chainId: 11155111,
          // SEF_REPLAY: exact replay of the Sepolia blocks (scripts/relay-verify.ts) needs a genesis early enough
          // to reach Sepolia's block numbers at one second per block, a zero base fee and room for whole blocks.
          initialDate: process.env.SEF_REPLAY ? "2026-07-28T00:00:00Z" : "2026-12-18T00:00:00Z",
          ...(process.env.SEF_REPLAY ? { initialBaseFeePerGas: 0 } : {}),
          accounts: [{ privateKey: process.env.SEF_SIM_PK, balance: "100000000000000000000" }],
          // Prague: no per-transaction gas cap locally. Sepolia accepts transactions above 2^24 gas once
          // state-creation gas is counted separately, and its higher state-creation prices change gas
          // used only, not results, logs or addresses.
          hardfork: "prague",
          blockGasLimit: process.env.SEF_REPLAY ? 1_000_000_000 : 120_000_000,
        }
      : { allowUnlimitedContractSize: false },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com",
      accounts: process.env.DEPLOYER_PK ? [process.env.DEPLOYER_PK] : [],
      chainId: 11155111,
    },
  },
};
export default config;
