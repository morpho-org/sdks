# Vault V2 Midnight redeem

Generated from [`vault-v2-midnight-redeem.json`](../calldata/vault-v2-midnight-redeem.json) by `bun run calldata-corpus:update`. Don't edit it.

It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.

The account `0x000000000000000000000000000000000000A000` sends 1 call(s) and signs 0 message(s) on chain 8453.

## Permissions given or taken back

None.

## Permissions left open after the action

None.

## Tokens

- Call 1: The deallocation moves assets inside the vault only.

## Positions

- Call 1: Vault `0x0000…8000` takes back exactly 123 base units of its asset from adapter `0x0000…9000`.

## Limits

None.

## Every argument

- Call 1: `deallocate` on `0x0000…8000`
  - adapter: `0x0000…9000`
  - data: Midnight market 1
  - assets: 123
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

- `0x0000…8000`: `0x0000000000000000000000000000000000008000`
- `0x0000…9000`: `0x0000000000000000000000000000000000009000`
- `midnight`: `0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A`
- `0x0000…6000`: `0x0000000000000000000000000000000000006000`
- `0x0000…7000`: `0x0000000000000000000000000000000000007000`
