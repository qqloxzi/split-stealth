import { BrowserProvider, toBeHex } from 'ethers';

export async function connectWallet({ chainId, chainName, rpc }) {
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
  return browser.getSigner();
}
