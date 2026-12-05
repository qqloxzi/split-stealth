import { artifacts } from './artifacts-paths.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { JsonRpcProvider, Wallet, ZeroAddress, parseEther } from 'ethers';
import { createNote, createShieldedWallet, proveSpend, readNotes, receiveAddress } from './client.js';
import { deployShieldedPool } from './deploy.js';

test('deposits, pays privately via another signer, and withdraws with a destination-bound proof', { timeout: 120_000 }, async () => {
  const provider = new JsonRpcProvider(process.env.TEST_RPC_URL || 'http://127.0.0.1:8545', undefined, {
    cacheTimeout: -1, pollingInterval: 100,
  });
  try {
    assert.equal((await provider.getNetwork()).chainId, 31337n);
    const depositor = await provider.getSigner(0);
    const relayer = await provider.getSigner(1);
    const pool = await deployShieldedPool(depositor);
    const relayed = pool.connect(relayer);
    const address = await pool.getAddress();
    const start = (await pool.deploymentTransaction().wait()).blockNumber;
    const alice = createShieldedWallet();
    const bob = createShieldedWallet();
    const outsider = createShieldedWallet();
    const deposit = await createNote(receiveAddress(alice), parseEther('2'));
    await (await pool.deposit(deposit.noteOwnerHash, deposit.ciphertext, { value: deposit.amount })).wait();
    assert.equal(await provider.getBalance(address), parseEther('2'));

    const { tree, unspent } = await readNotes(pool, provider, alice, start);
    assert.equal(await pool.root(), tree.root);
    assert.equal(unspent.length, 1);
    assert.equal(unspent[0].amount, parseEther('2'));
    const inputs = { artifacts, pool: address, chainId: 31337n, tree, wallet: alice, input: unspent[0] };
    const privatePayment = await proveSpend({
      ...inputs,
      outputs: [await createNote(receiveAddress(bob), parseEther('1.25')), await createNote(receiveAddress(alice), parseEther('0.75'))],
    });

    const ciphertexts = [...privatePayment[4]];
    ciphertexts[0] = ciphertexts[1];
    const rewritten = [...privatePayment];
    rewritten[4] = ciphertexts;
    await assert.rejects(relayed.spend.staticCall(...rewritten), /InvalidProof/);
    const receipt = await (await relayed.spend(...privatePayment)).wait();
    assert.equal(receipt.from, relayer.address);
    assert.equal(receipt.logs.length, 2);
    assert.equal(await provider.getBalance(address), parseEther('2'));
    await assert.rejects(relayed.spend.staticCall(...privatePayment), /AlreadySpent/);

    const bobState = await readNotes(pool, provider, bob, start);
    assert.equal(await pool.root(), bobState.tree.root);
    assert.equal(bobState.unspent.length, 1);
    assert.equal(bobState.unspent[0].amount, parseEther('1.25'));
    assert.equal((await readNotes(pool, provider, outsider, start)).unspent.length, 0);
    assert.deepEqual((await readNotes(pool, provider, alice, start)).unspent.map((note) => note.amount),
      [parseEther('0.75')]);

    const recipient = Wallet.createRandom().address;
    const withdrawal = await proveSpend({
      artifacts, pool: address, chainId: 31337n, tree: bobState.tree, wallet: bob, input: bobState.unspent[0],
      outputs: [await createNote(receiveAddress(bob), parseEther('0.25')), await createNote('', 0n)],
      recipient, withdrawal: parseEther('1'),
    });
    const stolen = [...withdrawal];
    stolen[5] = Wallet.createRandom().address;
    await assert.rejects(relayed.spend.staticCall(...stolen), /InvalidProof/);
    const extra = [...withdrawal];
    extra[6] = parseEther('1.01');
    await assert.rejects(relayed.spend.staticCall(...extra), /InvalidProof/);
    await (await relayed.spend(...withdrawal)).wait();
    assert.equal(await provider.getBalance(recipient), parseEther('1'));
    assert.equal(await provider.getBalance(address), parseEther('1'));
    assert.deepEqual((await readNotes(pool, provider, bob, start)).unspent.map((note) => note.amount),
      [parseEther('0.25')]);

    assert.equal(privatePayment[5], ZeroAddress);
    assert.equal(BigInt(privatePayment[6]), 0n);
  } finally {
    provider.destroy();
  }
});
