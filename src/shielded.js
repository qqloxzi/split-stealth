import { JsonRpcProvider, ZeroAddress, formatEther, isAddress, parseEther } from 'ethers';
import {
  attachPool, createNote, createShieldedWallet, proveSpend, readNotes, receiveAddress,
} from '../shielded/client.js';
import { isRpcBusy, retryRpc } from './protocol.js';
import { connectWallet } from './wallet.js';
import './style.css';

const el = (id) => document.getElementById(id);
const chainId = Number(import.meta.env.VITE_CHAIN_ID || 10143);
const local = chainId === 31337;
const chainName = local ? 'Anvil · Yerel ağ' : 'Monad Testnet';
const rpc = import.meta.env.VITE_RPC_URL || 'https://testnet-rpc.monad.xyz';
const poolAddress = import.meta.env.VITE_SHIELDED_POOL;
const fromBlock = Number(import.meta.env.VITE_SHIELDED_START_BLOCK);
const configured = (local || chainId === 10143) && isAddress(poolAddress ?? '') &&
  poolAddress !== ZeroAddress && Number.isSafeInteger(fromBlock) && fromBlock >= 0;
const provider = configured ? new JsonRpcProvider(rpc, chainId, { staticNetwork: true }) : null;
const pool = provider ? attachPool(poolAddress, provider) : null;
const prefix = new URL(import.meta.env.BASE_URL, window.location.href);
const artifacts = {
  wasm: new URL('shielded-proof/spend.wasm', prefix).href,
  zkey: new URL('shielded-proof/spend.zkey', prefix).href,
};

let wallet;
let backedUp = false;
let verified = false;
let busy = false;
let paymentProof;

function buttons() {
  el('pool-create').disabled = !configured || busy;
  el('pool-import').disabled = !configured || busy;
  el('pool-scan').disabled = busy || !wallet;
  el('pool-copy').disabled = !backedUp;
  el('pool-request').querySelector('button[type=submit]').disabled = !backedUp;
  el('pool-fund').disabled = busy || !backedUp;
  el('pool-prove').disabled = busy || !backedUp;
  el('pool-submit').disabled = busy || !paymentProof;
  el('pool-download-proof').hidden = !paymentProof;
}

el('pool-network').textContent = chainName;
if (!configured) {
  el('pool-config').hidden = false;
  el('pool-config').textContent = 'Bu ortamda gizli bakiye havuzu yapılandırılmamış.';
}
buttons();

async function verifyPool() {
  if (verified) return;
  const chain = await retryRpc(() => provider.send('eth_chainId', []));
  if (BigInt(chain) !== BigInt(chainId)) throw new Error('RPC yanlış ağa bağlı.');
  if (await retryRpc(() => provider.getCode(poolAddress)) === '0x') {
    throw new Error('Gizli bakiye kontratı bu ağda bulunamadı.');
  }
  verified = true;
}

const message = (error) => isRpcBusy(error)
  ? 'Monad RPC yoğun. Biraz bekleyip tekrar dene.'
  : (error.shortMessage || error.message || 'İşlem başarısız.').slice(0, 220);

async function run(statusId, pending, operation) {
  if (busy || !configured) return;
  busy = true;
  buttons();
  const status = el(statusId);
  status.textContent = pending;
  try {
    await verifyPool();
    await operation(status);
  } catch (error) {
    status.textContent = message(error);
  } finally {
    busy = false;
    buttons();
  }
}

function download(name, value) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copy(input, status) {
  try {
    await navigator.clipboard.writeText(input.value);
    status.textContent = 'Kopyalandı.';
  } catch {
    input.select();
    status.textContent = 'Metin seçildi. Klavyeden kopyalayabilirsin.';
  }
}

async function readFile(input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return null;
  if (file.size > 16_384) throw new Error('Dosya boyutu geçersiz.');
  return JSON.parse(await file.text());
}

function parseAmount(text) {
  const amount = parseEther(text.trim().replace(',', '.'));
  if (amount <= 0n) throw new Error('Tutar pozitif olmalı.');
  return amount;
}

function requestFrom(input) {
  const params = new URLSearchParams(new URL(input).hash.slice(1));
  if (params.get('chain') !== String(chainId) ||
      params.get('pool')?.toLowerCase() !== poolAddress?.toLowerCase()) {
    throw new Error('Ödeme talebi başka bir havuz veya ağa ait.');
  }
  return { address: params.get('pay') ?? '', amount: params.get('amount') ?? '' };
}

function installWallet(identity, hasBackup, status) {
  const address = receiveAddress(identity);
  wallet = identity;
  backedUp = hasBackup;
  el('pool-address').value = address;
  el('pool-setup').hidden = true;
  el('pool-identity').hidden = false;
  status.textContent = hasBackup ? 'Gizli cüzdan açıldı. Bakiyeyi tarayabilirsin.' :
    'Para yatırmadan önce gizli cüzdan yedeğini indir.';
}

el('pool-create').onclick = () => run('pool-identity-status', 'Havuz kontrol ediliyor…', async (status) => {
  installWallet(createShieldedWallet(), false, status);
});

el('pool-import').onchange = ({ target }) => run('pool-identity-status', 'Yedek açılıyor…', async (status) => {
  const identity = await readFile(target);
  if (identity) installWallet(identity, true, status);
});

el('pool-backup').onclick = () => {
  download('shielded-wallet-backup.json', wallet);
  backedUp = true;
  buttons();
  el('pool-identity-status').textContent = 'Yedek indirme isteği başlatıldı.';
};

el('pool-copy').onclick = () => copy(el('pool-address'), el('pool-identity-status'));
el('pool-copy-request').onclick = () => copy(el('pool-request-link'), el('pool-identity-status'));

el('pool-request').onsubmit = (event) => {
  event.preventDefault();
  try {
    const amount = parseAmount(el('pool-request-amount').value);
    const url = new URL(window.location.href);
    url.hash = new URLSearchParams({
      chain: String(chainId), pool: poolAddress, pay: receiveAddress(wallet), amount: formatEther(amount),
    }).toString();
    el('pool-request-link').value = url.href;
    el('pool-request-result').hidden = false;
  } catch (error) {
    el('pool-identity-status').textContent = message(error);
  }
};

function useRequest(input) {
  const request = requestFrom(input);
  el('pool-payee').value = request.address;
  el('pool-pay-amount').value = request.amount;
}

function loadLocationRequest() {
  if (!configured || !new URLSearchParams(window.location.hash.slice(1)).has('pay')) return;
  try {
    useRequest(window.location.href);
    el('pool-pay-status').textContent = 'Ödeme talebi açıldı.';
  } catch (error) {
    el('pool-pay-status').textContent = message(error);
  }
}

loadLocationRequest();
window.addEventListener('hashchange', loadLocationRequest);

el('pool-payee').onchange = () => {
  const text = el('pool-payee').value.trim();
  if (!/^https?:\/\//i.test(text)) return;
  try {
    useRequest(text);
    el('pool-pay-status').textContent = '';
  } catch (error) {
    el('pool-pay-status').textContent = message(error);
  }
};

async function scan() {
  const state = await readNotes(pool, provider, wallet, fromBlock);
  const total = state.unspent.reduce((sum, note) => sum + note.amount, 0n);
  el('pool-balance').textContent = formatEther(total) + ' MON';
  return state;
}

el('pool-scan').onclick = () => run('pool-identity-status', 'Ödemeler taranıyor…', async (status) => {
  const { unspent } = await scan();
  status.textContent = unspent.length + ' harcanabilir gizli kayıt bulundu.';
});

el('pool-deposit').onsubmit = (event) => {
  event.preventDefault();
  void run('pool-deposit-status', 'Yatırma hazırlanıyor…', async (status) => {
    if (!backedUp) throw new Error('Önce gizli cüzdan yedeğini indir.');
    const amount = parseAmount(el('pool-deposit-amount').value);
    const note = await createNote(receiveAddress(wallet), amount);
    status.textContent = 'Yatırma için gaz cüzdanı onayı bekleniyor…';
    const signer = await connectWallet({ chainId, chainName, rpc });
    const tx = await pool.connect(signer).deposit(note.noteOwnerHash, note.ciphertext, { value: amount });
    status.textContent = 'Yatırma yayınlandı. Onay bekleniyor… ' + tx.hash;
    await tx.wait();
    status.textContent = 'Yatırma onaylandı. Yeni bakiyeyi Gizli al bölümünden tara.';
  });
};

el('pool-pay').onsubmit = (event) => {
  event.preventDefault();
  void run('pool-pay-status', 'Gizli bakiye ve alıcı kontrol ediliyor…', async (status) => {
    if (!backedUp) throw new Error('Önce gizli cüzdan yedeğini indir.');
    const payee = el('pool-payee').value.trim();
    if (/^https?:\/\//i.test(payee)) useRequest(payee);
    const amount = parseAmount(el('pool-pay-amount').value);
    paymentProof = undefined;
    buttons();
    const intended = await createNote(el('pool-payee').value.trim(), amount);
    const { tree, unspent } = await scan();
    const input = unspent.find((note) => note.amount >= amount);
    if (!input) throw new Error('Bu tutarı tek başına karşılayan bir gizli kayıt yok.');
    const change = await createNote(receiveAddress(wallet), input.amount - amount);
    status.textContent = 'Sıfır bilgi kanıtı bu tarayıcıda üretiliyor…';
    const calldata = await proveSpend({
      pool: poolAddress, chainId: BigInt(chainId), tree, wallet, input, outputs: [intended, change], artifacts,
    });
    paymentProof = { version: 1, chainId: String(chainId), pool: poolAddress, calldata };
    status.textContent = 'Ödeme kanıtı hazır. Ayrı bir gaz cüzdanıyla yayınla veya kanıt dosyasını yayınlayacak kişiye gönder.';
  });
};

el('pool-download-proof').onclick = () => download('shielded-note-payment.json', paymentProof);

el('pool-import-proof').onchange = ({ target }) => run('pool-submit-status', 'Kanıt dosyası açılıyor…', async (status) => {
  const proof = await readFile(target);
  if (!proof) return;
  if (proof.version !== 1 || proof.chainId !== String(chainId) ||
      proof.pool?.toLowerCase() !== poolAddress.toLowerCase() ||
      !Array.isArray(proof.calldata) || proof.calldata.length !== 7 ||
      proof.calldata[5] !== ZeroAddress || BigInt(proof.calldata[6]) !== 0n) {
    throw new Error('Bu dosya mevcut havuzun gizli ödeme kanıtı değil.');
  }
  await retryRpc(() => pool.spend.staticCall(...proof.calldata));
  paymentProof = proof;
  status.textContent = 'Kanıt doğrulandı. Ayrı gaz cüzdanını kullanarak yayınlayabilirsin.';
});

el('pool-submit').onclick = () => run('pool-submit-status', 'Gaz cüzdanı onayı bekleniyor…', async (status) => {
  const signer = await connectWallet({ chainId, chainName, rpc });
  const tx = await pool.connect(signer).spend(...paymentProof.calldata);
  const link = el('pool-tx');
  link.href = 'https://testnet.monadscan.com/tx/' + tx.hash;
  link.hidden = local;
  status.textContent = 'Ödeme yayınlandı. Onay bekleniyor… ' + tx.hash;
  await tx.wait();
  paymentProof = undefined;
  status.textContent = 'Gizli ödeme onaylandı. Alıcı bakiyesini tarayabilir.';
});
