# Solana Snapshot Tools

- **NFT holders** lists wallets and their NFT counts. Combine collections to see a column for
  each and a total per wallet. For a raffle, choose one row per NFT. For a list of all NFT
  addresses, choose **Mint list (hashlist)**.
- **Token holders** adds up each wallet's token accounts and shows one row per wallet. It works
  with classic SPL tokens and Token-2022. Set a minimum, a maximum or the number of biggest
  holders to keep. You can filter in USD when Helius has a price.
- **Airdrop** sends a token from your wallet. Choose **Use for airdrop** on a holder list or
  load your own. Review the amounts and estimated cost before you sign.

Everything runs in your browser. There's no server to run. You only need a wallet for airdrops.
Your wallet signs the transactions. The site works with Wallet Standard wallets and supports
Mobile Wallet Adapter on Android.

## Run locally

Needs Node 20.19 or newer.

```sh
npm install
npm run dev
```

Open http://localhost:5173 and add your Helius API key under **Settings**. The site starts on
devnet, Solana's test network. Switch to mainnet to use the list of known collections in
[src/collections.js](src/collections.js).

## Keys

Lookups and transactions go through [Helius](https://www.helius.dev/). The network URLs are
fixed in [src/cluster.js](src/cluster.js). Your key is saved in this browser's local storage.
**Reset** removes it.

## Costs and limits

Looking up holders uses your Helius plan and costs no SOL. For an airdrop, you pay transaction
fees in SOL. If a wallet needs a new account to hold the token, you also pay rent, the SOL
deposit for that account. [config.js](config.js) sets the priority fee rate in
`MICRO_LAMPORTS_PER_CU`, the price per unit of work.

Each transaction holds up to 8 transfers. Your wallet signs up to 10 transactions per approval.
If a Token-2022 token charges a [transfer fee](https://solana.com/docs/tokens/extensions/transfer-fees),
each wallet gets its amount minus the fee. The site refuses non-transferable tokens and tokens
with a transfer hook, which runs another program on each transfer.

## How it works

Built with [Solana Kit](https://github.com/anza-xyz/kit) and Vite.

| Step | What happens |
|---|---|
| Find the type for me | The site looks up the address. It uses a Core collection directly or follows an NFT to its collection. Otherwise it tries the address as a collection, then as a creator, then tries the NFT's first verified creator. |
| Get NFT holders | [Helius DAS](https://www.helius.dev/docs/das-api), an index of digital assets, lists NFTs by collection or verified creator. It includes compressed NFTs and Core assets. |
| Get token holders | The site reads the token details and adds up balances by owner from each page of `getTokenAccounts`. |
| Export | The preview shows up to 100 rows. CSV and JSON downloads include every row in the result. |

Both holder lists leave out program addresses by default. Marketplace escrows, vaults and
staking programs can hold assets for people who can't collect tokens sent there. The site checks
for addresses that a wallet key can't sign for. You can also exclude specific addresses.
The minimum NFT count applies across collections. The raffle uses the same filters as the
wallet view. The hashlist ignores wallet filters.

**Load a list**

- Use a CSV with or without a header. The site recognises `owner`, `wallet`, `address`,
  `holder`, `recipient` and `account` in any letter case. Otherwise put the address first.
- Load a JSON array of addresses or objects with the same column names.
- Paste one address per line. Add a comma and an amount for each wallet if you like.

Repeated addresses are merged and their numeric columns added up. You can reload a finished
result CSV. The site skips rows marked `sent`. If any rows are still pending, use **Continue**
in the original tab or browser so the site can check those transfers first.

**Choose amounts**

- **Split a total** divides a fixed pool among the wallets.
- **A fixed amount for each** gives every wallet the same amount.
- **Amounts from the list** uses the amounts in a column you choose.

For the first two modes, you can weight by a number like NFT count. A wallet with three NFTs
gets three times the share of one with a single NFT. With a fixed amount, you pay that amount
per NFT.

A bonus rule applies when a wallet meets every minimum in the rule. For example, set a minimum
of 50 points and a multiplier of 2. A wallet with 100 points gets twice its usual weight.
Turn on **Count a rule again** and it gets three times its weight. Bonuses add up, so two
matching 2x rules also give 3x.

List values use up to 12 decimal places. The site rounds each transfer down to the token's
smallest unit and skips zero amounts. Any remainder stays in your wallet.

**Send and resume**

The site tests each transaction before asking you to sign. If a group fails the test, it tries
the transfers separately. It marks a bad recipient `failed` and continues with the rest.
If the whole group fails, the job can pause. Use **Retry failed** to try failed transfers again.

Keep one tab open. The site saves progress and transaction signatures in this browser before
sending. If you reload, reconnect the same wallet on the same network and press **Continue**.
To avoid paying twice, the site skips confirmed transfers and checks pending signatures. It
only retries a missing transaction after it expires and a final check still finds no record.
Download the result before you clear the job.

## Deploy

`npm run build` writes the site to `dist/`. Publish that folder on any static host.

A Helius key in [config.js](config.js) is public. Restrict it to your domain in the Helius
dashboard before you publish.
