import { readFileSync } from 'node:fs';
import { ContractFactory } from 'ethers';
import { poseidonContract } from 'circomlibjs';
import solc from 'solc';

function compile() {
  const contents = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const result = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity',
    sources: {
      'ShieldedPool.sol': { content: contents('./contracts/ShieldedPool.sol') },
      'SpendVerifier.sol': { content: contents('./artifacts/SpendVerifier.sol') },
    },
    settings: {
      evmVersion: 'cancun',
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    },
  })));
  const errors = result.errors?.filter((entry) => entry.severity === 'error');
  if (errors?.length) throw new Error(errors.map((entry) => entry.formattedMessage).join('\n'));
  return result.contracts;
}

export async function deployShieldedPool(signer) {
  const contracts = compile();
  async function deploy(abi, bytecode, ...args) {
    const contract = await new ContractFactory(abi, bytecode, signer).deploy(...args);
    await contract.waitForDeployment();
    return contract;
  }
  const hasher = await deploy(poseidonContract.generateABI(2), poseidonContract.createCode(2));
  const verifier = contracts['SpendVerifier.sol'].Groth16Verifier;
  const verification = await deploy(verifier.abi, '0x' + verifier.evm.bytecode.object);
  const pool = contracts['ShieldedPool.sol'].ShieldedPool;
  return deploy(pool.abi, '0x' + pool.evm.bytecode.object, await hasher.getAddress(), await verification.getAddress());
}
