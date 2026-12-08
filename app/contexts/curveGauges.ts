import {z} from 'zod';

import {curveGaugeSchema} from './schema';

import type {TCurveGauge} from './schema';

const allGaugesResponseSchema = z.object({data: z.record(z.string(), z.unknown())});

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
