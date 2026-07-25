import { BlockfrostProvider, MeshTxBuilder } from '@meshsdk/core';

if (!process.env.BLOCKFROST_PROJECT_ID) {
  console.warn('[cardano] BLOCKFROST_PROJECT_ID missing from .env');
}

let provider = null;

export function getProvider() {
  if (!provider) {
    provider = new BlockfrostProvider(process.env.BLOCKFROST_PROJECT_ID);
  }
  return provider;
}

export function newTxBuilder() {
  return new MeshTxBuilder({ fetcher: getProvider() });
}