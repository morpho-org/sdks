# Vault V2 Midnight make lend

Generated from [`vault-v2-midnight-make-lend.json`](../calldata/vault-v2-midnight-make-lend.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x000000000000000000000000000000000000A000` sends 2 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

- Call 1: Takers may fill every offer of `0x0000…9000` under root `0x30e632d7587e33e06bcaa90c10d4ee17b91fa089df34a8eabfd02c6274a551c9`, as checked by `midnightAdapterRateRatifierV1`.

## Permissions left open after the action

- Takers may fill every offer of `0x0000…9000` under root `0x30e632d7587e33e06bcaa90c10d4ee17b91fa089df34a8eabfd02c6274a551c9`, as checked by `midnightAdapterRateRatifierV1`.

## Tokens

- Call 2: Offer 1: when takers fill it, `0x0000…9000` pays at most 100 base units of `0x0000…6000`, funded by its callback `0x0000…9000`.

## Positions

- Call 2: Offer 1: when takers fill it, on Midnight market 1, `0x0000…9000` buys units: its debt decreases, then its credit increases. The amount depends on the fills.

## Limits

- Call 2: Offer 1: tick 5012 (price 99.97198%), from 2025-12-29 09:20:00 UTC (1767000000) to 2025-12-31 16:53:20 UTC (1767200000), group `0x32ecdc2ddd63ffc08ffbd89d0b9337d54587f086525451abbcdc3156cbb63d8a`.

## Every argument

- Call 1: `setIsRootRatified` on `midnightAdapterRateRatifierV1`
  - maker: `0x0000…9000`
  - root: `0x30e632d7587e33e06bcaa90c10d4ee17b91fa089df34a8eabfd02c6274a551c9`
  - newIsRootRatified: yes
  - onBehalf: the account
- Call 2: a publication to `midnightMempool`
  - 1 offer(s) published
    - Offer 1
      - offer: struct
        - market: Midnight market 1
        - buy: yes
        - maker: `0x0000…9000`
        - start: 2025-12-29 09:20:00 UTC (1767000000)
        - expiry: 2025-12-31 16:53:20 UTC (1767200000)
        - tick: 5012 (price 99.97198%)
        - group: `0x32ecdc2ddd63ffc08ffbd89d0b9337d54587f086525451abbcdc3156cbb63d8a`
        - callback: `0x0000…9000`
        - callbackData: funded by the vault's idle assets
        - receiverIfMakerIsSeller: the zero address
        - ratifier: `0x0000…9000`
        - reduceOnly: no
        - maxUnits: 0
        - maxAssets: 100
        - continuousFeeCap: 0
      - ratifierData: through `midnightAdapterRateRatifierV1`, proves the offer is under this root
        - root: `0x30e632d7587e33e06bcaa90c10d4ee17b91fa089df34a8eabfd02c6274a551c9`
        - leafIndex: 0
        - proof: none
        - rate per second: 0.0000001%
        - allowedTaker: anyone
    - Hash of the compressed bytes: `0x70525afbb470fb368c8751eb804fcc6524493513291c570f24b8c198e7634537`
    - Bytes after the end, which nothing onchain reads: `0x69000000aabbccdd11223344`

## Markets

- Midnight market 1
  - Id: `0x02795f16338100cce92e314c9be58369728ec5966dd4254c8b9c61c7ed3a1cc9`
  - Chain: 8453
  - Midnight contract: `midnight`
  - Loan token: `0x0000…6000`
  - Collateral 0: `0x0000…7000`, oracle `0x0000…8000`, LLTV 77%, liquidation cursor 25%
  - Maturity: 2026-01-01 15:00:00 UTC (1767279600)
  - RCF threshold: 0
  - Enter gate: the zero address
  - Liquidator gate: the zero address

## Addresses

- `midnightAdapterRateRatifierV1`: `0x9De10D6c9B4896B2919460F546Aa215d40c34960`
- `0x0000…9000`: `0x0000000000000000000000000000000000009000`
- `midnightMempool`: `0xdD6DCE32e21f7b020898a8258dA37355b4017993`
- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
- `0x0000…6000`: `0x0000000000000000000000000000000000006000`
- `0x0000…7000`: `0x0000000000000000000000000000000000007000`
- `0x0000…8000`: `0x0000000000000000000000000000000000008000`
