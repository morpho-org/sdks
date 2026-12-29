import { describe, expect, test } from 'vitest';

import { getChecksumAddress } from './address.js';
import {
  addresses,
  addressesRegistry,
  blueDeployments,
  type ChainAddresses,
  type ChainDeployments,
  deployments,
  getChainAddress,
  getChainAddresses,
  getPermissionedCoinbaseTokens,
  getUnwrappedToken,
  NATIVE_ADDRESS,
  registerCustomAddresses,
  unwrappedTokensMapping,
} from './addresses.js';
import { ChainId } from './chain.js';
import {
  IncompleteChainRegistryError,
  InvalidAddressError,
  RegistryValueAlreadyRegisteredError,
  UnknownAddressError,
  UnsupportedChainIdError,
} from './errors.js';

let nextAddressIndex = 1n;

const randomAddress = (): `0x${string}` => {
  const address = `0x${nextAddressIndex.toString(16).padStart(40, '0')}` as `0x${string}`;
  nextAddressIndex += 1n;

  return getChecksumAddress(address);
};

const createMidnightAddresses = () => ({
  midnight: randomAddress(),
  midnightBundlesV2: randomAddress(),
  midnightMempool: randomAddress(),
  ecrecoverRatifier: randomAddress(),
  ecrecoverAuthorizer: randomAddress(),
  setterRatifier: randomAddress(),
  priceRatifierV1: randomAddress(),
  rateRatifierV1: randomAddress(),
  permit2: randomAddress(),
});

const midnightAdapterBundleDeployments = [
  [ChainId.EthMainnet, '0xAe91f4760146B1C4FC8b69bfb542FF11bdD19596', 26_724_775n],
  [ChainId.BaseMainnet, '0x2370E8311b9C9e23931faC3b5B2DA068e61eb4E7', 76_108_168n],
  [ChainId.PolygonMainnet, '0xD68Bd2b648DE374E5855A23e10235896C037eea5', 99_804_326n],
  [ChainId.ArbitrumMainnet, '0xC18ea2b56bd901549Eb9440Bc9Fb222A36eF94f0', 537_270_279n],
  [ChainId.OptimismMainnet, '0xf68D6D2977B7A236cD5E93E4983969E1575CaDB5', 161_406_622n],
  [ChainId.WorldChainMainnet, '0xc542bBAE49ea042CD1a7Cc9c9126242b2b0ff65B', 39_538_191n],
  [ChainId.Unichain, '0xc9f5589d9A1A8e8E184809C32e815CEaAFBFd272', 67_663_664n],
  [ChainId.KatanaMainnet, '0xA18D3937922745E6Ec729C1fC50b43FBe59d8C7F', 51_669_210n],
  [ChainId.MonadMainnet, '0xBD755A1E98bf4BBCEba5687c8a84901ca708b8bD', 134_569_347n],
  [ChainId.StableMainnet, '0x31449A3F9666FE4492e5B907043Ffd4f5668fdf4', 52_207_307n],
  [ChainId.TempoMainnet, '0x254855DE1274D3906b0dbd85f90b72165f22DA7a', 55_970_448n],
  [ChainId.ArcMainnet, '0x629A4251d93911aD64fc2FdCCF12a47919869644', 38_637_685n],
  [ChainId.RobinhoodMainnet, '0xA31C1466c425F8fc84a25e38f1ECdAEefe3e4542', 147_942_348n],
  [ChainId.AlpenMainnet, '0xB1d72Bd739fD1Eb5791f91106b9BAD4ee79aefFd', 2_239_957n],
] as const;

const createBlueAddresses = () =>
  ({
    blue: randomAddress(),
    adaptiveCurveIrm: randomAddress(),
  }) satisfies ChainAddresses;

const createChainAddresses = () => ({
  ...createBlueAddresses(),
  ...createMidnightAddresses(),
});

const createMidnightDeployments = () => ({
  midnight: 1n,
  midnightBundlesV2: 3n,
  midnightMempool: 3n,
  ecrecoverRatifier: 4n,
  ecrecoverAuthorizer: 5n,
  setterRatifier: 6n,
  priceRatifierV1: 8n,
  rateRatifierV1: 9n,
  permit2: 7n,
});

const createBlueDeployments = () =>
  ({
    blue: 7n,
    adaptiveCurveIrm: 10n,
  }) satisfies ChainDeployments;

const createChainDeployments = () => ({
  ...createBlueDeployments(),
  ...createMidnightDeployments(),
});

describe('getChainAddresses', () => {
  test('returns the supported chain registry entry', () => {
    expect(getChainAddresses(ChainId.EthMainnet)).toBe(addressesRegistry[ChainId.EthMainnet]);
  });

  test('throws UnsupportedChainIdError for an unsupported chain', () => {
    expect(() => getChainAddresses(0)).toThrow(UnsupportedChainIdError);
  });
});

describe('getPermissionedCoinbaseTokens', () => {
  test('returns an empty set when no tokens are registered', () => {
    expect(getPermissionedCoinbaseTokens(ChainId.EthMainnet)).toEqual(new Set());
    expect(getPermissionedCoinbaseTokens(0)).toEqual(new Set());
  });
});

describe('getChainAddress', () => {
  test('default', () => {
    expect(getChainAddress(ChainId.EthMainnet, 'blue')).toBe(
      addressesRegistry[ChainId.EthMainnet].blue,
    );
  });

  test('behavior: reads a custom Midnight address', () => {
    const chainId = 31_337_001;
    const chainAddresses = {
      ...createBlueAddresses(),
      midnight: randomAddress(),
    };

    registerCustomAddresses({
      addresses: {
        [chainId]: chainAddresses,
      },
    });

    expect(getChainAddress(chainId, 'midnight')).toBe(chainAddresses.midnight);
  });

  test('error: UnsupportedChainIdError', () => {
    expect(() => getChainAddress(999_999_999, 'midnight')).toThrow(UnsupportedChainIdError);
  });

  test('error: UnknownAddressError', () => {
    let error: unknown;

    try {
      getChainAddress(ChainId.XLayerMainnet, 'midnight');
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(UnknownAddressError);
    expect(error).toMatchObject({
      chainId: ChainId.XLayerMainnet,
      label: 'midnight',
    });
  });

  test('error: UnknownAddressError for the unregistered MidnightAdapterBundlesV1', () => {
    for (const chainId of Object.keys(addressesRegistry).map(Number)) {
      if (midnightAdapterBundleDeployments.some(([registered]) => registered === chainId)) {
        continue;
      }
      expect(() => getChainAddress(chainId, 'bundles.midnightAdapterBundlesV1')).toThrow(
        UnknownAddressError,
      );
    }
  });

  test('behavior: reads a custom MidnightAdapterBundlesV1 address', () => {
    const chainId = 31_337_010;
    const bundle = randomAddress();

    registerCustomAddresses({
      addresses: {
        [chainId]: {
          ...createBlueAddresses(),
          bundles: {
            vaultExitBundlesV1: randomAddress(),
            midnightAdapterBundlesV1: bundle,
          },
        },
      },
    });

    expect(getChainAddress(chainId, 'bundles.midnightAdapterBundlesV1')).toBe(bundle);
  });
});

describe('addressesRegistry', () => {
  test.each(midnightAdapterBundleDeployments)(
    'behavior: exposes MidnightAdapterBundlesV1 and its creation block on chain %i',
    (...[chainId, address, block]) => {
      expect(getChainAddress(chainId, 'bundles.midnightAdapterBundlesV1')).toBe(address);
      expect(deployments[chainId].bundles?.midnightAdapterBundlesV1).toBe(block);
    },
  );

  test.each([
    ['blue', '0x056Bc53136978BC5C4e5223376e5bb597acd1C7D', 1_531_751n],
    ['adaptiveCurveIrm', '0xC11A0f6dB0613a088Bf73740430831647110Dcfa', 1_531_751n],
    ['vaultV2Factory', '0xB2bEE825D90B50ab4c1b4e92a6DcD089AF974e29', 1_531_755n],
    ['vaultV2BluePublicAllocator', '0x85e56151Bb9eE1F85d023BfCb139C2154E56a7F8', 1_531_761n],
    ['morphoMarketV1AdapterV2Factory', '0x8aFAdE9d9EB5b7960F2A55FE69947B1DE63cd040', 1_531_757n],
    ['morphoVaultV1AdapterFactory', '0xDD4cf297CA60990a2f32f5f9d3277b3012EEE216', 1_531_760n],
    ['registryList', '0xe267BF3DEe2a0faEC4bCB603d83025eA43CB6b30', 1_531_759n],
    ['chainlinkOracleFactory', '0xfbFB4190ea9dECB297cfb7813a3BCFb03F90cbF6', 1_531_752n],
    ['preLiquidationFactory', '0xd4e98ec7974F21c94069B155C49fFa5178398FFc', 1_531_753n],
    ['midnight', '0xa6237B6144DEA11E2Bb84CB6417a055fd82948d8', 1_648_951n],
    ['midnightBundlesV2', '0xC712289F7FF7184132daD2B0314d333b715d5cBE', 1_649_909n],
    ['midnightBlueBuyCallbackFactory', '0x3A3BC9444E70a7a035103047912318A9AcCa4f4E', 1_649_866n],
    ['midnightMempool', '0x7117E7D13179d8dAaBCCC5bceDFbbeeB94985f48', 1_600_872n],
    ['ecrecoverAuthorizer', '0xB67d25079c08Ea8341F23d5deAC536836d65828B', 1_649_777n],
    ['priceRatifierV1', '0x3114cA110E06a8468e6fCCD3e4a7C0f9aD2430bc', 1_649_821n],
    ['rateRatifierV1', '0x368Fa9Ca641A31b1d48920aC9102f60FeCa12fF6', 1_649_799n],
  ] as const)('behavior: exposes Alpen %s and its creation block', (...[label, address, block]) => {
    expect(getChainAddress(ChainId.AlpenMainnet, label)).toBe(address);
    expect(deployments[ChainId.AlpenMainnet][label]).toBe(block);
  });

  test('behavior: exposes Alpen standalone bundles and their creation blocks', () => {
    expect(addressesRegistry[ChainId.AlpenMainnet].bundles).toStrictEqual({
      vaultExitBundlesV1: '0xDD1a91fA8bC97bd7622c387F503c800125075A90',
      vaultBundlesV1: '0x9e6F4ca37eDe2E48FcecE993F9A3D79bcc07c6D7',
      blueBundlesV1: '0xa3e4be8fB302A9674810300775a4FA6AAF8a9335',
      midnightAdapterBundlesV1: '0xB1d72Bd739fD1Eb5791f91106b9BAD4ee79aefFd',
    });
    expect(deployments[ChainId.AlpenMainnet].bundles).toStrictEqual({
      vaultExitBundlesV1: 1_531_763n,
      vaultBundlesV1: 1_531_762n,
      blueBundlesV1: 1_531_764n,
      midnightAdapterBundlesV1: 2_239_957n,
    });
  });

  test.each([
    'metaMorphoFactory',
    'morphoMarketV1AdapterFactory',
    'permit2',
    'wNative',
    'ecrecoverRatifier',
    'setterRatifier',
  ] as const)('error: Alpen has no registered %s', (label) => {
    expect(getChainAddresses(ChainId.AlpenMainnet)[label]).toBeUndefined();
    expect(() => getChainAddress(ChainId.AlpenMainnet, label)).toThrow(UnknownAddressError);
  });

  test('default', () => {
    expect('midnight' in addressesRegistry[ChainId.EthMainnet]).toBe(true);
  });

  test.each([
    [ChainId.EthMainnet, ['0x00b8e1509398ED692C3F326CbAf1694F9A881e27', 25770408n]],
    [ChainId.BaseMainnet, ['0xAED282B8aD9257BB1272e93aE63A32A53621e412', 50063965n]],
    [ChainId.ArbitrumMainnet, ['0x85b66Fe31e6788E5a6825EAe689f4c6c38AF3704', 495274087n]],
    [ChainId.OptimismMainnet, ['0xc6945A915Bb7e2A365469f120A33D2FA42951cF3', 155659263n]],
    [ChainId.PolygonMainnet, ['0xAb06a92cd253Bc12Dec8f719a693a6b472CCDfF4', 92141509n]],
    [ChainId.WorldChainMainnet, ['0x5Fe47f63ACd84f8A69b97E0a5122fCBff08Df48F', 33790828n]],
    [ChainId.Unichain, ['0x2b7Bf2f2027bcfE3A1F6Bc93EA80220a883a6851', 56168924n]],
    [ChainId.HyperliquidMainnet, ['0x056dd7D4B373ED26c788190085CC6C52B8e7479d', 43372279n]],
    [ChainId.KatanaMainnet, ['0xd952175e940D97775cBC5a523977a6f091D0d702', 40217302n]],
    [ChainId.MonadMainnet, ['0x0A503aB026EFACBC0F7feE7795F34B80b5B9a662', 96602489n]],
    [ChainId.StableMainnet, ['0x5C884d4B1510EAd302EC50A2AB4DE9c0b9E407ce', 35817019n]],
    [ChainId.TempoMainnet, ['0xDC9693CE6488640faEf173Ec2635ff99fdC25a07', 35177253n]],
    [ChainId.KaiaMainnet, ['0x3b369B37eba1655e8c44bC08E3A604D592c4a14F', 224866814n]],
    [ChainId.MorphMainnet, ['0x20d990D9eBf8003Df8cAD3Aa36aeF4404e3Ccb86', 25455933n]],
    [ChainId.MegaEthMainnet, ['0xB4A1B0EF18d169c19fC7617aCE898A06Dc495a7C', 24269516n]],
    [ChainId.RobinhoodMainnet, ['0xCe5c1aFa115fF8b1D6913509bfc79D9AE08CC857', 38318973n]],
    [ChainId.ArcMainnet, ['0x4c2ff4D792d0a03A0e461e4B9B00Bc812A0147C2', 20_322_353n]],
    [ChainId.XLayerMainnet, ['0x1b7C60330E3aFe5bA876F518Ff14316EA497f683', 73_110_387n]],
    [ChainId.TacMainnet, ['0xa16924af245cbB51d88f92faD5255f7Ac725a0Ca', 30_035_733n]],
  ] as const)(
    'behavior: exposes BluePublicAllocator on chain %i',
    (chainId, [vaultV2BluePublicAllocator, deploymentBlock]) => {
      expect(addressesRegistry[chainId].vaultV2BluePublicAllocator).toBe(
        vaultV2BluePublicAllocator,
      );
      expect(getChainAddress(chainId, 'vaultV2BluePublicAllocator')).toBe(
        vaultV2BluePublicAllocator,
      );
      expect(deployments[chainId].vaultV2BluePublicAllocator).toBe(deploymentBlock);
    },
  );

  test('behavior: exposes World Chain USDC permit v2 token', () => {
    const usdc = '0x79A02482A880bCE3F13e09Da970dC34db4CD24d1';

    expect(addressesRegistry[ChainId.WorldChainMainnet].usdc).toBe(usdc);
    expect(getChainAddress(ChainId.WorldChainMainnet, 'usdc')).toBe(usdc);
  });

  test.each([
    [ChainId.CronosMainnet, 'usdc', '0x3D7F2C478aAfdB65542BCB44bCeeC05849999d2D'],
    [ChainId.CronosMainnet, 'eurc', '0xA6dE01a2d62C6B5f3525d768f34d276652C554c8'],
    [ChainId.XdcMainnet, 'usdc', '0xfA2958CB79b0491CC627c1557F441eF849Ca8eb1'],
    [ChainId.SonicMainnet, 'usdc', '0x29219dd400f2Bf60E5a23d13Be72B486D4038894'],
    [ChainId.XLayerMainnet, 'usdc', '0xB6CEceAB302E2E4948951eE7843FC24E92933061'],
    [ChainId.PharosMainnet, 'usdc', '0xC879C018dB60520F4355C26eD1a6D572cdAC1815'],
    [ChainId.MorphMainnet, 'usdc', '0xCfb1186F4e93D60E60a8bDd997427D1F33bc372B'],
    [ChainId.ArcMainnet, 'usdc', '0x3600000000000000000000000000000000000000'],
    [ChainId.ArcMainnet, 'eurc', '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1'],
    [ChainId.InkMainnet, 'eurc', '0x7956dB5b0e49d12CF9f1216BBb8f60e2D719A63f'],
    [ChainId.PlumeMainnet, 'usdc', '0x222365EF19F7947e5484218551B56bb3965Aa7aF'],
  ] as const)(
    'behavior: exposes the permit v2 token on chain %i as %s',
    (chainId, label, address) => {
      expect(getChainAddress(chainId, label)).toBe(address);
    },
  );

  test('behavior: exposes Base Midnight deployment addresses', () => {
    expect(getChainAddress(ChainId.BaseMainnet, 'midnight')).toBe(
      '0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A',
    );
    expect(getChainAddress(ChainId.BaseMainnet, 'midnightBundlesV2')).toBe(
      '0x0bF30B530f816a619C3F28a3b9f44C441122555D',
    );
    expect(getChainAddress(ChainId.BaseMainnet, 'midnightMempool')).toBe(
      '0xdD6DCE32e21f7b020898a8258dA37355b4017993',
    );
    expect(getChainAddress(ChainId.BaseMainnet, 'ecrecoverRatifier')).toBe(
      '0xd6e70365C8E8DDa9a4ca662C07bbE663b017755E',
    );
    expect(getChainAddress(ChainId.BaseMainnet, 'ecrecoverAuthorizer')).toBe(
      '0x292bEa9f1443d54E0E509120c919106765c6a493',
    );
    expect(getChainAddress(ChainId.BaseMainnet, 'setterRatifier')).toBe(
      '0x800B5F12A61B8198a5a6EfD794Cac6699B294d63',
    );
  });

  test.each([
    ['midnightAdapterFactory', '0x5ed176dcB65921A99F3b3883B14B7b1d3289cBf3', 69_114_102n],
    ['midnightAdapterRateRatifierV1', '0x9De10D6c9B4896B2919460F546Aa215d40c34960', 69_114_852n],
    ['midnightAdapterPriceRatifierV1', '0x042EcA433B13FfA64Fc526175a1636293f7cDA94', 69_114_954n],
  ] as const)('behavior: exposes the Base deployment for %s', (label, address, block) => {
    expect(getChainAddress(ChainId.BaseMainnet, label)).toBe(address);
    expect(deployments[ChainId.BaseMainnet][label]).toBe(block);
  });

  test.each([
    {
      chainId: ChainId.EthMainnet,
      address: '0x78edB268D228529715744211E11A5d50fd2BDbA4',
      deploymentBlock: 26_133_585n,
    },
    {
      chainId: ChainId.BaseMainnet,
      address: '0x0bF30B530f816a619C3F28a3b9f44C441122555D',
      deploymentBlock: 52_251_677n,
    },
    {
      chainId: ChainId.ArcMainnet,
      address: '0xEC9FE35d70E770De5f55392Cc0E8D3125f225f91',
      deploymentBlock: 24_566_124n,
    },
    {
      chainId: ChainId.RobinhoodMainnet,
      address: '0xf2032F94025C921E8b31511650AfA60094ceD32b',
      deploymentBlock: 81_659_699n,
    },
    {
      chainId: ChainId.TempoMainnet,
      address: '0xe0d040daf1C3849FFcbea782Ea1Ce80699f05BA3',
      deploymentBlock: 42_883_338n,
    },
  ])('behavior: exposes MidnightBundlesV2 on chain %s', ({ chainId, address, deploymentBlock }) => {
    expect(getChainAddress(chainId, 'midnightBundlesV2')).toBe(address);
    const chainDeployments = deployments[chainId];
    expect(
      'midnightBundlesV2' in chainDeployments ? chainDeployments.midnightBundlesV2 : undefined,
    ).toBe(deploymentBlock);
  });

  test('behavior: leaves unset ratifiers unset on Tempo', () => {
    expect(() => getChainAddress(ChainId.TempoMainnet, 'ecrecoverRatifier')).toThrow(
      UnknownAddressError,
    );
    expect(() => getChainAddress(ChainId.TempoMainnet, 'setterRatifier')).toThrow(
      UnknownAddressError,
    );
  });

  test.each([
    [ChainId.EthMainnet, '0xaf85aF286637A033BE7d59ED8cC566afa3309B02', 25_720_868n],
    [ChainId.BaseMainnet, '0xE52E169C342C096C4949ABb944DC9f30E3F5Ea84', 49_765_458n],
    [ChainId.ArbitrumMainnet, '0x7B885a940164eD51A068725f577a12197b76109b', 492_901_559n],
    [ChainId.OptimismMainnet, '0x80De0F063aC662a4ee86c2F4Db0b52746094ad62', 155_360_936n],
    [ChainId.PolygonMainnet, '0x7Ae2B7012c82ea18a6BeE98ad09a684C88d6e36a', 91_743_910n],
    [ChainId.WorldChainMainnet, '0xcf7b4a40f25A6b839A93b8A8b45297F2a5383E73', 33_492_822n],
    [ChainId.Unichain, '0x0628B860947fA0c195988F65d53850546A489732', 55_572_727n],
    [ChainId.HyperliquidMainnet, '0xC1749C8d50bc645D5116ccf4C858Bc45cB981Ac4', 42_767_282n],
    [ChainId.KatanaMainnet, '0xa434ABcc7e945b804c87B4f3c0a76b20651d4863', 39_579_123n],
    [ChainId.MonadMainnet, '0xB04b831893A6E2E02Be347cD259690c5Bc7D0675', 94_631_561n],
    [ChainId.StableMainnet, '0x258d5c815CCE7017E24c63a7669F51ABcD0Dd4e5', 34_970_501n],
    [ChainId.TempoMainnet, '0x8225192b8638bDe9D41a6d96aBb824F660Ef57E1', 34_046_873n],
    [ChainId.RobinhoodMainnet, '0xCE29862924756584BBD0D75CA1249d22007E2813', 32_383_480n],
    [ChainId.ArcMainnet, '0x2095B5974101A94B726593f0E81d177B058849C7', 20_322_300n],
    [ChainId.XLayerMainnet, '0x4Eda51CdD2993fE27D8bAB57051c65D2b66C632e', 73_110_399n],
  ] as const)(
    'behavior: exposes VaultExitBundlesV1 on chain %s',
    (...[chainId, address, deploymentBlock]) => {
      expect(getChainAddress(chainId, 'bundles.vaultExitBundlesV1')).toBe(address);
      expect(deployments[chainId].bundles.vaultExitBundlesV1).toBe(deploymentBlock);
    },
  );

  test.each([
    [ChainId.EthMainnet, '0x6E9Ad40D9340B6115354b219eB77e438B9F48D60'],
    [ChainId.BaseMainnet, '0xb693602B277174b5D5808395820885d4C5Ae75FB'],
    [ChainId.ArbitrumMainnet, '0xe9c4452E0714e59bdDC0474fF81794187c21c898'],
    [ChainId.OptimismMainnet, '0xf5Ca1102fd22114880A1aF3f4232965202deb69a'],
    [ChainId.PolygonMainnet, '0x91F08A83ED2797a7b13a9bDb3Ad78E736f9e2B01'],
    [ChainId.WorldChainMainnet, '0xfcef5D65AE34ae92eaDa71CA090cbe9b43c2eef5'],
    [ChainId.Unichain, '0x96FD2f50C35138ff015bF49532Df5326f90B8aD4'],
    [ChainId.HyperliquidMainnet, '0x4F25D704efe0057480432a63Ec64d0A5E20349B1'],
    [ChainId.KatanaMainnet, '0x8Bb6290212479Bca00247D63bdDD709dfE34FadA'],
    [ChainId.MonadMainnet, '0x511E19598b77bc24cC6cD287d0E8E2Dc9b6011D2'],
    [ChainId.TempoMainnet, '0xC5fca573ebC999303Eeab7BAFBfA337f96895851'],
    [ChainId.RobinhoodMainnet, '0x5Af16646729D2b652D3A399F1b94a286C6C6FB0D'],
    [ChainId.ArcMainnet, '0xEF1b00d3b8878335d647fe7E687783E6Fd0f2127'],
    [ChainId.XLayerMainnet, '0x10d901550589B1aF4F46d8f2332Ded50e6f7aD5d'],
  ] as const)(
    'behavior: exposes the deployed ZeroExLeverageBundlesV1 on chain %s',
    (...[chainId, address]) => {
      expect(getChainAddress(chainId, 'bundles.zeroExLeverageBundlesV1')).toBe(address);
    },
  );

  test.each([
    [ChainId.EthMainnet, '0x02912516d49dE997db75B9D7858faAE59209650B'],
    [ChainId.BaseMainnet, '0x2B08A911f48dE25A7e305D910Afb5597aBE8ea7B'],
    [ChainId.ArbitrumMainnet, '0x5afAb0B2414E30c92a708234ea1b383Ce6317ED5'],
    [ChainId.OptimismMainnet, '0x112088363eE4CcF3F37EaBD98FDDeEd98F0Be485'],
    [ChainId.PolygonMainnet, '0x386ABE0188b7FADA897cE4dF9d72E8F57915B103'],
    [ChainId.WorldChainMainnet, '0x768BBD5F6c22b2498cC9C19832d3AEE08240755a'],
    [ChainId.Unichain, '0x40755e3e2513D71cB79DC3Eeefd8Eb848d9cd899'],
    [ChainId.HyperliquidMainnet, '0xB5173417e28482c61C14A4C2e217b158fF0db666'],
    [ChainId.KatanaMainnet, '0x2464F4d0a4481732e7cC90ADD5abF986A48A06Dd'],
    [ChainId.MonadMainnet, '0xcDDc5311A7ccDb2A7Bf97299149bE1D687F3C76e'],
    [ChainId.StableMainnet, '0x2b910f5368e4939A2906ADa85c21fc0e51C4A861'],
    [ChainId.TempoMainnet, '0xe8aA1d8f1Cb111B7f52957D662Ee310D6d2Ee9B9'],
    [ChainId.RobinhoodMainnet, '0xcC108538f36242D6E0d6B9255f6D9Ccd137D70Fe'],
    [ChainId.ArcMainnet, '0x76c1dEefAe48523E14903085081Bda2999450b68'],
    [ChainId.XLayerMainnet, '0xB9c332379D8Fba06b55e7ecF446E03a3365be8FE'],
  ] as const)('behavior: exposes VaultBundlesV1 on chain %s', (...[chainId, address]) => {
    expect(getChainAddress(chainId, 'bundles.vaultBundlesV1')).toBe(address);
  });

  test.each([
    [ChainId.EthMainnet, '0x38B0C12AB81976e9417D4ebfe2A34DB6DF22e6AD'],
    [ChainId.BaseMainnet, '0x4D28D900e381eCE4B351302f1Abe588496793A2b'],
    [ChainId.ArbitrumMainnet, '0x30a388A64b99192702a83D2CA9B95D79702afbf2'],
    [ChainId.OptimismMainnet, '0x317ca3534f8Cf92Accb4b4366F48017E596bc34a'],
    [ChainId.PolygonMainnet, '0x93a1B342f3DF2c2bb5D0d8D5AF819450fFA4bE78'],
    [ChainId.WorldChainMainnet, '0xEd44094c917D891D68f46E8cc2fd50D790707a65'],
    [ChainId.Unichain, '0x2c4331BC5EC245da744F35832C8797456cFC8045'],
    [ChainId.HyperliquidMainnet, '0x84849171E1783630E1C4253b9C9d4b4208b0D86A'],
    [ChainId.KatanaMainnet, '0xCA52e5B901D9939013Fa8744dCbDeE0B6BdD5B39'],
    [ChainId.MonadMainnet, '0x9C76E91bf08E712a713e3baB2F5AE01f6ec8845A'],
    [ChainId.StableMainnet, '0xFB606389166c04828D6Dba36F77871489673CeA0'],
    [ChainId.TempoMainnet, '0xAE863452f44ADD237739A85eb6BB1989E2368362'],
    [ChainId.RobinhoodMainnet, '0x53A1eB6589861F686af7c531211E35Aefe30210f'],
    [ChainId.ArcMainnet, '0x3c4BaE2a2Ef708ddaAE40A0b66623afE44eF4A7F'],
    [ChainId.XLayerMainnet, '0xF27e384A863aE4Ce9215D387C0d5dA28936590be'],
  ] as const)('behavior: exposes BlueBundlesV1 on chain %s', (...[chainId, address]) => {
    expect(getChainAddress(chainId, 'bundles.blueBundlesV1')).toBe(address);
  });

  test.each([
    [ChainId.EthMainnet, '0x6910E21c20a09BB3a2026a24585aF1E63d769fe6', 25_897_717n],
    [ChainId.BaseMainnet, '0x7bfA8207B818cc0e23a7aBdCBe56572fAbCa831F', 50_830_304n],
    [ChainId.PolygonMainnet, '0x6F69a9e69b3c047BCbBBe212c98643e7815B5C5D', 97_833_750n],
    [ChainId.ArbitrumMainnet, '0xc7635D06A472c8833913e2E1471d5435Bb8e5981', 523_873_703n],
    [ChainId.OptimismMainnet, '0xb75397EBf57449b2792267b45487C9f184b9af2e', 159_929_379n],
    [ChainId.WorldChainMainnet, '0x937322385cdeB21D3308e8F2565AB72bd2E6c1F4', 38_061_609n],
    [ChainId.TempoMainnet, '0x9b28416022e883BCaf8DFb967e0DE345F444658c', 42_413_263n],
    [ChainId.ArcMainnet, '0x405711971ef6Be74114778CEfba9a2F2e4648f3d', 20_322_491n],
    [ChainId.RobinhoodMainnet, '0x1D0A555d4fd62BbBEeA9A441aa3D8FD7D4B42878', 65_397_441n],
    [ChainId.Unichain, '0xE0D4fb1215874dCD94102CcFCC9FFE7E204fe094', 64_710_484n],
    [ChainId.KatanaMainnet, '0x7E49B209e6259591550D96734f13f665860bb36a', 48_715_552n],
    [ChainId.MonadMainnet, '0xba310c5A7a53Ba003157c259B38EB47697e4217f', 124_782_073n],
    [ChainId.StableMainnet, '0x6981b16d2582dd85B36169EeBD15eE5Fa07E679f', 47_973_029n],
    [ChainId.AlpenMainnet, '0x4f0df630DB402A49F5e4411B243f4A34C064059D', 1_649_888n],
  ] as const)(
    'behavior: exposes BlueFallbackRolling and its creation block on chain %s',
    (...[chainId, address, block]) => {
      expect(getChainAddress(chainId, 'blueFallbackRolling')).toBe(address);
      expect(deployments[chainId].blueFallbackRolling).toBe(block);
    },
  );

  test('behavior: registers BlueFallbackRolling only on chains with a Midnight deployment', () => {
    for (const [chainId, chainAddresses] of Object.entries(addressesRegistry) as [
      string,
      ChainAddresses,
    ][]) {
      if (chainAddresses.blueFallbackRolling === undefined) continue;
      expect(chainAddresses, `chain ${chainId}`).toHaveProperty('midnight');
    }
  });

  test.each([
    [ChainId.EthMainnet, 'midnight', '0x471686c42792F93528B000beF54bC10E3aa2045f', 25_798_183n],
    [
      ChainId.EthMainnet,
      'midnightBlueBuyCallbackFactory',
      '0x172d1FdC5f79bFe1ED46448f18541E591E5c93a7',
      25_798_272n,
    ],
    [
      ChainId.BaseMainnet,
      'midnightBlueBuyCallbackFactory',
      '0x7337f119Eca028bD39E0e543cEf71631D2333425',
      49_544_552n,
    ],
    [
      ChainId.EthMainnet,
      'midnightMempool',
      '0xde2d62449301a09A51EbF9326EA60d2e8BF4A8F7',
      25_798_183n,
    ],
    [
      ChainId.EthMainnet,
      'ecrecoverRatifier',
      '0xAC439c81CAA6ef4C7B7E8F0110F8CE63A4b6D43e',
      25_798_183n,
    ],
    [
      ChainId.EthMainnet,
      'ecrecoverAuthorizer',
      '0xfC3303119E46AF831CacdBDB6e1A04C9C369ffF7',
      25_798_183n,
    ],
    [
      ChainId.EthMainnet,
      'setterRatifier',
      '0xb72c416382c8A6399D0765CebfB032F040B00B3c',
      25_798_183n,
    ],
    [ChainId.ArcMainnet, 'midnight', '0x208786922BE56fDE2D1Fa60e6b9eC5D723e8d7b0', 20_320_779n],
    [
      ChainId.ArcMainnet,
      'midnightBlueBuyCallbackFactory',
      '0x9bD11e1EC7bf3520896F8e3e63d4B70f8d6d177E',
      20_322_111n,
    ],
    [
      ChainId.ArcMainnet,
      'midnightMempool',
      '0x26bded5Fb01373CE875dEa14E52799D04C839C1A',
      20_320_779n,
    ],
    [
      ChainId.ArcMainnet,
      'ecrecoverRatifier',
      '0xA3B53aDe6668b6ceC03a9E56a993B47034F43715',
      20_320_779n,
    ],
    [
      ChainId.ArcMainnet,
      'ecrecoverAuthorizer',
      '0xe1dccAdc10c35AE9e2207059B233fE5c634CF20f',
      20_320_779n,
    ],
    [
      ChainId.ArcMainnet,
      'setterRatifier',
      '0x3915156EBFC246Ee9aC3236af561546B7D9D924c',
      20_320_779n,
    ],
    [
      ChainId.RobinhoodMainnet,
      'midnight',
      '0x6120765Ba5336150BbdDdD0Cd9108B5bFD369632',
      65_366_296n,
    ],
    [
      ChainId.RobinhoodMainnet,
      'midnightBlueBuyCallbackFactory',
      '0x53cbCd884CABA07762c72F43283D3fa72de42D4f',
      65_391_242n,
    ],
    [
      ChainId.RobinhoodMainnet,
      'midnightMempool',
      '0xcEF685D4796FA80F71a97e803D2c0b6719F1b4E2',
      65_366_296n,
    ],
    [
      ChainId.RobinhoodMainnet,
      'ecrecoverRatifier',
      '0x90B800999e4ACd1bD20283BD450bBd2e06D91F7C',
      65_366_296n,
    ],
    [
      ChainId.RobinhoodMainnet,
      'ecrecoverAuthorizer',
      '0x75FCdD113fe33a8bEd3CD3C35955DE094Bd2bdf8',
      65_366_296n,
    ],
    [
      ChainId.RobinhoodMainnet,
      'setterRatifier',
      '0x708d6Bf6F847202a0755bb5636bE663B174242ea',
      65_366_296n,
    ],
    [
      ChainId.EthMainnet,
      'priceRatifierV1',
      '0x5A7CbC4458344fd11E1ED81D7834082a1138f975',
      26_046_045n,
    ],
    [
      ChainId.EthMainnet,
      'rateRatifierV1',
      '0x14A4cd3D7a28d90D37fd0917EDeaa496E5931095',
      26_046_045n,
    ],
    [
      ChainId.BaseMainnet,
      'priceRatifierV1',
      '0x08a0e69772315652165921D722B3caAea4C326e6',
      51_724_088n,
    ],
    [
      ChainId.BaseMainnet,
      'rateRatifierV1',
      '0x3B2FbA901C88f026BF50A12c8B28484Cd81F9526',
      51_724_088n,
    ],
    [
      ChainId.ArcMainnet,
      'priceRatifierV1',
      '0x55163660Ff35955712339d465dc6D9D583dA8ac2',
      22_490_623n,
    ],
    [
      ChainId.ArcMainnet,
      'rateRatifierV1',
      '0x9b11e691E79d6978c78BF8de8B898CDeb89bEADf',
      22_490_623n,
    ],
    [
      ChainId.RobinhoodMainnet,
      'priceRatifierV1',
      '0xF65E0be166AAF2F8993e617189beFB452bf38DB1',
      71_228_891n,
    ],
    [
      ChainId.RobinhoodMainnet,
      'rateRatifierV1',
      '0xDd0588d7D3Aaa76a33A7d054B0b107eB3bCD3F11',
      71_228_891n,
    ],
    [ChainId.TempoMainnet, 'midnight', '0x31Ff800b0FA4AA42071d4ae9D0392e84f256D83D', 42_413_205n],
    [
      ChainId.TempoMainnet,
      'midnightBlueBuyCallbackFactory',
      '0x0b92694fA046303dB9371FD0A5722e0f3dC2C323',
      42_413_255n,
    ],
    [
      ChainId.TempoMainnet,
      'midnightMempool',
      '0x947F74a8809a45edc03B6101bD40ACdFBE97553a',
      42_413_247n,
    ],
    [
      ChainId.TempoMainnet,
      'ecrecoverAuthorizer',
      '0xD05f2BdEd597053bdAfe14f75365eCA4bb2f9f3D',
      42_413_214n,
    ],
    [
      ChainId.TempoMainnet,
      'priceRatifierV1',
      '0xBea71461665fe20f74d1265f3B82707407dEb6A8',
      42_413_230n,
    ],
    [
      ChainId.TempoMainnet,
      'rateRatifierV1',
      '0x1eAC83708c7413a697F686bcAF7B5aa2D13eA61f',
      42_413_221n,
    ],
    [
      ChainId.ScrollMainnet,
      'vaultV2Factory',
      '0x474cdCF6B3be2eb770065b88d2F7c57A9BC609E0',
      28_647_107n,
    ],
    [
      ChainId.ScrollMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0x3199Ddb2aA394B175a814EB79BB654822Ee1100F',
      28_647_179n,
    ],
    [
      ChainId.ScrollMainnet,
      'registryList',
      '0x0ED73cc76a0ebd7C5a6a95397718D8F1dCC219b1',
      28_647_179n,
    ],
    [
      ChainId.FraxtalMainnet,
      'vaultV2Factory',
      '0x711bCE12269a3a496eFaABB8B9AD5A4485E08A24',
      31_182_482n,
    ],
    [
      ChainId.FraxtalMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0xa036C78AE8e162feD4db4abbD41f79995F28bC4b',
      31_182_547n,
    ],
    [
      ChainId.FraxtalMainnet,
      'registryList',
      '0x50d4e8af118db0D5b301B18Ef37435F987Fe2D2B',
      31_182_547n,
    ],
    [
      ChainId.InkMainnet,
      'vaultV2Factory',
      '0x35587F8d98eA305FB762934a63F3c1564037F9C7',
      35_682_429n,
    ],
    [
      ChainId.InkMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0x92A070b2b4Af436ba4a168451fb360e45b849355',
      35_682_573n,
    ],
    [ChainId.InkMainnet, 'registryList', '0xe7D687a017B549fe723E78a6Bc1206216C701821', 35_682_573n],
    [
      ChainId.SonicMainnet,
      'vaultV2Factory',
      '0xc8BE2FD6f65FB3ce25Dd6a50F21A9245B9E399d7',
      60_993_716n,
    ],
    [
      ChainId.SonicMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0xc49224e28992E693aFaa778a6F54c329E5Ac9704',
      60_993_824n,
    ],
    [
      ChainId.SonicMainnet,
      'registryList',
      '0x1fbF65D5C905ac9144afbB2f410F4e12F69edF5D',
      60_993_824n,
    ],
    [
      ChainId.HemiMainnet,
      'vaultV2Factory',
      '0x3c75C433e7902193497617EaFCc8385A3D031836',
      3_609_553n,
    ],
    [
      ChainId.HemiMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0x0d9E428075b8A691e12237984b8284E40ab9363A',
      3_609_563n,
    ],
    [ChainId.HemiMainnet, 'registryList', '0xbd30B731C881149e2BA23C7fd375D5608208Ecb3', 3_609_563n],
    [
      ChainId.ModeMainnet,
      'vaultV2Factory',
      '0x68DCEA6df0f07385946AA0cDA2648c27a050e26e',
      34_507_011n,
    ],
    [
      ChainId.ModeMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0x97CF0f15bf580838900161F2a4D7CE9BC88E8d5D',
      34_507_081n,
    ],
    [
      ChainId.ModeMainnet,
      'registryList',
      '0x8dBDae88260aAE80f195c0CBFBa5b0917E8B3296',
      34_507_081n,
    ],
    [
      ChainId.TacMainnet,
      'vaultV2Factory',
      '0x0437C5B0CF1edFb8309613E4fEBE2a512D9a735d',
      13_304_185n,
    ],
    [
      ChainId.TacMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0xabA00365C6284548F90480993fc46dbB7775FB96',
      13_304_411n,
    ],
    [ChainId.TacMainnet, 'registryList', '0x784125737238e058B646FDB502F5B6d940713B95', 13_304_411n],
    [
      ChainId.SoneiumMainnet,
      'vaultV2Factory',
      '0x783b4853Da42DBA4A86eFa4b94ABd48100c6D982',
      18_023_802n,
    ],
    [
      ChainId.SoneiumMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0xd25Ae31a2480DF33b7E5F8CfEE4229248309d519',
      18_023_868n,
    ],
    [
      ChainId.SoneiumMainnet,
      'registryList',
      '0x01eD6405cDf9784022c5466eA1091c78f46B829f',
      18_023_868n,
    ],
    [
      ChainId.LiskMainnet,
      'vaultV2Factory',
      '0x8DB1483C64384FA8581D6e6e82C6F44812090c2d',
      27_226_961n,
    ],
    [
      ChainId.LiskMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0x382d00918B744Bd91B906f38CAe54e67649E770C',
      27_227_042n,
    ],
    [
      ChainId.LiskMainnet,
      'registryList',
      '0x3f4A754Af683a1b9AD7E20608630bED3B459d230',
      27_227_042n,
    ],
    [
      ChainId.EtherlinkMainnet,
      'vaultV2Factory',
      '0xDa4C5e0f8830002750f788eA729891B4B38EC1c2',
      37_474_154n,
    ],
    [
      ChainId.EtherlinkMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0x588737013F0302a2fa82Dc03DA06126a81B8be45',
      37_474_326n,
    ],
    [
      ChainId.EtherlinkMainnet,
      'registryList',
      '0xEe583Ac409a12cc6BD97DD5ca6d2c0ecC8fA86FF',
      37_474_326n,
    ],
    [
      ChainId.AbstractMainnet,
      'vaultV2Factory',
      '0xecCd168c7d8e40f7166Fe226B4cf2cA3Db7A9754',
      36_244_191n,
    ],
    [
      ChainId.AbstractMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0xAA2D848d759d872A45e5658B55B02e589101D9C0',
      36_244_462n,
    ],
    [
      ChainId.AbstractMainnet,
      'registryList',
      '0x906A0E39C8329b73011d033A3441d2f013013a1A',
      36_244_462n,
    ],
    [
      ChainId.CeloMainnet,
      'vaultV2Factory',
      '0xB237fdB403992f4AAe0963F5304799242035E22d',
      57_278_683n,
    ],
    [
      ChainId.CeloMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0x8F5C08671A3986b2B0261FF78f5c2F291208BceC',
      57_278_849n,
    ],
    [
      ChainId.CeloMainnet,
      'registryList',
      '0x448Babad091267362fe83588838Ed7b192C1dc5A',
      57_278_849n,
    ],
    [
      ChainId.BscMainnet,
      'vaultV2Factory',
      '0x29955201601630f686beAF47b0B03be7b86d160F',
      76_966_373n,
    ],
    [
      ChainId.BscMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0x18c1b03ac8007224FE86442a91fEE3135ba767CD',
      76_966_750n,
    ],
    [ChainId.BscMainnet, 'registryList', '0x705A9Df14b294E6d4E673520369f289bd48C4cCB', 76_966_750n],
    [
      ChainId.BitlayerMainnet,
      'vaultV2Factory',
      '0x20d7eAd4830b53fB29bb4C4e8a80FD5F1f7d7F2c',
      19_109_598n,
    ],
    [
      ChainId.BitlayerMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0x626f8ea9b3B70C03F8cf9a29eFBb9F3b093d1599',
      19_109_904n,
    ],
    [
      ChainId.BitlayerMainnet,
      'registryList',
      '0x9d3ce545ffC4d00e372B9733343f001085b045D2',
      19_109_904n,
    ],
    [
      ChainId.SeiMainnet,
      'vaultV2Factory',
      '0x30f5b078C80bD06fEdc3B40b4a4441a96Dd9cf22',
      197_444_083n,
    ],
    [
      ChainId.SeiMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0xbADd49F7db90f65fF5822681AA6B8548E8356a1D',
      197_444_447n,
    ],
    [
      ChainId.SeiMainnet,
      'registryList',
      '0x26abEaee65A878E9Fe8F99fEb31aec62fbA2624E',
      197_444_447n,
    ],
    [
      ChainId.ZeroGMainnet,
      'vaultV2Factory',
      '0x9c7E1f6fc953aED9C273D8D7B17A654e70721E80',
      7_527_933n,
    ],
    [
      ChainId.ZeroGMainnet,
      'morphoMarketV1AdapterFactory',
      '0xb76A46cC0c4E8B25Df7Df278371b3D78d95D0b2b',
      7_527_933n,
    ],
    [
      ChainId.ZeroGMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0x2614BAEA6aE12117565668720aD92ca0149aBA03',
      16_385_508n,
    ],
    [
      ChainId.ZeroGMainnet,
      'morphoVaultV1AdapterFactory',
      '0x42a147a5af2A699b323168508A039e54f5078092',
      7_527_933n,
    ],
    [
      ChainId.ZeroGMainnet,
      'registryList',
      '0x9749cF858Ef950Eea7fA16a35f8C8817ca65066c',
      7_528_068n,
    ],
    [
      ChainId.LineaMainnet,
      'morphoMarketV1AdapterV2Factory',
      '0xcAB7C66F7191Ad3Ef1e7fEeb67F3137BC975F8cE',
      26_530_057n,
    ],
    [
      ChainId.ArcMainnet,
      'morphoVaultV1AdapterFactory',
      '0x77788033B22CEaB8D51Ec8F9dFD4a40E54F380B0',
      5_314_109n,
    ],
    [ChainId.MonadMainnet, 'permit2', '0x000000000022D473030F116dDEE9F6B43aC78BA3', 0n],
    [ChainId.StableMainnet, 'permit2', '0x000000000022D473030F116dDEE9F6B43aC78BA3', 0n],
  ] as const)(
    'behavior: matches the deployments registry for %i %s',
    (...[chainId, label, address, deploymentBlock]) => {
      expect(getChainAddress(chainId, label)).toBe(address);
      const path = label.split('.');
      let deployment: unknown = deployments[chainId];
      for (const key of path) {
        deployment = (deployment as Record<string, unknown>)[key];
      }
      expect(deployment).toBe(deploymentBlock);
    },
  );

  test('behavior: exposes Midnight entries through the unified registry', () => {
    const chainId = 31_337_002;
    const chainAddresses = createChainAddresses();

    registerCustomAddresses({
      addresses: {
        [chainId]: chainAddresses,
      },
    });

    expect(getChainAddress(chainId, 'midnight')).toBe(chainAddresses.midnight);
    expect(addressesRegistry[chainId]).toMatchObject(chainAddresses);
    expect(addresses[chainId]).toMatchObject(chainAddresses);
  });

  test('behavior: copies registered entries', () => {
    const chainId = 31_337_003;
    const chainAddresses = createChainAddresses();
    const registeredMidnight = chainAddresses.midnight;

    registerCustomAddresses({
      addresses: {
        [chainId]: chainAddresses,
      },
    });

    Object.assign(chainAddresses, { midnight: randomAddress() });

    expect(getChainAddress(chainId, 'midnight')).toBe(registeredMidnight);
  });

  test.each([
    {
      chainId: ChainId.MorphMainnet,
      blue: '0xAd10d07901Dc3195c3cb5e78E061F4EA8D9B4905',
      wNative: '0x5300000000000000000000000000000000000011',
      blueDeployment: 23_180_020n,
      wNativeDeployment: 0n,
    },
    {
      chainId: ChainId.MegaEthMainnet,
      blue: '0x18120312A7cf44DcfEc6dCe5632a431579ED9100',
      wNative: '0x4200000000000000000000000000000000000006',
      blueDeployment: 16_408_957n,
      wNativeDeployment: 0n,
    },
    {
      chainId: ChainId.RobinhoodMainnet,
      blue: '0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010',
      wNative: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
      blueDeployment: 286n,
      wNativeDeployment: 2n,
    },
    {
      chainId: ChainId.XLayerMainnet,
      blue: '0xeb00C490E888286357dC5B0a35D37D9260D11Ab5',
      wNative: '0xe538905cf8410324e03A5A23C1c177a474D59b2b',
      blueDeployment: 73_110_254n,
      wNativeDeployment: 40_894n,
    },
  ])(
    'behavior: exposes era-2 addresses for chain $chainId',
    ({ chainId, blue, wNative, blueDeployment, wNativeDeployment }) => {
      expect(addressesRegistry[chainId]).toMatchObject({
        blue,
        wNative,
      });
      expect(deployments[chainId]).toMatchObject({
        blue: blueDeployment,
        wNative: wNativeDeployment,
      });
      expect(getUnwrappedToken(wNative as `0x${string}`, chainId)).toBe(NATIVE_ADDRESS);
    },
  );

  test('behavior: exposes Robinhood deployment blocks', () => {
    expect(deployments[ChainId.RobinhoodMainnet]).toMatchObject({
      blue: 286n,
      permit2: 0n,
      adaptiveCurveIrm: 286n,
      vaultV2Factory: 288n,
      morphoMarketV1AdapterV2Factory: 289n,
      morphoVaultV1AdapterFactory: 58_781n,
      registryList: 289n,
      chainlinkOracleFactory: 287n,
      preLiquidationFactory: 287n,
      wNative: 2n,
    });
  });

  test('behavior: exposes X Layer deployment blocks', () => {
    expect(deployments[ChainId.XLayerMainnet]).toMatchObject({
      blue: 73_110_254n,
      permit2: 2_728_569n,
      bundles: {
        vaultExitBundlesV1: 73_110_399n,
        vaultBundlesV1: 73_110_393n,
        blueBundlesV1: 73_110_406n,
      },
      adaptiveCurveIrm: 73_110_254n,
      vaultV2Factory: 73_110_352n,
      morphoMarketV1AdapterV2Factory: 73_110_361n,
      morphoVaultV1AdapterFactory: 73_110_379n,
      registryList: 73_110_374n,
      chainlinkOracleFactory: 73_110_334n,
      wNative: 40_894n,
    });
  });

  test('behavior: registers Blue and Midnight addresses alongside each other', () => {
    const chainId = 31_337_004;
    const blueAddresses = addressesRegistry[ChainId.XLayerMainnet];
    const chainAddresses = {
      ...createMidnightAddresses(),
      permit2: blueAddresses.permit2,
    };

    registerCustomAddresses({
      addresses: {
        [chainId]: {
          ...blueAddresses,
          ...chainAddresses,
        },
      },
    });

    expect(addressesRegistry[chainId]).toMatchObject(blueAddresses);
    expect(addressesRegistry[chainId]).toMatchObject(chainAddresses);
  });
});

describe('deployments', () => {
  test('default', () => {
    expect('midnight' in deployments[ChainId.EthMainnet]).toBe(true);
  });

  test('behavior: registers Blue and Midnight deployments alongside each other', () => {
    const chainId = 31_337_102;
    const xLayerDeployments = deployments[ChainId.XLayerMainnet];
    const chainDeployments = {
      ...createMidnightDeployments(),
      permit2: xLayerDeployments.permit2,
    };

    registerCustomAddresses({
      deployments: {
        [chainId]: {
          ...xLayerDeployments,
          ...chainDeployments,
        },
      },
    });

    expect(deployments[chainId]).toMatchObject(xLayerDeployments);
    expect(deployments[chainId]).toMatchObject(chainDeployments);
  });
});

describe('registerCustomAddresses', () => {
  test('default', () => {
    const chainId = 31_337_005;
    const chainAddresses = createChainAddresses();

    registerCustomAddresses({
      addresses: {
        [chainId]: chainAddresses,
      },
    });

    expect(addressesRegistry[chainId]).toMatchObject(chainAddresses);
  });

  test('behavior: accepts repeated registration of the same value', () => {
    const chainId = 31_337_006;
    const chainAddresses = createChainAddresses();

    registerCustomAddresses({
      addresses: {
        [chainId]: chainAddresses,
      },
    });

    expect(() =>
      registerCustomAddresses({
        addresses: {
          [chainId]: chainAddresses,
        },
      }),
    ).not.toThrow();

    expect(getChainAddress(chainId, 'midnight')).toBe(chainAddresses.midnight);
  });

  test('behavior: accepts repeated registration of the same address with different casing', () => {
    const chainId = 31_337_007;
    const chainAddresses = createChainAddresses();
    const lowercasedMidnight =
      chainAddresses.midnight.toLowerCase() as typeof chainAddresses.midnight;
    const lowercasedChainAddresses = {
      ...chainAddresses,
      midnight: lowercasedMidnight,
    };

    registerCustomAddresses({
      addresses: {
        [chainId]: chainAddresses,
      },
    });

    expect(() =>
      registerCustomAddresses({
        addresses: {
          [chainId]: lowercasedChainAddresses,
        },
      }),
    ).not.toThrow();
  });

  test('behavior: accepts optional Midnight address entries', () => {
    const chainId = 31_337_008;
    const chainAddresses = {
      ...createBlueAddresses(),
      midnight: randomAddress(),
    };

    registerCustomAddresses({
      addresses: {
        [chainId]: chainAddresses,
      },
    });

    expect(getChainAddress(chainId, 'midnight')).toBe(chainAddresses.midnight);
    expect(() => getChainAddress(chainId, 'midnightBundlesV2')).toThrow(UnknownAddressError);
  });

  test('error: RegistryValueAlreadyRegisteredError for addresses', () => {
    const chainId = 31_337_009;
    const chainAddresses = createChainAddresses();
    const conflictingChainAddresses = {
      ...chainAddresses,
      midnight: randomAddress(),
    };

    registerCustomAddresses({
      addresses: {
        [chainId]: chainAddresses,
      },
    });

    expect(() =>
      registerCustomAddresses({
        addresses: {
          [chainId]: conflictingChainAddresses,
        },
      }),
    ).toThrow(RegistryValueAlreadyRegisteredError);

    expect(getChainAddress(chainId, 'midnight')).toBe(chainAddresses.midnight);
  });

  test('behavior: unwrapped token lookup and registration are case-insensitive', () => {
    const chainId = 31_337_107;
    const wrappedToken = '0xCA5d8F8a8d49439357d3CF46Ca2e720702F132b8';
    const unwrappedToken = randomAddress();
    const lowercasedWrappedToken = wrappedToken.toLowerCase() as `0x${string}`;

    registerCustomAddresses({
      unwrappedTokens: {
        [chainId]: { [wrappedToken]: unwrappedToken },
      },
    });

    expect(getUnwrappedToken(lowercasedWrappedToken, chainId)).toBe(unwrappedToken);

    expect(() =>
      registerCustomAddresses({
        unwrappedTokens: {
          [chainId]: { [lowercasedWrappedToken]: unwrappedToken },
        },
      }),
    ).not.toThrow();
    expect(Object.keys(unwrappedTokensMapping[chainId] ?? {})).toEqual([wrappedToken]);

    expect(() =>
      registerCustomAddresses({
        unwrappedTokens: {
          [chainId]: {
            [lowercasedWrappedToken]: unwrappedToken.toLowerCase() as `0x${string}`,
          },
        },
      }),
    ).not.toThrow();
    expect(unwrappedTokensMapping[chainId]?.[wrappedToken]).toBe(unwrappedToken);

    expect(() =>
      registerCustomAddresses({
        unwrappedTokens: {
          [chainId]: { [lowercasedWrappedToken]: randomAddress() },
        },
      }),
    ).toThrow(RegistryValueAlreadyRegisteredError);
    expect(getUnwrappedToken(wrappedToken, chainId)).toBe(unwrappedToken);
  });

  test('behavior: casing variants of one wrapped token inside a single registration', () => {
    const wrappedToken = '0xCA5d8F8a8d49439357d3CF46Ca2e720702F132b8';
    const lowercased = wrappedToken.toLowerCase() as `0x${string}`;
    const unwrappedToken = randomAddress();
    const otherToken = randomAddress();

    for (const [first, second] of [
      [wrappedToken, lowercased],
      [lowercased, wrappedToken],
    ] as const) {
      const chainId = 31_337_200 + (first === wrappedToken ? 0 : 1);

      expect(() =>
        registerCustomAddresses({
          unwrappedTokens: {
            [chainId]: { [first]: unwrappedToken, [second]: unwrappedToken },
          },
        }),
      ).not.toThrow();
      expect(Object.keys(unwrappedTokensMapping[chainId] ?? {})).toEqual([wrappedToken]);
      expect(getUnwrappedToken(second, chainId)).toBe(unwrappedToken);

      expect(() =>
        registerCustomAddresses({
          unwrappedTokens: {
            [chainId + 10]: { [first]: unwrappedToken, [second]: otherToken },
          },
        }),
      ).toThrow(RegistryValueAlreadyRegisteredError);
      expect(unwrappedTokensMapping[chainId + 10]).toBeUndefined();
    }
  });

  test('error: IncompleteChainRegistryError for custom-chain addresses', () => {
    const chainId = 31_337_012;
    const partialAddresses = createMidnightAddresses() as ChainAddresses;

    let error: unknown;

    try {
      registerCustomAddresses({
        addresses: {
          [chainId]: partialAddresses,
        },
      });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(IncompleteChainRegistryError);
    expect(error).toMatchObject({
      chainId,
      type: 'address',
    });
    expect(() => getChainAddress(chainId, 'midnight')).toThrow(UnsupportedChainIdError);
  });

  test('behavior: accepts custom Midnight deployment entries', () => {
    const chainId = 31_337_103;
    const chainDeployments = createChainDeployments();

    registerCustomAddresses({
      deployments: {
        [chainId]: chainDeployments,
      },
    });

    expect(deployments[chainId]?.midnight).toBe(chainDeployments.midnight);
  });

  test('behavior: exposes Base Midnight deployment blocks', () => {
    expect(deployments[ChainId.BaseMainnet]?.midnight).toBe(48286884n);
    expect(deployments[ChainId.BaseMainnet]?.midnightMempool).toBe(48286884n);
    expect(deployments[ChainId.BaseMainnet]?.ecrecoverRatifier).toBe(48286884n);
    expect(deployments[ChainId.BaseMainnet]?.ecrecoverAuthorizer).toBe(48286884n);
    expect(deployments[ChainId.BaseMainnet]?.setterRatifier).toBe(48286884n);
  });

  test('error: IncompleteChainRegistryError for custom-chain deployments', () => {
    const chainId = 31_337_107;
    const partialDeployments = createMidnightDeployments() as ChainDeployments;

    let error: unknown;

    try {
      registerCustomAddresses({
        deployments: {
          [chainId]: partialDeployments,
        },
      });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(IncompleteChainRegistryError);
    expect(error).toMatchObject({
      chainId,
      type: 'deployment',
    });
    expect(deployments[chainId]).toBeUndefined();
  });

  test('error: RegistryValueAlreadyRegisteredError for deployments', () => {
    const chainId = 31_337_104;
    const chainDeployments = createChainDeployments();
    const conflictingChainDeployments = {
      ...chainDeployments,
      midnight: chainDeployments.midnight + 1n,
    };

    registerCustomAddresses({
      deployments: {
        [chainId]: chainDeployments,
      },
    });

    expect(() =>
      registerCustomAddresses({
        deployments: {
          [chainId]: conflictingChainDeployments,
        },
      }),
    ).toThrow(RegistryValueAlreadyRegisteredError);

    expect(deployments[chainId]?.midnight).toBe(chainDeployments.midnight);
  });

  test('behavior: does not freeze caller-owned nested inputs', () => {
    const chainId = 31_337_106;
    const chainAddresses = createChainAddresses();
    const wrappedToken = randomAddress();
    const unwrappedToken = randomAddress();
    const unwrappedTokens = {
      [wrappedToken]: unwrappedToken,
    };

    registerCustomAddresses({
      addresses: {
        [chainId]: chainAddresses,
      },
      unwrappedTokens: {
        [chainId]: unwrappedTokens,
      },
    });

    expect(Object.isFrozen(chainAddresses)).toBe(false);
    expect(Object.isFrozen(unwrappedTokens)).toBe(false);

    expect(() => {
      unwrappedTokens[wrappedToken] = randomAddress();
    }).not.toThrow();

    expect(getUnwrappedToken(wrappedToken, chainId)).toBe(unwrappedToken);
  });

  test('behavior: leaves addresses unchanged when a deployment patch in the same call is rejected', () => {
    const chainId = 31_337_300;
    const chainAddresses = createChainAddresses();
    const chainDeployments = createChainDeployments();
    const preLiquidationFactory = randomAddress();

    registerCustomAddresses({
      addresses: {
        [chainId]: chainAddresses,
      },
      deployments: {
        [chainId]: chainDeployments,
      },
    });

    expect(blueDeployments[chainId]).toBe(deployments[chainId]);

    expect(() =>
      registerCustomAddresses({
        addresses: {
          [chainId]: { ...chainAddresses, preLiquidationFactory },
        },
        deployments: {
          [chainId]: {
            ...chainDeployments,
            midnight: chainDeployments.midnight + 1n,
          },
        },
      }),
    ).toThrow(RegistryValueAlreadyRegisteredError);

    expect(() => getChainAddress(chainId, 'preLiquidationFactory')).toThrow(UnknownAddressError);
    expect(addresses[chainId]?.preLiquidationFactory).toBeUndefined();
    expect(deployments[chainId]?.midnight).toBe(chainDeployments.midnight);
    expect(blueDeployments[chainId]).toBe(deployments[chainId]);
  });

  test('behavior: leaves addresses and deployments unchanged when an unwrappedTokens patch in the same call is rejected', () => {
    const chainId = 31_337_301;
    const chainAddresses = createChainAddresses();
    const chainDeployments = createChainDeployments();
    const preLiquidationFactory = randomAddress();
    const wrappedToken = randomAddress();
    const unwrappedToken = randomAddress();

    registerCustomAddresses({
      addresses: {
        [chainId]: chainAddresses,
      },
      deployments: {
        [chainId]: chainDeployments,
      },
      unwrappedTokens: {
        [chainId]: { [wrappedToken]: unwrappedToken },
      },
    });

    expect(blueDeployments[chainId]).toBe(deployments[chainId]);

    expect(() =>
      registerCustomAddresses({
        addresses: {
          [chainId]: { ...chainAddresses, preLiquidationFactory },
        },
        deployments: {
          [chainId]: { ...chainDeployments, wNative: 1n },
        },
        unwrappedTokens: {
          [chainId]: { [wrappedToken]: randomAddress() },
        },
      }),
    ).toThrow(RegistryValueAlreadyRegisteredError);

    expect(() => getChainAddress(chainId, 'preLiquidationFactory')).toThrow(UnknownAddressError);
    expect(addresses[chainId]?.preLiquidationFactory).toBeUndefined();
    expect(deployments[chainId]?.wNative).toBeUndefined();
    expect(blueDeployments[chainId]).toBe(deployments[chainId]);
    expect(getUnwrappedToken(wrappedToken, chainId)).toBe(unwrappedToken);
  });
});

describe('registerCustomAddresses EIP-55 canonicalisation', () => {
  test('behavior: stores lowercase custom addresses in checksum form', () => {
    const chainId = 31_337_302;
    const blue = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
    const adaptiveCurveIrm = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';

    registerCustomAddresses({
      addresses: {
        [chainId]: {
          ...createMidnightAddresses(),
          blue: blue.toLowerCase() as `0x${string}`,
          adaptiveCurveIrm: adaptiveCurveIrm.toLowerCase() as `0x${string}`,
        },
      },
    });

    expect(addressesRegistry[chainId]?.blue).toBe(blue);
    expect(addressesRegistry[chainId]?.adaptiveCurveIrm).toBe(adaptiveCurveIrm);
    expect(getChainAddress(chainId, 'blue')).toBe(blue);
  });

  test('behavior: accepts a lowercase alias of a registered address', () => {
    const chainId = 31_337_303;
    const chainAddresses = createChainAddresses();

    registerCustomAddresses({
      addresses: { [chainId]: chainAddresses },
    });

    expect(() =>
      registerCustomAddresses({
        addresses: {
          [chainId]: {
            ...chainAddresses,
            blue: chainAddresses.blue.toLowerCase() as `0x${string}`,
            adaptiveCurveIrm: chainAddresses.adaptiveCurveIrm.toLowerCase() as `0x${string}`,
          },
        },
      }),
    ).not.toThrow();
  });

  test('error: InvalidAddressError on malformed custom address leaves registry untouched', () => {
    const chainId = 31_337_304;

    expect(() =>
      registerCustomAddresses({
        addresses: {
          [chainId]: {
            ...createMidnightAddresses(),
            blue: '0x12' as `0x${string}`,
            adaptiveCurveIrm: randomAddress(),
          },
        },
      }),
    ).toThrow(InvalidAddressError);
    expect(addressesRegistry[chainId]).toBeUndefined();
  });

  test('error: InvalidAddressError on custom address without 0x prefix', () => {
    const chainId = 31_337_305;

    expect(() =>
      registerCustomAddresses({
        addresses: {
          [chainId]: {
            ...createMidnightAddresses(),
            blue: randomAddress().slice(2) as `0x${string}`,
            adaptiveCurveIrm: randomAddress(),
          },
        },
      }),
    ).toThrow(InvalidAddressError);
    expect(addressesRegistry[chainId]).toBeUndefined();
  });

  test('error: InvalidAddressError on mis-checksummed address leaves registry untouched', () => {
    const chainId = 31_337_306;
    const misChecksummed =
      `0x${'5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'.replace('A', 'a')}` as `0x${string}`;

    expect(() =>
      registerCustomAddresses({
        addresses: {
          [chainId]: {
            ...createMidnightAddresses(),
            blue: misChecksummed,
            adaptiveCurveIrm: randomAddress(),
          },
        },
      }),
    ).toThrow(InvalidAddressError);
    expect(addressesRegistry[chainId]).toBeUndefined();
  });

  test('behavior: stores lowercase unwrapped token entries in checksum form', () => {
    const chainId = 31_337_307;
    const wrapped = '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB';
    const unwrapped = '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb';

    registerCustomAddresses({
      unwrappedTokens: {
        [chainId]: {
          [wrapped.toLowerCase()]: unwrapped.toLowerCase(),
        } as Record<`0x${string}`, `0x${string}`>,
      },
    });

    expect(unwrappedTokensMapping[chainId]).toEqual({ [wrapped]: unwrapped });
    expect(getUnwrappedToken(wrapped, chainId)).toBe(unwrapped);
  });

  test('error: InvalidAddressError on malformed unwrapped token', () => {
    const chainId = 31_337_308;

    expect(() =>
      registerCustomAddresses({
        unwrappedTokens: {
          [chainId]: { '0x12': randomAddress() } as Record<`0x${string}`, `0x${string}`>,
        },
      }),
    ).toThrow(InvalidAddressError);
    expect(unwrappedTokensMapping[chainId]).toBeUndefined();
  });

  test('error: InvalidAddressError on mixed addresses/unwrappedTokens call leaves both registries untouched', () => {
    const chainId = 31_337_309;
    const misChecksummedKey =
      `0x${'5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'.replace('A', 'a')}` as `0x${string}`;

    expect(() =>
      registerCustomAddresses({
        addresses: {
          [chainId]: {
            ...createMidnightAddresses(),
            blue: randomAddress(),
            adaptiveCurveIrm: randomAddress(),
          },
        },
        unwrappedTokens: {
          [chainId]: { [misChecksummedKey]: randomAddress() },
        },
      }),
    ).toThrow(InvalidAddressError);
    expect(addressesRegistry[chainId]).toBeUndefined();
    expect(unwrappedTokensMapping[chainId]).toBeUndefined();
  });

  test('behavior: string deployment values are not treated as addresses', () => {
    const chainId = 31_337_310;

    expect(() =>
      registerCustomAddresses({
        deployments: {
          [chainId]: {
            blue: 1n,
            adaptiveCurveIrm: 2n,
            wNative: '0x12',
          } as unknown as ChainDeployments,
        },
      }),
    ).not.toThrow(InvalidAddressError);
  });

  test('behavior: nested bundle addresses are canonicalised', () => {
    const chainId = 31_337_311;
    const vaultExitBundlesV1 = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

    registerCustomAddresses({
      addresses: {
        [chainId]: {
          ...createMidnightAddresses(),
          blue: randomAddress(),
          adaptiveCurveIrm: randomAddress(),
          bundles: {
            vaultExitBundlesV1: vaultExitBundlesV1.toLowerCase() as `0x${string}`,
          },
        },
      },
    });

    expect(addressesRegistry[chainId]?.bundles?.vaultExitBundlesV1).toBe(vaultExitBundlesV1);
  });

  test('error: InvalidAddressError on mis-checksummed nested bundle address', () => {
    const chainId = 31_337_312;
    const misChecksummed =
      `0x${'5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'.replace('A', 'a')}` as `0x${string}`;

    expect(() =>
      registerCustomAddresses({
        addresses: {
          [chainId]: {
            ...createMidnightAddresses(),
            blue: randomAddress(),
            adaptiveCurveIrm: randomAddress(),
            bundles: { vaultExitBundlesV1: misChecksummed },
          },
        },
      }),
    ).toThrow(InvalidAddressError);
    expect(addressesRegistry[chainId]).toBeUndefined();
  });

  test('error: InvalidAddressError on malformed unwrapped token value', () => {
    const chainId = 31_337_313;

    expect(() =>
      registerCustomAddresses({
        unwrappedTokens: {
          [chainId]: { [randomAddress()]: '0x12' },
        },
      }),
    ).toThrow(InvalidAddressError);
    expect(unwrappedTokensMapping[chainId]).toBeUndefined();
  });

  test('error: InvalidAddressError on mis-checksummed unwrapped token value', () => {
    const chainId = 31_337_314;
    const misChecksummed =
      `0x${'D1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb'.replace('D', 'd')}` as `0x${string}`;

    expect(() =>
      registerCustomAddresses({
        unwrappedTokens: {
          [chainId]: { [randomAddress()]: misChecksummed },
        },
      }),
    ).toThrow(InvalidAddressError);
    expect(unwrappedTokensMapping[chainId]).toBeUndefined();
  });
});
