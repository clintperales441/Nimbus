import { BlockfrostProvider, MeshTxBuilder } from '@meshsdk/core';
import { MeshWallet } from '@meshsdk/wallet';

if (!process.env.BLOCKFROST_PROJECT_ID || !process.env.WALLET_MNEMONIC) {
  console.warn('[cardano] BLOCKFROST_PROJECT_ID or WALLET_MNEMONIC missing from .env');
}

let provider = null;

export function getProvider() {
  if (!provider) {
    provider = new BlockfrostProvider(process.env.BLOCKFROST_PROJECT_ID);
  }
  return provider;
}

// Lazily initialized -- constructing the headless wallet does an async
// derivation, so we only do it once and reuse it across requests.
let walletPromise = null;

export function getWallet() {
  if (!walletPromise) {
    walletPromise = (async () => {
      const wallet = new MeshWallet({
        networkId: 0, // 0 = testnet (preprod), 1 = mainnet
        fetcher: getProvider(),
        submitter: getProvider(),
        key: {
          type: 'mnemonic',
          words: process.env.WALLET_MNEMONIC.split(' '),
        },
      });

      await wallet.init();
      return wallet;
    })();
  }
  return walletPromise;
}

export function newTxBuilder() {
  return new MeshTxBuilder({ fetcher: getProvider() });
}