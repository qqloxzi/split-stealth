import { ContractFactory, JsonRpcProvider, Wallet } from 'ethers';
import { compile } from './compile.js';

const rpc = process.env.RPC_URL ?? 'https://testnet-rpc.monad.xyz';
const chainId = Number(process.env.CHAIN_ID ?? 10143);
const provider = new JsonRpcProvider(rpc);
try {
  if ((await provider.getNetwork()).chainId !== BigInt(chainId)) throw new Error('RPC ve CHAIN_ID uyuşmuyor.');
  if (!process.env.DEPLOYER_PRIVATE_KEY && chainId !== 31337) throw new Error('DEPLOYER_PRIVATE_KEY gerekli.');
  const signer = process.env.DEPLOYER_PRIVATE_KEY
    ? new Wallet(process.env.DEPLOYER_PRIVATE_KEY, provider)
    : await provider.getSigner();
  const { abi, bytecode } = compile();
  const router = await new ContractFactory(abi, bytecode, signer).deploy();
  const receipt = await router.deploymentTransaction().wait();
  console.log([
    'VITE_CHAIN_ID=' + chainId,
    'VITE_RPC_URL=' + rpc,
    'VITE_ROUTER_ADDRESS=' + await router.getAddress(),
    'VITE_START_BLOCK=' + receipt.blockNumber,
  ].join('\n'));
} finally {
  provider.destroy();
}
