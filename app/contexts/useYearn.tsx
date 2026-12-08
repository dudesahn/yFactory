import {createContext, useContext, useMemo} from 'react';
import {YFACTORY_SUPPORTED_NETWORK} from 'app/utils';
import useSWR from 'swr';
import {toAddress} from '@builtbymom/web3/utils';
import {multicall} from '@wagmi/core';

import {toVaultCollections} from './kongVaults';

import type {ReactElement} from 'react';
import type {TYDaemonVault} from '@yearn-finance/web-lib/utils/schemas/yDaemonVaultsSchemas';
import type {TDict} from '@builtbymom/web3/types';
import type {TVaultCollections} from './kongVaults';

/* 🔵 - Yearn Finance ******************************************************
 ** yDaemon is retired, so the vault list comes from Kong's REST list. The
 ** factory only deploys on mainnet, so only that chain is read.
 **************************************************************************/
const KONG_VAULT_LIST_URL = `https://kong.yearn.fi/api/rest/list/vaults/${YFACTORY_SUPPORTED_NETWORK}?origin=yearn`;

const TOTAL_ASSETS_ABI = [
	{
		name: 'totalAssets',
		type: 'function',
		stateMutability: 'view',
		inputs: [],
		outputs: [{name: '', type: 'uint256'}]
	}
] as const;

export type TYearnContext = TVaultCollections & {
	isLoadingVaultList: boolean;
	mutateVaultList: () => Promise<unknown>;
};

const defaultProps: TYearnContext = {
	vaults: {},
	vaultsMigrations: {},
	vaultsRetired: {},
	isLoadingVaultList: false,
	mutateVaultList: async (): Promise<void> => undefined
};

async function fetchVaultCollections(url: string): Promise<TVaultCollections> {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(`Kong vault list request failed (${response.status})`);
	}
	const rows: unknown = await response.json();
	if (!Array.isArray(rows)) {
		throw new Error('Kong vault list response is not an array');
	}
	return toVaultCollections(rows);
}

/* 🔵 - Yearn Finance ******************************************************
 ** Kong's list has the USD TVL but not the raw totalAssets the table shows
 ** in token units, so read it for the listed vaults in one multicall.
 **************************************************************************/
async function fetchTotalAssets([, ...addresses]: string[]): Promise<TDict<bigint>> {
	const results = await multicall({
		chainId: YFACTORY_SUPPORTED_NETWORK,
		allowFailure: true,
		contracts: addresses.map(address => ({
			address: toAddress(address),
			abi: TOTAL_ASSETS_ABI,
			functionName: 'totalAssets'
		}))
	});
	const totalAssets: TDict<bigint> = {};
	results.forEach((result, index): void => {
		if (result.status === 'success') {
			totalAssets[toAddress(addresses[index])] = result.result;
		}
	});
	return totalAssets;
}

const YearnContext = createContext<TYearnContext>(defaultProps);
export const YearnContextApp = ({children}: {children: ReactElement}): ReactElement => {
	const {
		data: collections,
		isLoading: isLoadingList,
		mutate: mutateList
	} = useSWR(KONG_VAULT_LIST_URL, fetchVaultCollections, {revalidateOnFocus: false});

	const totalAssetsKey = useMemo((): string[] | null => {
		const addresses = Object.keys(collections?.vaults || {});
		return addresses.length ? ['totalAssets', ...addresses] : null;
	}, [collections]);
	const {
		data: totalAssets,
		isLoading: isLoadingTotalAssets,
		mutate: mutateTotalAssets
	} = useSWR(totalAssetsKey, fetchTotalAssets, {revalidateOnFocus: false});

	const vaults = useMemo((): TDict<TYDaemonVault> => {
		const withTotalAssets: TDict<TYDaemonVault> = {};
		for (const [address, vault] of Object.entries(collections?.vaults || {})) {
			withTotalAssets[address] = {
				...vault,
				tvl: {...vault.tvl, totalAssets: totalAssets?.[toAddress(address)] ?? vault.tvl.totalAssets}
			};
		}
		return withTotalAssets;
	}, [collections, totalAssets]);

	const contextValue = useMemo(
		(): TYearnContext => ({
			vaults,
			vaultsMigrations: collections?.vaultsMigrations || defaultProps.vaultsMigrations,
			vaultsRetired: collections?.vaultsRetired || defaultProps.vaultsRetired,
			isLoadingVaultList: isLoadingList || isLoadingTotalAssets,
			mutateVaultList: async (): Promise<unknown> => Promise.all([mutateList(), mutateTotalAssets()])
		}),
		[vaults, collections, isLoadingList, isLoadingTotalAssets, mutateList, mutateTotalAssets]
	);

	return <YearnContext.Provider value={contextValue}>{children}</YearnContext.Provider>;
};

export const useYearn = (): TYearnContext => useContext(YearnContext);
