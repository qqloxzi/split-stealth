import { artifacts } from './artifacts-paths.js';
import { readFile, writeFile } from 'node:fs/promises';
import { JsonRpcProvider, Wallet, ZeroAddress, formatEther, getAddress, parseEther } from 'ethers';
import { attachPool, createNote, createShieldedWallet, proveSpend, readNotes, receiveAddress } from './client.js';
import { deployShieldedPool } from './deploy.js';

const [command, ...args] = process.argv.slice(2);
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const usage = `npm run shielded -- wallet <new-wallet.json>
npm run shielded -- address <wallet.json>
npm run shielded -- deploy
npm run shielded -- deposit <shielded:monad:…> <MON>
npm run shielded -- balance <wallet.json>
npm run shielded -- transfer <wallet.json> <shielded:monad:…> <MON> <new-proof.json>
npm run shielded -- withdraw <wallet.json> <public-0x-address> <MON> <new-proof.json>
npm run shielded -- submit <proof.json>`;

const argCounts = { wallet: 1, address: 1, deploy: 0, deposit: 2, balance: 1, transfer: 4, withdraw: 4, submit: 1 };

async function main() {
  if (!Object.hasOwn(argCounts, command) || args.length !== argCounts[command]) {
    console.log(usage);
    process.exitCode = command === undefined ? 0 : 1;
    return;
  }
  if (command === 'wallet') {
    const wallet = createShieldedWallet();
    await writeFile(args[0], JSON.stringify(wallet), { mode: 0o600, flag: 'wx' });
    console.log(receiveAddress(wallet));
    return;
  }
  if (command === 'address') {
    console.log(receiveAddress(await readJson(args[0])));
    return;
  }

  const rpc = process.env.SHIELDED_RPC_URL ?? 'http://127.0.0.1:8545';
  const chainId = BigInt(process.env.SHIELDED_CHAIN_ID ?? 31337);
  if (chainId !== 31337n && chainId !== 10143n) throw new Error('Bu prototip yerel ağ ve Monad Testnet içindir.');
  const provider = new JsonRpcProvider(rpc, undefined, { pollingInterval: 1000 });
  async function signer() {
    if (process.env.SHIELDED_SIGNER_KEY) return new Wallet(process.env.SHIELDED_SIGNER_KEY, provider);
    if (chainId === 31337n) return provider.getSigner(Number(process.env.SHIELDED_SIGNER_INDEX ?? 0));
    throw new Error('Test MON ile fonlanmış SHIELDED_SIGNER_KEY gerekli.');
  }
  try {
    if ((await provider.getNetwork()).chainId !== chainId) throw new Error('RPC ve SHIELDED_CHAIN_ID uyuşmuyor.');
    if (command === 'deploy') {
      const pool = await deployShieldedPool(await signer());
      const receipt = await pool.deploymentTransaction().wait();
      console.log('SHIELDED_POOL=' + await pool.getAddress());
      console.log('SHIELDED_START_BLOCK=' + receipt.blockNumber);
      return;
    }

    const poolAddress = getAddress(process.env.SHIELDED_POOL ?? '');
    if (await provider.getCode(poolAddress) === '0x') throw new Error('Havuz kontratı bu ağda bulunamadı.');
    const pool = attachPool(poolAddress, provider);
    if (command === 'deposit') {
      const amount = parseEther(args[1]);
      if (amount <= 0n) throw new Error('Yatırma tutarı pozitif olmalı.');
      const note = await createNote(args[0], amount);
      const tx = await pool.connect(await signer()).deposit(note.noteOwnerHash, note.ciphertext, { value: amount });
      console.log((await tx.wait()).hash);
      return;
    }

    if (command === 'submit') {
      const proof = await readJson(args[0]);
      if (proof.version !== 1 || proof.pool !== poolAddress || BigInt(proof.chainId) !== chainId) {
        throw new Error('Kanıt farklı bir havuz veya ağa ait.');
      }
      const tx = await pool.connect(await signer()).spend(...proof.calldata);
      console.log((await tx.wait()).hash);
      return;
    }

    const from = Number(process.env.SHIELDED_START_BLOCK ?? 0);
    if (!Number.isSafeInteger(from) || from < 0) throw new Error('Geçersiz SHIELDED_START_BLOCK.');
    const wallet = await readJson(args[0]);
    const self = receiveAddress(wallet);
    const { tree, unspent } = await readNotes(pool, provider, wallet, from);
    if (command === 'balance') {
      console.log(formatEther(unspent.reduce((total, note) => total + note.amount, 0n)) + ' MON');
      for (const note of unspent) console.log('Kayıt ' + note.index + ' · ' + formatEther(note.amount) + ' MON');
      return;
    }

    const amount = parseEther(args[2]);
    if (amount <= 0n) throw new Error('Tutar pozitif olmalı.');
    const input = unspent.find((note) => note.amount >= amount);
    if (!input) throw new Error('Bu tutarı karşılayan tek bir gizli kayıt yok.');
    const withdrawing = command === 'withdraw';
    const recipient = withdrawing ? getAddress(args[1]) : ZeroAddress;
    if (withdrawing && (recipient === ZeroAddress || recipient === poolAddress)) {
      throw new Error('Geçerli bir çekim adresi gerekli.');
    }
    const outputs = [
      withdrawing ? await createNote('', 0n) : await createNote(args[1], amount),
      await createNote(self, input.amount - amount),
    ];
    const calldata = await proveSpend({
      pool: poolAddress, chainId, tree, wallet, input, outputs, recipient,
      withdrawal: withdrawing ? amount : 0n, artifacts,
    });
    await writeFile(args[3], JSON.stringify({ version: 1, chainId: String(chainId), pool: poolAddress, calldata }),
      { mode: 0o600, flag: 'wx' });
    console.log('Kanıt yazıldı: ' + args[3]);
  } finally {
    provider.destroy();
  }
}

main().catch((error) => {
  console.error(error.shortMessage ?? error.message);
  process.exitCode = 1;
});
