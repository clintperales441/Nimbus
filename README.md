# Nimbus

**Nimbus** is a blockchain-verified personal cloud storage app. Files stay local first — organized in folders, tracked in a lightweight ledger — and when you're ready, you anchor confirmed file events on the **Cardano blockchain** as tamper-evident proof, signed by your own connected wallet.

> Local files. On-chain proof.

---

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Architecture](#architecture)
- [The Blockchain Flow, Explained](#the-blockchain-flow-explained)
- [Project Structure](#project-structure)
- [Setup](#setup)
- [Running the App](#running-the-app)
- [Using Nimbus](#using-nimbus)
- [API Reference](#api-reference)
- [Security Notes](#security-notes)
- [Screenshots](#screenshots)
- [License](#license)

---

## Overview

Traditional cloud storage asks you to trust the provider that your files haven't been silently altered. Nimbus takes a different approach: every upload, modification, and deletion is recorded in a local ledger with a SHA-256 hash, and — when you choose to sync — that event is written into a Cardano transaction's metadata as durable, publicly verifiable proof. Anyone who wants to confirm "this file existed, unmodified, at this point in time" can check the chain directly; they don't have to take the app's word for it.

This is a school project (final requirement) built around three ideas:

1. **Local-first storage** — files live on disk, organized in folders, the same as any file browser.
2. **A lightweight ledger** — every file action gets recorded with a hash before it's ever touched by the blockchain.
3. **Real wallet-signed blockchain integration** — not a simulation. Transactions are built server-side, signed by the user's own connected Cardano wallet (Eternl, via the CIP-30 standard), and submitted to the Cardano **Preprod testnet**.

## Features

- **Workspace** — a Google-Drive-style file browser: create folders, navigate into them via breadcrumbs, rename/delete folders, upload/download/delete files.
- **Wallet connection** — connects directly to the Eternl browser extension. No server-side signing key is ever involved; you sign your own transactions.
- **Automatic sign-and-sync** — once connected, uploading a file automatically builds, signs, and submits its proof transaction in the same flow.
- **Batched transactions** — multiple pending file events can be bundled into a single transaction (and a single signature), instead of signing once per file.
- **Local ledger** — a pending queue showing every file action and whether it's been synced to chain yet.
- **On-chain history** — reads confirmed transactions back from Blockfrost and displays the file events embedded in each one.

## Architecture

```
┌─────────────┐        HTTP/JSON        ┌──────────────┐        Blockfrost API       ┌──────────────┐
│   Browser   │ ───────────────────────▶ │  Express      │ ───────────────────────────▶ │   Cardano    │
│  (client/)  │ ◀─────────────────────── │  server       │ ◀─────────────────────────── │   Preprod    │
└─────────────┘                          │  (server/)    │                              └──────────────┘
      │                                  └──────┬───────┘
      │ CIP-30 (window.cardano.eternl)          │
      ▼                                         ▼
┌─────────────┐                          ┌──────────────┐
│   Eternl    │                          │   Supabase    │
│   Wallet    │                          │  (event       │
│  extension  │                          │   ledger)     │
└─────────────┘                          └──────────────┘
```

**Client** (`client/`) — plain HTML/CSS/JavaScript. No framework, no bundler, no build step — everything runs as native ES modules directly in the browser. This was a deliberate choice: it keeps the whole client inspectable and avoids the class of bundling/packaging failures that framework-heavy toolchains can introduce.

**Server** (`server/`) — Node.js + Express. Handles the local filesystem (workspace/folders), the event ledger (via Supabase), and all Cardano transaction building/submission (via [MeshSDK](https://meshjs.dev/) and [Blockfrost](https://blockfrost.io/)).

**Signing** happens **client-side**, in the browser, via the Eternl wallet extension. The server builds the *unsigned* transaction and later combines the *signature* the wallet produces — at no point does the server hold or see a private key.

## The Blockchain Flow, Explained

1. **File action happens.** You upload, edit, or delete a file in the Workspace. The server writes it to disk, hashes it (SHA-256), and logs an event in the local ledger (Supabase) with `synced: false`.

2. **You connect your wallet.** Clicking "Connect Eternl" calls the browser's native CIP-30 API (`window.cardano.eternl.enable()`) — no external library needed for this part, it's a standard the wallet extension itself implements.

3. **The server builds an unsigned transaction.** Your wallet's address and spendable UTXOs (both plain hex, straight from the wallet) are sent to `POST /api/chain/build-unsigned-batch`. The server converts your address to bech32 format, builds a transaction using MeshSDK's `MeshTxBuilder`, and returns the *unsigned* transaction.

   The transaction itself is intentionally simple: **a plain self-payment** — you send yourself 1.5 ADA (the minimum needed to attach metadata to an output) — with the file event(s) attached as **transaction metadata** under a fixed label. There is no datum and no smart contract involved; this is a pure transaction whose payload is the metadata itself.

   ```json
   {
     "events": [
       { "id": 42, "filename": "Reports/Q1.pdf", "action": "upload", "hash": "8cd0fc22...", "ts": "2026-07-23T12:45:35Z" }
     ]
   }
   ```

4. **Your wallet signs it.** The unsigned transaction is handed to Eternl via `wallet.signTx()`. Eternl shows you the transaction (amount, metadata) and asks you to approve it. Your private key never leaves the extension — the server only ever receives back a *witness set* (the signature), not the key itself.

5. **The server finalizes and submits.** `POST /api/chain/submit-signed-batch` combines the unsigned transaction with your signature into a complete transaction, submits it to Cardano Preprod via Blockfrost, and marks the corresponding ledger row(s) as `synced`, storing the resulting transaction hash.

6. **Verification.** The Blockchain History page reads confirmed transactions back directly from Blockfrost for your wallet's address, and displays the file event(s) embedded in each one — proof that anyone, not just this app, could independently verify by inspecting the transaction on a Cardano explorer.

**Why batching matters:** each transaction needs its own wallet signature (its own popup in Eternl). Early on, this meant one popup per file — tedious with more than a couple of pending events. Batching bundles multiple pending events into a single transaction's metadata (as an array, up to 20 events per transaction), so one signature can cover an entire backlog at once.

**Why not a smart contract or datum:** the goal here is a tamper-evident *record*, not programmable on-chain logic. Transaction metadata is the right tool for that — it's simpler, cheaper, and exactly matches what's being demonstrated (proof-of-existence for a file's hash at a point in time), without adding smart-contract complexity that this project doesn't need.

## Project Structure

```
Nimbus/
├── client/
│   ├── index.html          # App shell: navbar, three routed pages (Home/Workspace/History)
│   ├── app.js               # All client logic: wallet connection, uploads, folders, sync, history
│   ├── option-wheel.js       # Custom nav picker widget (vanilla JS port, no framework)
│   ├── option-wheel.css
│   └── style.css
├── server/
│   ├── src/
│   │   ├── index.js          # Express app entrypoint
│   │   ├── routes/
│   │   │   ├── workspace.js  # File/folder CRUD (upload, download, delete, folders)
│   │   │   └── chain.js      # Wallet-signed transaction build/submit, on-chain history
│   │   └── utils/
│   │       ├── cardano.js         # Blockfrost provider + MeshSDK transaction builder
│   │       ├── eventLedger.js     # Supabase-backed event ledger (pending queue)
│   │       ├── hash.js            # SHA-256 file hashing
│   │       ├── paths.js           # Path-traversal-safe workspace path resolution
│   │       ├── recentApiWrites.js # Prevents double-logging API writes vs. watcher-detected ones
│   │       ├── supabase.js        # Supabase client
│   │       └── watcher.js         # Filesystem watcher for changes made outside the app
│   ├── .env.example
│   └── package.json
└── workspace/                 # The actual local file storage root (gitignored)
```

## Setup

### Prerequisites

- Node.js 18+
- A [Supabase](https://supabase.com/) project (free tier is fine) — used for the event ledger
- A [Blockfrost](https://blockfrost.io/) account with a **Preprod** project — used to build/submit/read Cardano transactions
- The [Eternl wallet](https://eternl.io/) browser extension, set to **Preprod Testnet**, funded via the [Cardano testnet faucet](https://docs.cardano.org/cardano-testnets/tools/faucet/)

### Supabase table

Create a `file_events` table with these columns:

| Column       | Type        | Notes                          |
|--------------|-------------|---------------------------------|
| `id`         | `int8`      | Primary key, auto-increment     |
| `filename`   | `text`      | Relative path, e.g. `Reports/Q1.pdf` |
| `action`     | `text`      | `upload` \| `modify` \| `delete` \| `detected` |
| `hash`       | `text`      | SHA-256 hash, nullable (deletes have none) |
| `synced`     | `bool`      | Default `false`                 |
| `tx_hash`    | `text`      | Nullable, set once synced       |
| `created_at` | `timestamptz` | Default `now()`               |

### Environment variables

Copy `server/.env.example` to `server/.env` and fill in:

```env
BLOCKFROST_PROJECT_ID=your_preprod_project_id_here
CARDANO_NETWORK=preprod
PORT=4000
SUPABASE_URL=your_supabase_url_here
SUPABASE_ANON_KEY=your_supabase_anon_key_here
```

There is no wallet mnemonic to configure — signing happens entirely through your connected browser wallet.

### Install

```bash
cd server
npm install
```

## Running the App

```bash
cd server
npm run dev     # or: npm start
```

The server serves both the API and the static client at `http://localhost:4000`.

## Using Nimbus

1. Open `http://localhost:4000` in a browser with the Eternl extension installed.
2. Click **Connect Eternl** (top right) and approve the connection.
3. Go to **Workspace**, create a folder if you'd like, and upload a file — it signs and syncs automatically once your wallet is connected.
4. Approve the transaction in the Eternl popup.
5. Go to **Blockchain History**, click **Refresh history** after a block or two (~20-40 seconds on Preprod), and see the confirmed transaction with your file's metadata attached.

## API Reference

All routes are prefixed with `/api`.

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/workspace/list?folder=` | List folders + files at a given path |
| `POST` | `/workspace/folders` | Create a folder |
| `PUT` | `/workspace/folders/rename` | Rename/move a folder |
| `DELETE` | `/workspace/folders` | Delete a folder (recursive) |
| `POST` | `/workspace/files` | Upload a file (logs an `upload` event) |
| `GET` | `/workspace/file?path=` | Download a file's content |
| `PUT` | `/workspace/file` | Modify a file (logs a `modify` event) |
| `DELETE` | `/workspace/file` | Delete a file (logs a `delete` event) |
| `GET` | `/workspace/events` | Read the local event ledger |
| `POST` | `/chain/resolve-address` | Convert a wallet's hex address to bech32 |
| `POST` | `/chain/build-unsigned-batch` | Build an unsigned batched transaction |
| `POST` | `/chain/submit-signed-batch` | Combine signature + submit + mark synced |
| `GET` | `/chain/history?address=` | Read confirmed transactions for a wallet address |

## Security Notes

- **No server-side signing key.** All transactions are signed client-side by the user's own wallet; the server only ever handles unsigned transactions and detached signatures.
- **Path-traversal protection.** Folder and file paths are user input that gets joined into real filesystem paths — every route resolves through `safeResolve()` (`server/src/utils/paths.js`), which rejects any path that would escape the workspace directory (e.g., a folder named `../../etc`).
- **Blockfrost project ID** is a server-side environment variable, never exposed to the client — the browser never talks to Blockfrost directly.

## Screenshots

### Home
![Home page](docs/screenshots/home.png)

### Workspace
![Workspace with folders](docs/screenshots/workspace.png)

### Wallet Connection
![Wallet connect prompt](docs/screenshots/wallet-connect.png)

### Blockchain History
![Confirmed transaction](docs/screenshots/blockchain-history.png)

## License

This project is created for educational purposes as a final requirement submission.