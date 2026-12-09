import {describe, expect, it} from 'vitest';

import {collectTotalAssets, selectFactoryVaults, toVaultCollections} from './kongVaults';

import type {TAddress} from '@builtbymom/web3/types';

function kongRow(overrides: {[key: string]: unknown} = {}): {[key: string]: unknown} {
	return {
		chainId: 1,
		address: '0x1Fc80CfCF5B345b904A0fB36d4222196Ed9eB8a5',
		name: 'Curve DOLA-sUSDe Factory yVault',
		symbol: 'yvCurve-DOLA-sUSDe-f',
		apiVersion: '0.4.6',
		decimals: 18,
		asset: {
			address: '0x744793B5110f6ca9cC7CDfe1CE16677c3Eb192ef',
			name: 'DOLA/sUSDe',
			symbol: 'DOLA-sUSDe',
			decimals: 18
		},
		tvl: 7_000_000,
		performance: {
			historical: {net: 0.025, weeklyNet: 0.019, monthlyNet: 0.025, inceptionNet: 0.115},
			estimated: {
				apr: 0.0297,
				apy: 0.0297,
				type: 'crv',
				components: {
					boost: 1.73,
					baseAPR: 0.008,
					poolAPY: 0.0124,
					boostedAPR: 0.019,
					rewardsAPR: null,
					rewardsAPY: 0.0052,
					keepVelo: null
				}
			}
		},
		fees: {managementFee: 0, performanceFee: 1000},
		category: 'Curve',
		type: 'Automated Yearn Vault',
		kind: 'Legacy',
		isRetired: false,
		isHidden: false,
		isBoosted: false,
		isHighlighted: false,
		riskLevel: null,
		migration: false,
		staking: {address: null, available: false},
		...overrides
	};
}

describe('toVaultCollections', (): void => {
	it('maps a Kong row into the yDaemon vault shape', (): void => {
		const {vaults} = toVaultCollections([kongRow()]);
		const vault = vaults['0x1Fc80CfCF5B345b904A0fB36d4222196Ed9eB8a5'];

		expect(vault).toBeDefined();
		expect(vault.type).toBe('Automated Yearn Vault');
		expect(vault.category).toBe('Curve');
		expect(vault.token.symbol).toBe('DOLA-sUSDe');
		expect(vault.tvl.tvl).toBe(7_000_000);
		expect(vault.tvl.totalAssets).toBe(0n);
		expect(vault.apr.fees.performance).toBe(0.1);
		expect(vault.apr.forwardAPR).toMatchObject({type: 'crv', netAPR: 0.0297});
		expect(vault.apr.forwardAPR.composite).toMatchObject({boost: 1.73, rewardsAPR: 0.0052});
		expect(vault.apr.extra.stakingRewardsAPR).toBe(0);
		expect(vault.staking.available).toBe(false);
	});

	it('leaves the forward APR empty when Kong has no estimate', (): void => {
		const {vaults} = toVaultCollections([kongRow({performance: {historical: {net: 0.4}}})]);
		const [vault] = Object.values(vaults);

		expect(vault.apr.forwardAPR).toMatchObject({type: '', netAPR: 0});
	});

	it('keeps staking addresses from Kong', (): void => {
		const stakingAddress = '0x28da6dE3e804bDdF0aD237CFA6048f2930D0b4Dc';
		const {vaults} = toVaultCollections([kongRow({staking: {address: stakingAddress, available: true}})]);

		expect(Object.values(vaults)[0].staking).toMatchObject({address: stakingAddress, available: true});
	});

	it('splits retired and hidden vaults out of the main list', (): void => {
		const retired = kongRow({address: '0x0000000000000000000000000000000000000001', isRetired: true});
		const hidden = kongRow({address: '0x0000000000000000000000000000000000000002', isHidden: true});
		const {vaults, vaultsRetired} = toVaultCollections([kongRow(), retired, hidden]);

		expect(Object.keys(vaults)).toEqual(['0x1Fc80CfCF5B345b904A0fB36d4222196Ed9eB8a5']);
		expect(Object.keys(vaultsRetired)).toEqual(['0x0000000000000000000000000000000000000001']);
	});

	it('skips malformed rows without dropping the rest of the list', (): void => {
		const missingAsset = kongRow({address: '0x0000000000000000000000000000000000000003', asset: null});
		const badAddress = kongRow({address: 'not-an-address'});
		const {vaults} = toVaultCollections([missingAsset, kongRow(), badAddress, null]);

		expect(Object.keys(vaults)).toEqual(['0x1Fc80CfCF5B345b904A0fB36d4222196Ed9eB8a5']);
	});

	it('orders the main list by TVL, ignoring outlier historical APRs', (): void => {
		const tinyOutlier = kongRow({
			address: '0x0000000000000000000000000000000000000004',
			tvl: 1_100,
			performance: {historical: {net: 71.4}}
		});
		const large = kongRow({address: '0x0000000000000000000000000000000000000005', tvl: 9_000_000});
		const {vaults} = toVaultCollections([tinyOutlier, kongRow(), large]);

		expect(Object.keys(vaults)).toEqual([
			'0x0000000000000000000000000000000000000005',
			'0x1Fc80CfCF5B345b904A0fB36d4222196Ed9eB8a5',
			'0x0000000000000000000000000000000000000004'
		]);
	});
});

describe('selectFactoryVaults', (): void => {
	const plainLabel = kongRow({address: '0x0000000000000000000000000000000000000011', type: 'Yearn Vault'});
	const autoLabel = kongRow({address: '0x0000000000000000000000000000000000000012', category: 'auto'});
	const notFromFactory = kongRow({address: '0x0000000000000000000000000000000000000013'});
	const {vaults} = toVaultCollections([plainLabel, autoLabel, notFromFactory]);

	it('keeps the vaults the factory deployed, whatever their Kong labels', (): void => {
		const deployed = [
			'0x0000000000000000000000000000000000000011',
			'0x0000000000000000000000000000000000000012'
		] as TAddress[];

		expect(Object.keys(selectFactoryVaults(vaults, deployed)).sort()).toEqual(deployed);
	});

	it('matches deployed addresses regardless of case', (): void => {
		const deployed = ['0x1fc80cfcf5b345b904a0fb36d4222196ed9eb8a5'] as TAddress[];
		const {vaults: dola} = toVaultCollections([kongRow()]);

		expect(Object.keys(selectFactoryVaults(dola, deployed))).toEqual([
			'0x1Fc80CfCF5B345b904A0fB36d4222196Ed9eB8a5'
		]);
	});

	it('falls back to Curve automated labels when the factory list is unavailable', (): void => {
		expect(Object.keys(selectFactoryVaults(vaults, undefined))).toEqual([
			'0x0000000000000000000000000000000000000013'
		]);
	});
});

describe('collectTotalAssets', (): void => {
	it('keeps successful reads, including zero, and leaves reverted reads out', (): void => {
		const addresses = [
			'0x1fc80cfcf5b345b904a0fb36d4222196ed9eb8a5',
			'0x0000000000000000000000000000000000000021',
			'0x0000000000000000000000000000000000000022'
		];
		const totalAssets = collectTotalAssets(addresses, [
			{status: 'success', result: 123n},
			{status: 'failure'},
			{status: 'success', result: 0n}
		]);

		expect(totalAssets).toEqual({
			'0x1Fc80CfCF5B345b904A0fB36d4222196Ed9eB8a5': 123n,
			'0x0000000000000000000000000000000000000022': 0n
		});
		expect('0x0000000000000000000000000000000000000021' in totalAssets).toBe(false);
	});
});
