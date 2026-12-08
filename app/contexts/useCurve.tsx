import {createContext, useContext, useMemo} from 'react';
import useSWR from 'swr';
import {useFetch} from '@builtbymom/web3/hooks/useFetch';
import {coinGeckoPricesSchema} from '@yearn-finance/web-lib/utils/schemas/coinGeckoSchemas';

import {toMainnetPoolGauges} from './curveGauges';

import type {TCoinGeckoPrices} from '@yearn-finance/web-lib/utils/schemas/coinGeckoSchemas';
import type {TCurveGauge} from './schema';

const CURVE_ALL_GAUGES_URL = 'https://api.curve.finance/v1/getAllGauges';

export type TCurveContext = {
	cgPrices: TCoinGeckoPrices;
	gauges: TCurveGauge[];
	isLoadingGauges: boolean;
};

const defaultProps: TCurveContext = {
	cgPrices: {},
	gauges: [],
	isLoadingGauges: false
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
	const cgPricesQueryParams = new URLSearchParams({
		ids: 'curve-dao-token',
		vs_currencies: 'usd'
	});

	const {data: cgPrices} = useFetch<TCoinGeckoPrices>({
		endpoint: `https://api.coingecko.com/api/v3/simple/price?${cgPricesQueryParams}`,
		schema: coinGeckoPricesSchema
	});

	/* 🔵 - Yearn Finance ******************************************************
	 **	Fetch all the CurveGauges to be able to create some new if required
	 ***************************************************************************/
	const {data: gauges, isLoading: isLoadingGauges} = useSWR(
		CURVE_ALL_GAUGES_URL,
		async (url: string) => toMainnetPoolGauges(await fetchJSON(url)),
		{revalidateOnFocus: false}
	);

	/* 🔵 - Yearn Finance ******************************************************
	 **	Setup and render the Context provider to use in the app.
	 ***************************************************************************/
	const contextValue = useMemo(
		(): TCurveContext => ({
			cgPrices: cgPrices || defaultProps.cgPrices,
			gauges: gauges || defaultProps.gauges,
			isLoadingGauges: isLoadingGauges || defaultProps.isLoadingGauges
		}),
		[cgPrices, gauges, isLoadingGauges]
	);

	return <CurveContext.Provider value={contextValue}>{children}</CurveContext.Provider>;
};

export const useCurve = (): TCurveContext => useContext(CurveContext);
