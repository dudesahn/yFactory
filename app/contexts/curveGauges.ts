import {z} from 'zod';
import {isZero, toAddress} from '@builtbymom/web3/utils';

import {throwIfRequestFailed} from './multicall';
import {curveGaugeSchema} from './schema';

import type {TAddress, TDict} from '@builtbymom/web3/types';
import type {TMulticallResult} from './multicall';
import type {TCurveGauge} from './schema';

/* 🔵 - Yearn Finance ******************************************************
 ** All APYs here are percentages, the unit Curve's API uses (1.5 = 1.5%).
 **************************************************************************/
export type TGaugeReward = {symbol: string; apy: number};
export type TGaugeYield = {
	baseAPY: number;
	crvAPY: [number, number];
	rewards: TGaugeReward[];
	rewardsAPY: number;
	totalAPY: [number, number];
};
export type TCurveGaugeWithYield = TCurveGauge & {yield: TGaugeYield};

const allGaugesResponseSchema = z.object({data: z.record(z.string(), z.unknown())});
const baseAPYsResponseSchema = z.object({data: z.object({baseApys: z.array(z.unknown())})});
const poolsResponseSchema = z.object({data: z.object({poolData: z.array(z.unknown())})});
const baseAPYSchema = z.object({
	address: z.string(),
	latestWeeklyApyPcent: z.number().nullish().catch(undefined)
});
const poolRewardsSchema = z.object({
	gaugeAddress: z.string().nullish().catch(undefined),
	gaugeRewards: z.array(z.unknown()).nullish().catch(undefined)
});
const gaugeRewardSchema = z.object({symbol: z.string(), apy: z.number()});

/* 🔵 - Yearn Finance ******************************************************
 ** LlamaLend market gauges are not Curve pools, and the V2 factory should
 ** not be used to deploy vaults for them.
 **************************************************************************/
export function isLendingGauge(gauge: TCurveGauge): boolean {
	return !(gauge.isPool ?? true) || Boolean(gauge.lendingVaultAddress);
}

/* 🔵 - Yearn Finance ******************************************************
 ** Parse getAllGauges one gauge at a time and keep the live mainnet pool
 ** gauges. A gauge that does not fit the schema is skipped on its own, so a
 ** new field shape in Curve's API cannot empty the whole list again.
 **************************************************************************/
export function toMainnetPoolGauges(response: unknown): TCurveGauge[] {
	const parsedResponse = allGaugesResponseSchema.safeParse(response);
	if (!parsedResponse.success) {
		return [];
	}
	const gauges: TCurveGauge[] = [];
	for (const rawGauge of Object.values(parsedResponse.data.data)) {
		const parsedGauge = curveGaugeSchema.safeParse(rawGauge);
		if (!parsedGauge.success) {
			continue;
		}
		const gauge = parsedGauge.data;
		if (gauge.is_killed || gauge.side_chain || isLendingGauge(gauge)) {
			continue;
		}
		gauges.push({...gauge, name: gauge.name.replace(/\([^()]*\)/, '')});
	}
	return gauges;
}

/* 🔵 - Yearn Finance ******************************************************
 ** Weekly trading-fee APY per pool, keyed by lowercase pool address.
 **************************************************************************/
export function toBaseAPYs(response: unknown): TDict<number> {
	const parsedResponse = baseAPYsResponseSchema.safeParse(response);
	const baseAPYs: TDict<number> = {};
	for (const rawItem of parsedResponse.success ? parsedResponse.data.data.baseApys : []) {
		const parsedItem = baseAPYSchema.safeParse(rawItem);
		if (parsedItem.success && typeof parsedItem.data.latestWeeklyApyPcent === 'number') {
			baseAPYs[parsedItem.data.address.toLowerCase()] = parsedItem.data.latestWeeklyApyPcent;
		}
	}
	return baseAPYs;
}

/* 🔵 - Yearn Finance ******************************************************
 ** Active on-chain gauge reward streams per gauge, keyed by lowercase gauge
 ** address. Finished streams report an APY of 0 and are left out.
 **************************************************************************/
export function toGaugeRewards(response: unknown): TDict<TGaugeReward[]> {
	const parsedResponse = poolsResponseSchema.safeParse(response);
	const gaugeRewards: TDict<TGaugeReward[]> = {};
	for (const rawPool of parsedResponse.success ? parsedResponse.data.data.poolData : []) {
		const parsedPool = poolRewardsSchema.safeParse(rawPool);
		if (!parsedPool.success || !parsedPool.data.gaugeAddress) {
			continue;
		}
		const rewards: TGaugeReward[] = [];
		for (const rawReward of parsedPool.data.gaugeRewards || []) {
			const parsedReward = gaugeRewardSchema.safeParse(rawReward);
			if (parsedReward.success && parsedReward.data.apy > 0) {
				rewards.push({symbol: parsedReward.data.symbol, apy: parsedReward.data.apy});
			}
		}
		if (rewards.length > 0) {
			gaugeRewards[parsedPool.data.gaugeAddress.toLowerCase()] = rewards;
		}
	}
	return gaugeRewards;
}

export function getGaugeYield(
	gauge: TCurveGauge,
	baseAPYs: TDict<number>,
	gaugeRewards: TDict<TGaugeReward[]>
): TGaugeYield {
	const baseAPY = baseAPYs[gauge.swap.toLowerCase()] ?? 0;
	const crvAPY: [number, number] = [gauge.gaugeCrvApy?.[0] ?? 0, gauge.gaugeCrvApy?.[1] ?? 0];
	const rewards = gaugeRewards[gauge.gauge.toLowerCase()] || [];
	const rewardsAPY = rewards.reduce((total, reward): number => total + reward.apy, 0);
	return {
		baseAPY,
		crvAPY,
		rewards,
		rewardsAPY,
		totalAPY: [baseAPY + rewardsAPY + crvAPY[0], baseAPY + rewardsAPY + crvAPY[1]]
	};
}

/* 🔵 - Yearn Finance ******************************************************
 ** Gauges to check with canCreateVaultPermissionlessly. The picker lists
 ** only gauges with weight, so the rest are not checked. The list is
 ** sorted and depends only on which gauges exist, not on their yields, so
 ** the check does not re-run when base or reward APYs arrive.
 **************************************************************************/
export function toEligibilityCandidates(gauges: TCurveGauge[]): TAddress[] {
	return gauges
		.filter((gauge): boolean => !isZero(gauge.gauge_controller?.get_gauge_weight))
		.map((gauge): TAddress => toAddress(gauge.gauge))
		.sort();
}

/* 🔵 - Yearn Finance ******************************************************
 ** The gauges whose canCreateVaultPermissionlessly read returned true. A
 ** read that reverted counts as false. If a request failed, throw so the
 ** check is retried, rather than silently dropping the gauges it covered.
 **************************************************************************/
export function toCreatableGauges(gaugeAddresses: string[], results: readonly TMulticallResult<boolean>[]): TAddress[] {
	throwIfRequestFailed(results);
	return gaugeAddresses
		.filter((_gaugeAddress, index): boolean => {
			const result = results[index];
			return result?.status === 'success' && result.result;
		})
		.map((gaugeAddress): TAddress => toAddress(gaugeAddress));
}

/* 🔵 - Yearn Finance ******************************************************
 ** Join an eligibility result with the latest gauges, so yields that arrive
 ** after the check are kept. Nothing is listed until the check is done.
 **************************************************************************/
export function filterCreatableGauges<T extends TCurveGauge>(gauges: T[], creatable: TAddress[] | undefined): T[] {
	if (!creatable) {
		return [];
	}
	const creatableSet = new Set(creatable.map((address): TAddress => toAddress(address)));
	return gauges.filter((gauge): boolean => creatableSet.has(toAddress(gauge.gauge)));
}
