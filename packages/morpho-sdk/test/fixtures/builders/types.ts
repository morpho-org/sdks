import { type Address, concatHex, type Hex, numberToHex } from 'viem';

/**
 * One operation and every builder that produces it, called with the same inputs at the explicit time
 * `now`. Each builder makes its own client and calls the SDK on every invocation, so a run shares no
 * state with another one.
 */
export interface BuilderFixture {
  readonly operation: string;
  /** Explicit reference time every builder receives, in Unix seconds. */
  readonly now: bigint;
  /** Account sending the calls, for an operation without a plan preparer to name it. */
  readonly sender?: Address;
  /** Builders by public name, as `listPublicBuilders` names them. */
  readonly builders: Readonly<Record<string, () => unknown>>;
}

/** Client metadata asking entity flows to append their explicit reference time. */
export const fixtureMetadata = { origin: '0xcafe', timestamp: true } as const;

/** Action metadata equal to {@link fixtureMetadata} resolved at `now`. */
export const metadataAt = (now: bigint) => ({ origin: fixtureMetadata.origin, timestamp: now });

/** Plan calldata origin equal to the bytes {@link fixtureMetadata} appends at `now`. */
export const calldataOriginAt = (now: bigint): Hex =>
  concatHex([numberToHex(now, { size: 4 }), fixtureMetadata.origin]);
