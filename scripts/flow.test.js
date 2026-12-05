import assert from 'node:assert/strict';
import test from 'node:test';
import { ContractFactory, JsonRpcProvider, Wallet, parseEther } from 'ethers';
import { compile } from './compile.js';
import { createIdentity, metaAddress, preparePayments, scanRange, sweepPayment } from '../src/protocol.js';

test('distributes 100 MON, scans as recipient, and withdraws every piece', { timeout: 30_000 }, async () => {
  const provider = new JsonRpcProvider(process.env.TEST_RPC_URL || 'http://127.0.0.1:8545', undefined, {
    cacheTimeout: -1, pollingInterval: 100,
  });
  try {
    assert.equal((await provider.getNetwork()).chainId, 31337n, 'Tests require a local Anvil network.');
    const { abi, bytecode } = compile();
    const router = await new ContractFactory(abi, bytecode, await provider.getSigner()).deploy();
    const deployment = await router.deploymentTransaction().wait();
    const address = await router.getAddress();
    const identity = createIdentity();
    const total = parseEther('100');
    const batch = preparePayments(metaAddress(identity), total, true);
    assert.ok(batch.length >= 8 && batch.length <= 10);
    assert.equal(new Set(batch.map((p) => p.recipient)).size, batch.length);
    assert.equal(batch.reduce((sum, p) => sum + p.amount, 0n), total);

    await assert.rejects(router.sendPayments.staticCall(batch, { value: total - 1n }));
    await assert.rejects(router.sendPayments.staticCall(batch.slice(0, 2), { value: total }));
    const receipt = await (await router.sendPayments(batch, { value: total })).wait();
    assert.equal(await provider.getBalance(address), 0n);
    assert.equal(receipt.logs.length, batch.length);

    const other = await scanRange(provider, address, createIdentity(), deployment.blockNumber, receipt.blockNumber);
    assert.equal(other.size, 0);
    const matches = await scanRange(provider, address, identity, deployment.blockNumber, receipt.blockNumber);
    assert.equal(matches.size, batch.length);

    const destination = Wallet.createRandom().address;
    let fees = 0n;
    for (const payment of batch) {
      assert.equal(await provider.getBalance(payment.recipient), payment.amount);
      const claim = await sweepPayment(provider, matches.get(payment.recipient).key, destination);
      fees += (await claim.wait()).fee;
      assert.equal(await provider.getBalance(payment.recipient), 0n);
    }
    assert.equal(await provider.getBalance(destination), total - fees);
    const single = preparePayments(metaAddress(identity), total, false);
    assert.equal(single.length, 1);
    assert.equal(single[0].amount, total);
  } finally {
    provider.destroy();
  }
});
