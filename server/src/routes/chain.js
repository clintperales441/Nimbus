import { Router } from 'express';

const router = Router();

// ---------------------------------------------------------------
// TODO: Fill this in once the professor's blockchain video is out.
// Per the assignment brief: "pure transactions, no data inside the
// datum" -- this means plain ADA transfers, likely using
// transaction metadata (not a Plutus datum/validator) to record
// the file hash + action + timestamp.
//
// Expected shape once wired up (using Mesh SDK + Blockfrost):
//
// import { BlockfrostProvider, MeshTxBuilder } from '@meshsdk/core';
// import { MeshCardanoHeadlessWallet, AddressType } from '@meshsdk/wallet';
//
// const provider = new BlockfrostProvider(process.env.BLOCKFROST_PROJECT_ID);
// const wallet = await MeshCardanoHeadlessWallet.fromMnemonic({
//   networkId: 0, // 0 = testnet (preprod), 1 = mainnet
//   walletAddressType: AddressType.Base,
//   fetcher: provider,
//   submitter: provider,
//   mnemonic: process.env.WALLET_MNEMONIC.split(' '),
// });
//
// async function recordFileEvent({ hash, action, filename }) {
//   const txBuilder = new MeshTxBuilder({ fetcher: provider });
//   const changeAddress = await wallet.getChangeAddressBech32();
//   const utxos = await wallet.getUtxosMesh();
//
//   const unsignedTx = await txBuilder
//     .txOut(changeAddress, [{ unit: 'lovelace', quantity: '1000000' }])
//     .metadataValue(674, { hash, action, filename, ts: Date.now() })
//     .changeAddress(changeAddress)
//     .selectUtxosFrom(utxos)
//     .complete();
//
//   const signedTx = await wallet.signTx(unsignedTx);
//   const txHash = await wallet.submitTx(signedTx);
//   return txHash;
// }
// ---------------------------------------------------------------

// Placeholder endpoint so the route exists and the frontend can be
// wired up before the real chain logic lands.
router.post('/record', async (req, res) => {
  res.status(501).json({
    error: 'Not implemented yet — waiting on blockchain integration instructions.',
  });
});

// Placeholder for reading back transaction history for the viewer.
router.get('/history', async (req, res) => {
  res.status(501).json({
    error: 'Not implemented yet — waiting on blockchain integration instructions.',
  });
});

export default router;
