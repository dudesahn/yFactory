import {createContext, useContext, useMemo} from 'react';
import useSWR from 'swr';

import {getGaugeYield, toBaseAPYs, toGaugeRewards, toMainnetPoolGauges} from './curveGauges';

import type {TCurveGaugeWithYield} from './curveGauges';

const CURVE_ALL_GAUGES_URL = 'https://api.curve.finance/v1/getAllGauges';
const CURVE_BASE_APYS_URL = 'https://api.curve.finance/v1/getBaseApys/ethereum';
const CURVE_POOLS_URL = 'https://api.curve.finance/v1/getPools/all/ethereum';

export type TCurveContext = {
	gauges: TCurveGaugeWithYield[];
};

const defaultProps: TCurveContext = {
	gauges: []
};

async function fetchJSON(url: string): Promise<unknown> {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(`Curve API request failed (${response.status}): ${url}`);
	}
	return response.json();
}

const CurveContext = createContext<TCurveContext>(defaultProps);
export const CurveContextApp = ({children}: {children: React.ReactElement}): React.ReactElement => {
	/* 🔵 - Yearn Finance ******************************************************
	 **	Fetch all the CurveGauges to be able to create some new if required,
	 **	plus the pool fee APYs and gauge reward APYs to show the full yield.
	 ***************************************************************************/
	const {data: poolGauges} = useSWR(
		CURVE_ALL_GAUGES_URL,
		async (url: string) => toMainnetPoolGauges(await fetchJSON(url)),
		{revalidateOnFocus: false}
	);
	const {data: baseAPYs} = useSWR(CURVE_BASE_APYS_URL, async (url: string) => toBaseAPYs(await fetchJSON(url)), {
		revalidateOnFocus: false
	});
	const {data: gaugeRewards} = useSWR(CURVE_POOLS_URL, async (url: string) => toGaugeRewards(await fetchJSON(url)), {
		revalidateOnFocus: false
	});

	const gauges = useMemo(
		(): TCurveGaugeWithYield[] =>
			(poolGauges || []).map(
				(gauge): TCurveGaugeWithYield => ({
					...gauge,
					yield: getGaugeYield(gauge, baseAPYs || {}, gaugeRewards || {})
				})
			),
		[poolGauges, baseAPYs, gaugeRewards]
	);

	/* 🔵 - Yearn Finance ******************************************************
	 **	Setup and render the Context provider to use in the app.
	 ***************************************************************************/
	const contextValue = useMemo((): TCurveContext => ({gauges}), [gauges]);

	return <CurveContext.Provider value={contextValue}>{children}</CurveContext.Provider>;
};

export const useCurve = (): TCurveContext => useContext(CurveContext);
