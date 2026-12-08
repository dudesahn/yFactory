import {describe, expect, it} from 'vitest';
import {toAddress} from '@builtbymom/web3/utils';

import {
	filterCreatableGauges,
	getGaugeYield,
	toBaseAPYs,
	toEligibilityCandidates,
	toGaugeRewards,
	toMainnetPoolGauges
} from './curveGauges';

import type {TAddress} from '@builtbymom/web3/types';

const PYUSD_POOL = '0x625e92624bc2d88619accc1788365a69767f6200';
const PYUSD_GAUGE = '0xf69fb60b79e463384b40dbfdfb633ab5a863c9a2';

const poolGauge = {
	isPool: true,
	name: 'PYUSD+crvUSD (0x625E…6200)',
	gauge: PYUSD_GAUGE,
	swap: PYUSD_POOL,
	swap_token: PYUSD_POOL,
	gauge_controller: {get_gauge_weight: '16490918064998951002195200'},
	gaugeCrvApy: [0.5, 1.25],
	side_chain: false,
	is_killed: false,
	factory: true
};

// LlamaLend gauges have no `factory` flag, isPool false and a lending vault address.
const lendingGauge = {
	isPool: false,
	name: 'Lending: Borrow crvUSD (WETH collateral) (0x5AE2…0FEF)',
	gauge: '0x1cfabd1937e75e40fa06b650cb0c8cd233d65c20',
	lendingVaultAddress: '0x5AE28c9197a4a6570216fC7e53E7e0221D7A0FEF',
	side_chain: false,
	is_killed: false
};

// Some LlamaLend gauges do carry `factory`; they must still be excluded.
const lendingGaugeWithFactory = {...lendingGauge, factory: true, gauge: '0x4d2f44b0369f3c20c3d670d2c26b048985598450'};

describe('toMainnetPoolGauges', (): void => {
	it('keeps live mainnet pool gauges and strips the address from the name', (): void => {
		const gauges = toMainnetPoolGauges({data: {pool: poolGauge}});

		expect(gauges).toHaveLength(1);
		expect(gauges[0].name).toBe('PYUSD+crvUSD ');
	});

	it('excludes LlamaLend, killed and side-chain gauges', (): void => {
		const gauges = toMainnetPoolGauges({
			data: {
				pool: poolGauge,
				lending: lendingGauge,
				lendingWithFactory: lendingGaugeWithFactory,
				killed: {...poolGauge, gauge: '0x0000000000000000000000000000000000000001', is_killed: true},
				sideChain: {...poolGauge, gauge: '0x0000000000000000000000000000000000000002', side_chain: true}
			}
		});

		expect(gauges.map(gauge => gauge.gauge.toLowerCase())).toEqual([PYUSD_GAUGE]);
	});

	it('skips a malformed gauge without dropping the others', (): void => {
		const gauges = toMainnetPoolGauges({data: {broken: {name: 42}, pool: poolGauge}});

		expect(gauges).toHaveLength(1);
	});

	it('returns nothing for an unexpected response', (): void => {
		expect(toMainnetPoolGauges(null)).toEqual([]);
	});
});

describe('gauge yield', (): void => {
	const baseAPYs = toBaseAPYs({
		data: {
			baseApys: [
				{address: '0x625E92624Bc2D88619ACCc1788365A69767f6200', latestWeeklyApyPcent: 0.92},
				{address: '0x0000000000000000000000000000000000000003', latestWeeklyApyPcent: null}
			]
		}
	});
	const gaugeRewards = toGaugeRewards({
		data: {
			poolData: [
				{
					gaugeAddress: '0xF69FB60B79E463384B40DBFDFB633AB5A863C9A2',
					gaugeRewards: [
						{symbol: 'YB', apy: 0},
						{symbol: 'BOLD', apy: 2.5}
					]
				},
				{gaugeAddress: null, gaugeRewards: [{symbol: 'X', apy: 9}]}
			]
		}
	});

	it('indexes base APYs by lowercase pool address and skips missing values', (): void => {
		expect(baseAPYs).toEqual({[PYUSD_POOL]: 0.92});
	});

	it('keeps only active gauge rewards', (): void => {
		expect(gaugeRewards).toEqual({[PYUSD_GAUGE]: [{symbol: 'BOLD', apy: 2.5}]});
	});

	it('adds base and reward APY to both ends of the CRV range', (): void => {
		const [gauge] = toMainnetPoolGauges({data: {pool: poolGauge}});
		const gaugeYield = getGaugeYield(gauge, baseAPYs, gaugeRewards);

		expect(gaugeYield.baseAPY).toBe(0.92);
		expect(gaugeYield.crvAPY).toEqual([0.5, 1.25]);
		expect(gaugeYield.rewardsAPY).toBe(2.5);
		expect(gaugeYield.totalAPY[0]).toBeCloseTo(3.92);
		expect(gaugeYield.totalAPY[1]).toBeCloseTo(4.67);
	});

	it('falls back to CRV only when Curve has no base or reward data', (): void => {
		const [gauge] = toMainnetPoolGauges({data: {pool: poolGauge}});

		expect(getGaugeYield(gauge, {}, {}).totalAPY).toEqual([0.5, 1.25]);
	});
});

describe('gauge eligibility', (): void => {
	const noWeight = {
		...poolGauge,
		gauge: '0x0000000000000000000000000000000000000005',
		gauge_controller: {get_gauge_weight: '0'}
	};
	const otherPool = {...poolGauge, gauge: '0x0000000000000000000000000000000000000004'};
	const gauges = toMainnetPoolGauges({data: {pool: poolGauge, noWeight, otherPool}});

	it('checks only gauges with weight, in a stable order', (): void => {
		expect(toEligibilityCandidates(gauges)).toEqual([
			'0x0000000000000000000000000000000000000004',
			toAddress(PYUSD_GAUGE)
		]);
	});

	it('keeps yields that arrive after the eligibility check', (): void => {
		const creatable = ['0xf69fb60b79e463384b40dbfdfb633ab5a863c9a2'] as TAddress[];
		const crvOnly = gauges.map(gauge => ({...gauge, yield: getGaugeYield(gauge, {}, {})}));
		const withRewards = gauges.map(gauge => ({
			...gauge,
			yield: getGaugeYield(gauge, {[PYUSD_POOL]: 0.92}, {[PYUSD_GAUGE]: [{symbol: 'BOLD', apy: 2.5}]})
		}));

		expect(filterCreatableGauges(crvOnly, creatable).map(gauge => gauge.yield.totalAPY)).toEqual([[0.5, 1.25]]);
		const [latest] = filterCreatableGauges(withRewards, creatable);
		expect(latest.gauge.toLowerCase()).toBe(PYUSD_GAUGE);
		expect(latest.yield.totalAPY[1]).toBeCloseTo(4.67);
	});

	it('lists nothing until the eligibility check has finished', (): void => {
		expect(filterCreatableGauges(gauges, undefined)).toEqual([]);
	});
});
