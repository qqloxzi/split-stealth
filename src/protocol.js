import {
  Contract, Wallet, SigningKey, computeAddress, concat, dataSlice, getAddress,
  hexlify, isHexString, keccak256, randomBytes, toBeHex, ZeroAddress,
} from 'ethers';

const order = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
export const routerAbi = [
  'function sendPayments((address recipient,uint256 amount,bytes ephemeralPubKey,bytes1 viewTag)[] payments) payable',
  'event Announcement(uint256 indexed schemeId,address indexed stealthAddress,address indexed caller,bytes ephemeralPubKey,bytes metadata)',
];

function secretHash(privateKey, publicKey) {
  const shared = new SigningKey(privateKey).computeSharedSecret(publicKey);
  return keccak256(SigningKey.computePublicKey(shared, true));
}

function randomScalar() {
  return toBeHex(randomInteger(order - 1n) + 1n, 32);
}

function randomInteger(limit) {
  const bytes = Math.ceil(limit.toString(2).length / 8);
  const range = 1n << BigInt(bytes * 8);
  const ceiling = range - range % limit;
  let sample;
  do sample = BigInt(hexlify(randomBytes(bytes)));
  while (sample >= ceiling);
  return sample % limit;
}

export function createIdentity() {
  return { spend: randomScalar(), view: randomScalar() };
}

export function metaAddress(identity) {
  for (const key of [identity.spend, identity.view]) {
    if (!isHexString(key, 32) || BigInt(key) < 1n || BigInt(key) >= order) {
      throw new Error('Geçersiz alıcı anahtarı.');
    }
  }
  return 'st:monad:' + concat([
    new SigningKey(identity.spend).compressedPublicKey,
    new SigningKey(identity.view).compressedPublicKey,
  ]);
}

export function preparePayments(meta, total, split) {
  const match = /^st:monad:(0x(?:02|03)[0-9a-f]{64}(?:02|03)[0-9a-f]{64})$/i.exec(meta);
  if (!match) throw new Error('Alıcının st:monad: ile başlayan meta-adresini gir.');
  const spendPublic = dataSlice(match[1], 0, 33);
  const viewPublic = dataSlice(match[1], 33);
  const count = split ? 8 + Number(randomInteger(3n)) : 1;
  if (total < BigInt(count)) throw new Error('Tutar parçalara ayırmak için çok küçük.');

  // Weighted amounts retain the exact total and avoid dust-sized slivers.
  const weights = Array.from({ length: count }, () => 500n + randomInteger(1001n));
  const sum = weights.reduce((acc, weight) => acc + weight, 0n);
  const amounts = weights.map((weight) => 1n + (total - BigInt(count)) * weight / sum);
  amounts[count - 1] += total - amounts.reduce((acc, amount) => acc + amount, 0n);
  return amounts.map((amount) => {
    const ephemeral = new SigningKey(randomScalar());
    const hash = secretHash(ephemeral.privateKey, viewPublic);
    const offset = toBeHex(BigInt(hash) % order, 32);
    const publicKey = BigInt(offset) === 0n
      ? spendPublic
      : SigningKey.addPoints(spendPublic, new SigningKey(offset).publicKey);
    return {
      recipient: computeAddress(publicKey),
      amount,
      ephemeralPubKey: ephemeral.compressedPublicKey,
      viewTag: dataSlice(hash, 0, 1),
    };
  });
}

export function recoverPayment(identity, args) {
  try {
    const hash = secretHash(identity.view, args.ephemeralPubKey);
    if (dataSlice(hash, 0, 1) !== dataSlice(args.metadata, 0, 1)) return null;
    const key = toBeHex((BigInt(identity.spend) + BigInt(hash)) % order, 32);
    return computeAddress(key) === args.stealthAddress ? key : null;
  } catch {
    return null; // The router can receive malformed public points from other senders.
  }
}

export async function scanRange(provider, address, identity, from, to) {
  const router = new Contract(address, routerAbi, provider);
  const logs = await router.queryFilter(router.filters.Announcement(1n), from, to);
  const matches = new Map();
  for (const log of logs) {
    const key = recoverPayment(identity, log.args);
    if (key) matches.set(log.args.stealthAddress, { key, transactionHash: log.transactionHash });
  }
  return matches;
}

export function isRpcBusy(error) {
  const details = [
    error.message, error.shortMessage, error.error?.message,
    error.info?.error?.message, error.response?.statusCode,
  ].join(' ');
  return /\b429\b|overload|too many requests|rate.?limit|throttl/i.test(details);
}

export async function retryRpc(operation) {
  for (const delay of [1000, 2500, 5000]) {
    try {
      return await operation();
    } catch (error) {
      if (!isRpcBusy(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return operation();
}

export async function sweepPayment(provider, key, destination) {
  const signer = new Wallet(key);
  const to = getAddress(destination);
  if (to === ZeroAddress || to === signer.address || await retryRpc(() => provider.getCode(to)) !== '0x') {
    throw new Error('Farklı, kontrat kodu olmayan bir cüzdan adresi gir.');
  }
  const [balance, gasPrice, nonce, network] = await retryRpc(() => Promise.all([
    provider.getBalance(signer.address),
    provider.send('eth_gasPrice', []).then(BigInt),
    provider.getTransactionCount(signer.address, 'pending'),
    provider.getNetwork(),
  ]));
  const gasLimit = 21_000n;
  if (balance <= gasLimit * gasPrice) {
    throw new Error('Bu parçanın bakiyesi ağ ücretini karşılamıyor.');
  }

  const value = balance - gasLimit * gasPrice;
  const raw = await signer.signTransaction({
    type: 0, to, gasPrice, gasLimit, value, nonce, chainId: network.chainId,
  });
  const hash = keccak256(raw);
  await retryRpc(async () => {
    try {
      await provider.send('eth_sendRawTransaction', [raw]);
    } catch (error) {
      if (isRpcBusy(error)) throw error;
      // A previous attempt can reach the chain before its RPC response reaches us.
      if (!await provider.getTransaction(hash)) throw error;
    }
  });
  return { hash, value, wait: () => provider.waitForTransaction(hash, 1, 60_000) };
}
