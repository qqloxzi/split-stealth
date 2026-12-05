import {
  BrowserProvider, Contract, JsonRpcProvider, formatEther, getAddress,
  isAddress, parseEther, toBeHex, ZeroAddress,
} from 'ethers';
import {
  createIdentity, metaAddress, preparePayments, routerAbi, scanRange, sweepPayment, isRpcBusy, retryRpc,
} from './protocol.js';
import './style.css';

const byId = (id) => document.getElementById(id);
const chainId = Number(import.meta.env.VITE_CHAIN_ID || 10143);
const local = chainId === 31337;
const chainName = local ? 'Anvil · Yerel ağ' : 'Monad Testnet';
const rpc = import.meta.env.VITE_RPC_URL || 'https://testnet-rpc.monad.xyz';
const router = import.meta.env.VITE_ROUTER_ADDRESS;
const start = Number(import.meta.env.VITE_START_BLOCK);
const configured = (local || chainId === 10143) && isAddress(router ?? '') && router !== ZeroAddress
  && Number.isSafeInteger(start) && start >= 0;
const provider = configured ? new JsonRpcProvider(rpc, chainId, { staticNetwork: true }) : null;
const explorer = 'https://testnet.monadscan.com/tx/';
const payments = new Map();
let identity;
let nextBlock = start;
let scanning = false;
let withdrawing = false;
let sending = false;
let scanDelay = 4000;
let scanAfter = 0;
let rpcVerified = false;

byId('network').textContent = chainName;
byId('testnet-faucet').hidden = !configured || local;
byId('send-button').disabled = !configured;
if (!configured) {
  byId('config').hidden = false;
  byId('config').textContent = 'Ödeme ve tarama için dağıtım çıktısını .env.local dosyasına ekle.';
}

const errorMessage = (error) => isRpcBusy(error)
  ? 'Monad Testnet RPC şu anda yoğun (429). Biraz bekleyip tekrar dene.'
  : error.code === 'ACTION_REJECTED' || error.code === 4001
  ? 'Cüzdan isteği reddedildi.'
  : (error.shortMessage || error.message || 'İşlem başarısız.').slice(0, 240);

async function checkRpc() {
  if (rpcVerified) return;
  if (BigInt(await provider.send('eth_chainId', [])) !== BigInt(chainId)) throw new Error('RPC yanlış ağa bağlı.');
  if (await provider.getCode(router) === '0x') throw new Error('Bu adreste ödeme kontratı bulunamadı.');
  rpcVerified = true;
}

async function connect() {
  const wallet = window.ethereum;
  if (!wallet) throw new Error('Tarayıcı cüzdanı bulunamadı.');
  const hexChain = toBeHex(chainId);
  if (BigInt(await wallet.request({ method: 'eth_chainId' })) !== BigInt(chainId)) {
    try {
      await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexChain }] });
    } catch (error) {
      if (error.code !== 4902 && error.data?.originalError?.code !== 4902) throw error;
      await wallet.request({ method: 'wallet_addEthereumChain', params: [{
        chainId: hexChain, chainName, rpcUrls: [rpc],
        nativeCurrency: { name: 'MON', symbol: 'MON', decimals: 18 },
      }] });
    }
  }
  await wallet.request({ method: 'eth_requestAccounts' });
  const browser = new BrowserProvider(wallet);
  if ((await browser.getNetwork()).chainId !== BigInt(chainId)) throw new Error(chainName + ' ağına geç.');
  const signer = await browser.getSigner();
  byId('connect').textContent = signer.address.slice(0, 6) + '…' + signer.address.slice(-4);
  return signer;
}

function updateWallet(accounts) {
  const address = accounts?.[0];
  byId('connect').textContent = address ? address.slice(0, 6) + '…' + address.slice(-4) : 'Cüzdanı bağla';
}
window.ethereum?.on?.('accountsChanged', updateWallet);
window.ethereum?.on?.('chainChanged', () => updateWallet());
byId('connect').onclick = async () => {
  try {
    await connect();
    byId('send-status').textContent = 'Cüzdan bağlandı.';
  } catch (error) {
    byId('send-status').textContent = errorMessage(error);
  }
};

byId('send').onsubmit = async (event) => {
  event.preventDefault();
  if (sending || !configured) return;
  sending = true;
  byId('send-button').disabled = true;
  byId('send-tx').hidden = true;
  const status = byId('send-status');
  try {
    const amount = parseEther(byId('amount').value.trim().replace(',', '.'));
    const batch = preparePayments(byId('recipient').value.trim(), amount, byId('split').checked);
    await checkRpc();
    const signer = await connect();
    status.textContent = batch.length + ' ödeme parçası için cüzdan onayı bekleniyor…';
    const tx = await new Contract(router, routerAbi, signer).sendPayments(batch, { value: amount });
    status.textContent = 'İşlem yayınlandı. Blok onayı bekleniyor…';
    byId('send-tx').href = explorer + tx.hash;
    byId('send-tx').hidden = local;
    const receipt = await tx.wait();
    status.textContent = batch.length + ' parça onaylandı · ' + receipt.gasUsed + ' gas';
    void scan();
  } catch (error) {
    status.textContent = errorMessage(error);
  } finally {
    sending = false;
    byId('send-button').disabled = false;
  }
};

function loadIdentity(keys) {
  byId('meta').value = metaAddress(keys);
  const saved = keys.scan;
  if (configured && saved?.chainId === chainId && saved?.router === router
    && Number.isSafeInteger(saved.block) && saved.block >= start) {
    nextBlock = saved.block;
  }
  identity = { spend: keys.spend, view: keys.view, scan: saved };
  byId('setup').hidden = true;
  byId('identity').hidden = false;
  byId('inbox').hidden = false;
  byId('receive-status').textContent = 'Bu sekmeyi kapatmadan önce anahtar yedeğini indir.';
  if (configured) void scan();
  else byId('scan-status').textContent = 'Tarama için kontrat yapılandırması gerekli.';
}
byId('create').onclick = async () => {
  const button = byId('create');
  button.disabled = true;
  try {
    const keys = createIdentity();
    if (configured) {
      await checkRpc();
      keys.scan = { chainId, router, block: Math.max(start, await provider.getBlockNumber()) };
    }
    if (!identity) loadIdentity(keys);
  } catch (error) {
    byId('receive-status').textContent = errorMessage(error);
  } finally {
    button.disabled = false;
  }
};
byId('import').onchange = async (event) => {
  try {
    const file = event.target.files[0];
    if (!file) return;
    if (file.size > 4096) throw new Error('Geçersiz yedek dosyası.');
    const keys = JSON.parse(await file.text());
    if (keys.version !== 1) throw new Error('Geçersiz yedek sürümü.');
    if (!identity) loadIdentity(keys);
  } catch (error) {
    byId('receive-status').textContent = errorMessage(error);
  } finally {
    event.target.value = '';
  }
};
byId('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(byId('meta').value);
    byId('receive-status').textContent = 'Meta-adres kopyalandı.';
  } catch {
    byId('meta').select();
    byId('receive-status').textContent = 'Meta-adresi seçtim. Klavyeden kopyalayabilirsin.';
  }
};
byId('backup').onclick = () => {
  const blob = new Blob([JSON.stringify({ version: 1, ...identity })], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'split-stealth-anahtar-yedegi.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

function renderPayments() {
  const entries = [...payments];
  const total = entries.reduce((sum, [, item]) => sum + (item.balance ?? 0n), 0n);
  byId('balance').textContent = formatEther(total) + ' MON';
  byId('payments').replaceChildren(...entries.reverse().map(([address, item]) => {
    const row = document.createElement('li');
    row.className = 'payment';
    const detail = document.createElement('div');
    const amount = document.createElement('strong');
    amount.textContent = item.balance == null ? 'Bakiye okunuyor…' :
      item.balance === 0n ? 'Çekildi · 0 MON' : formatEther(item.balance) + ' MON';
    const label = document.createElement('small');
    label.textContent = address;
    detail.append(amount, label);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = 'Çek';
    button.disabled = withdrawing || !item.balance;
    button.onclick = () => withdraw(address, item);
    row.append(detail, button);
    return row;
  }));
}

async function scan() {
  if (!provider || !identity || scanning || withdrawing || Date.now() < scanAfter) return;
  scanning = true;
  try {
    await checkRpc();
    const tip = await provider.getBlockNumber();
    let detected = 0;
    while (nextBlock <= tip && !withdrawing) {
      const end = Math.min(nextBlock + 99, tip);
      const matches = await scanRange(provider, router, identity, nextBlock, end);
      for (const [address, item] of matches) {
        if (!payments.has(address)) {
          payments.set(address, item);
          detected++;
        }
      }
      nextBlock = end + 1;
    }
    const awaitingBalance = [...payments].filter(([, item]) => item.balance === undefined);
    for (let cursor = 0; cursor < awaitingBalance.length; cursor += 5) {
      await Promise.all(awaitingBalance.slice(cursor, cursor + 5).map(async ([address, item]) => {
        item.balance = await provider.getBalance(address);
      }));
    }
    scanDelay = 4000;
    if (detected) byId('receive-status').textContent = detected + ' gizli ödeme parçası tespit edildi.';
    byId('scan-status').textContent = 'Canlı tarama · Blok ' + tip +
      (payments.size ? ' · ' + payments.size + ' parça bulundu' : ' · Henüz ödeme yok');
    if (detected || awaitingBalance.length || !payments.size) renderPayments();
  } catch (error) {
    if (isRpcBusy(error)) scanDelay = Math.min(scanDelay * 2, 32000);
    byId('scan-status').textContent = 'Tarama yeniden denenecek. ' + errorMessage(error);
  } finally {
    scanAfter = Date.now() + scanDelay;
    scanning = false;
  }
}

async function withdraw(address, item) {
  if (withdrawing) return;
  withdrawing = true;
  renderPayments();
  const status = byId('withdraw-status');
  try {
    status.textContent = 'Çekim hazırlanıyor…';
    if (!item.withdrawal) {
      const destination = getAddress(byId('destination').value.trim());
      item.withdrawal = await sweepPayment(provider, item.key, destination);
    }
    const tx = item.withdrawal;
    status.textContent = 'Çekim yayınlandı. Onay bekleniyor… ' + tx.hash;
    const receipt = await tx.wait();
    if (receipt.status !== 1) {
      delete item.withdrawal;
      throw new Error('Çekim zincirde başarısız oldu.');
    }
    item.balance = await retryRpc(() => provider.getBalance(address, receipt.blockNumber));
    delete item.withdrawal;
    status.textContent = 'Çekim onaylandı · ' + formatEther(tx.value) + ' MON';
  } catch (error) {
    status.textContent = item.withdrawal
      ? errorMessage(error) + ' Çekim hash’i: ' + item.withdrawal.hash
      : errorMessage(error);
  } finally {
    withdrawing = false;
    renderPayments();
  }
}

setInterval(scan, 2000);
