import { describe, expect, test } from 'vitest';

import {
  MidnightAdapterFactoryCodeError,
  MidnightAdapterFactoryDeploymentError,
  MidnightAdapterFactoryMismatchError,
  MidnightAdapterFactoryUnknownCodeError,
} from './errors.js';

describe('MidnightAdapterFactoryDeploymentError', () => {
  test('default', () => {
    const hash = `0x${'ab'.repeat(32)}` as const;
    const error = new MidnightAdapterFactoryDeploymentError(hash);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('MidnightAdapterFactoryDeploymentError');
    expect(error.hash).toBe(hash);
  });
});

describe('MidnightAdapterFactoryCodeError', () => {
  test('default', () => {
    const address = '0x0000000000000000000000000000000000000001';
    const cause = new Error('cause');
    const error = new MidnightAdapterFactoryCodeError(address, { cause });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('MidnightAdapterFactoryCodeError');
    expect(error.address).toBe(address);
    expect(error.cause).toBe(cause);
  });
});

describe('MidnightAdapterFactoryMismatchError', () => {
  test('default', () => {
    const registered = '0x0000000000000000000000000000000000000001';
    const expected = '0x0000000000000000000000000000000000000002';
    const error = new MidnightAdapterFactoryMismatchError({ registered, expected });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('MidnightAdapterFactoryMismatchError');
    expect(error.registered).toBe(registered);
    expect(error.expected).toBe(expected);
  });
});

describe('MidnightAdapterFactoryUnknownCodeError', () => {
  test('default', () => {
    const address = '0x0000000000000000000000000000000000000001';
    const codeHash = `0x${'cd'.repeat(32)}` as const;
    const error = new MidnightAdapterFactoryUnknownCodeError({ address, codeHash });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('MidnightAdapterFactoryUnknownCodeError');
    expect(error.address).toBe(address);
    expect(error.codeHash).toBe(codeHash);
    expect(error.message).toContain(codeHash);
  });
});
