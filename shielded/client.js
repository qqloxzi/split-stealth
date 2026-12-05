import {
  AbiCoder, Contract, SigningKey, ZeroAddress, concat, getAddress, getBytes, hexlify, keccak256, randomBytes, toBeHex,
} from 'ethers';
import { poseidon1, poseidon2, poseidon3 } from 'poseidon-lite';
import { retryRpc } from '../src/protocol.js';

export const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const DEPTH = 16;
const AMOUNT_LIMIT = 1n << 96n;
const abi = AbiCoder.defaultAbiCoder();
const hashes = [null, poseidon1, poseidon2, poseidon3];
const hash = (...input) => hashes[input.length](input);

export const poolAbi = [
  'function deposit(uint256 noteOwnerHash, bytes ciphertext) payable',
  'function spend((uint256[2] a,uint256[2][2] b,uint256[2] c) proof,uint256 previousRoot,uint256 nullifier,uint256[2] outputs,bytes[2] ciphertexts,address recipient,uint256 withdrawal)',
  'function spent(uint256 nullifier) view returns (bool)',
  'function root() view returns (uint256)',
  'event NoteInserted(uint256 indexed index,uint256 indexed commitment,bytes ciphertext)',
  'event Withdrawal(address indexed recipient,uint256 amount)',
];

function fieldRandom() {
  let result;
  do result = BigInt(hexlify(randomBytes(32)));
  while (result === 0n || result >= FIELD);
  return result;
}

export function createShieldedWallet() {
  return { version: 1, spendingKey: toBeHex(fieldRandom(), 32), viewingKey: toBeHex(fieldRandom(), 32) };
}

export function receiveAddress(wallet) {
  const spendingKey = BigInt(wallet.spendingKey);
  if (wallet.version !== 1 || spendingKey <= 0n || spendingKey >= FIELD) throw new Error('Geçersiz gizli cüzdan.');
  return 'shielded:monad:' + toBeHex(hash(spendingKey), 32) + ':' +
    SigningKey.computePublicKey(wallet.viewingKey, true);
}

async function sharedKey(privateKey, publicKey, ephemeralPublicKey) {
  const secret = getBytes(new SigningKey(privateKey).computeSharedSecret(publicKey));
  const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: getBytes(ephemeralPublicKey),
    info: new TextEncoder().encode('Split Stealth shielded note v1'),
  }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function encryptNote(publicKey, amount, blinding) {
  const ephemeral = new SigningKey(toBeHex(fieldRandom(), 32));
  const iv = randomBytes(12);
  const key = await sharedKey(ephemeral.privateKey, publicKey, ephemeral.compressedPublicKey);
  const plaintext = getBytes(concat([toBeHex(amount, 32), toBeHex(blinding, 32)]));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return concat([ephemeral.compressedPublicKey, iv, new Uint8Array(ciphertext)]);
}

async function decryptNote(privateKey, ciphertext) {
  const bytes = getBytes(ciphertext);
  if (bytes.length !== 125) return null;
  try {
    const ephemeral = hexlify(bytes.subarray(0, 33));
    const key = await sharedKey(privateKey, ephemeral, ephemeral);
    const data = new Uint8Array(await crypto.subtle.decrypt({
      name: 'AES-GCM', iv: bytes.subarray(33, 45),
    }, key, bytes.subarray(45)));
    return { amount: BigInt(hexlify(data.subarray(0, 32))), blinding: BigInt(hexlify(data.subarray(32))) };
  } catch {
    return null;
  }
}

export async function createNote(address, amount) {
  if (amount < 0n || amount >= AMOUNT_LIMIT) throw new Error('Tutar aralık dışında.');
  if (amount === 0n) return { amount, owner: 0n, blinding: 0n, commitment: 0n, ciphertext: '0x' };
  const match = /^shielded:monad:(0x[0-9a-f]{64}):(0x(?:02|03)[0-9a-f]{64})$/i.exec(address);
  if (!match) throw new Error('shielded:monad: ile başlayan gizli alıcı adresi gerekli.');
  const owner = BigInt(match[1]);
  if (owner === 0n || owner >= FIELD) throw new Error('Geçersiz gizli alıcı anahtarı.');
  const blinding = fieldRandom();
  const noteOwnerHash = hash(owner, blinding);
  return { amount, owner, blinding, noteOwnerHash, commitment: hash(amount, noteOwnerHash),
    ciphertext: await encryptNote(match[2], amount, blinding) };
}

export function noteTree(leaves) {
  if (leaves.length > 2 ** DEPTH) throw new Error('Ağaç kapasitesi aşıldı.');
  const zeros = [0n];
  const levels = [leaves];
  for (let depth = 0; depth < DEPTH; depth++) {
    zeros.push(hash(zeros[depth], zeros[depth]));
    const row = levels[depth];
    const parents = [];
    for (let i = 0; i < row.length; i += 2) {
      parents.push(hash(row[i], row[i + 1] ?? zeros[depth]));
    }
    levels.push(parents);
  }
  return {
    root: levels[DEPTH][0] ?? zeros[DEPTH],
    siblings(index) {
      return levels.slice(0, DEPTH).map((row, level) => row[(index >> level) ^ 1] ?? zeros[level]);
    },
  };
}

export async function readNotes(pool, provider, wallet, fromBlock) {
  const owner = hash(BigInt(wallet.spendingKey));
  const leaves = [];
  const owned = [];
  const tip = await provider.getBlockNumber();
  for (let from = fromBlock; from <= tip; from += 100) {
    const logs = await retryRpc(() => pool.queryFilter(pool.filters.NoteInserted(), from, Math.min(from + 99, tip)));
    for (const log of logs) {
      const { index, commitment, ciphertext } = log.args;
      if (index !== BigInt(leaves.length)) throw new Error('Eksik veya sırasız havuz duyurusu.');
      leaves.push(commitment);
      const note = await decryptNote(wallet.viewingKey, ciphertext);
      if (!note || note.amount <= 0n || note.amount >= AMOUNT_LIMIT || note.blinding >= FIELD) continue;
      if (hash(note.amount, hash(owner, note.blinding)) !== commitment) continue;
      owned.push({ ...note, index, nullifier: hash(BigInt(wallet.spendingKey), note.blinding, index) });
    }
  }
  const unspent = [];
  for (const note of owned) {
    if (!await pool.spent(note.nullifier)) unspent.push(note);
  }
  return { tree: noteTree(leaves), unspent };
}

export async function proveSpend({ pool, chainId, tree, wallet, input, outputs, recipient = ZeroAddress, withdrawal = 0n, artifacts }) {
  const destination = getAddress(recipient);
  const commitments = outputs.map((note) => note.commitment);
  const ciphertexts = outputs.map((note) => note.ciphertext);
  const context = BigInt(keccak256(abi.encode(
    ['uint256', 'address', 'address', 'uint256', 'bytes32', 'bytes32'],
    [chainId, pool, destination, withdrawal, ...ciphertexts.map(keccak256)],
  ))) % FIELD;
  const { groth16 } = await import('snarkjs');
  const { proof, publicSignals } = await groth16.fullProve({
    root: tree.root, nullifier: input.nullifier, outputCommitments: commitments, withdrawal, context,
    spendingKey: wallet.spendingKey, inputBlinding: input.blinding, inputAmount: input.amount,
    index: input.index, siblings: tree.siblings(Number(input.index)),
    outputAmounts: outputs.map((note) => note.amount),
    outputOwners: outputs.map((note) => note.owner),
    outputBlindings: outputs.map((note) => note.blinding),
  }, artifacts.wasm, artifacts.zkey, undefined, undefined, { singleThread: true });
  const [a, b, c, signals] = JSON.parse('[' + await groth16.exportSolidityCallData(proof, publicSignals) + ']');
  if (signals.some((value, i) => BigInt(value) !==
    [tree.root, input.nullifier, ...commitments, withdrawal, context][i])) {
    throw new Error('Kanıtın açık girdileri beklenen değerlerle uyuşmuyor.');
  }
  return [{ a, b, c }, signals[0], signals[1], signals.slice(2, 4), ciphertexts, destination, signals[4]];
}

export function attachPool(address, runner) {
  return new Contract(address, poolAbi, runner);
}
