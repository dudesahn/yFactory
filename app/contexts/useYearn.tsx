import {createContext, useContext, useMemo} from 'react';
import {VAULT_FACTORY_ABI} from 'app/abi/vaultFactory.abi';
import {YFACTORY_SUPPORTED_NETWORK} from 'app/utils';
import useSWR from 'swr';
import {toAddress} from '@builtbymom/web3/utils';
import {multicall, readContract} from '@wagmi/core';
import {VAULT_FACTORY_ADDRESS} from '@yearn-finance/web-lib/utils/constants';

import {collectTotalAssets, selectFactoryVaults, toVaultCollections} from './kongVaults';

import type {ReactElement} from 'react';
import type {TYDaemonVault} from '@yearn-finance/web-lib/utils/schemas/yDaemonVaultsSchemas';
import type {TAddress, TDict} from '@builtbymom/web3/types';
import type {TVaultCollections} from './kongVaults';

/* 🔵 - Yearn Finance ******************************************************
 ** yDaemon is retired, so the vault list comes from Kong's REST list. The
 ** factory only deploys on mainnet, so only that chain is read. `vaults`
 ** holds only the vaults this factory deployed.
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
	// Raw totalAssets by checksummed vault address. A vault is absent until its read succeeds.
	totalAssets: TDict<bigint>;
	isLoadingVaultList: boolean;
	mutateVaultList: () => Promise<unknown>;
};

const defaultProps: TYearnContext = {
	vaults: {},
	vaultsMigrations: {},
	vaultsRetired: {},
	totalAssets: {},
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

async function fetchFactoryVaults(): Promise<TAddress[]> {
	const vaults = await readContract({
		address: VAULT_FACTORY_ADDRESS,
		abi: VAULT_FACTORY_ABI,
		functionName: 'allDeployedVaults',
		chainId: YFACTORY_SUPPORTED_NETWORK
	});
	return [...vaults];
}

/* 🔵 - Yearn Finance ******************************************************
 ** Kong's list has the USD TVL but not the raw totalAssets the table shows
 ** in token units, so read it for the listed vaults in one multicall. The
 ** table renders from Kong's data without waiting for this read.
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
	return collectTotalAssets(addresses, results);
}

const YearnContext = createContext<TYearnContext>(defaultProps);
export const YearnContextApp = ({children}: {children: ReactElement}): ReactElement => {
	const {
		data: collections,
		isLoading: isLoadingList,
		mutate: mutateList
	} = useSWR(KONG_VAULT_LIST_URL, fetchVaultCollections, {revalidateOnFocus: false});
	const {
		data: deployedVaults,
		error: deployedVaultsError,
		mutate: mutateDeployedVaults
	} = useSWR('allDeployedVaults', fetchFactoryVaults, {revalidateOnFocus: false});
	// Wait for the first attempt only. SWR's isLoading goes back to true on each
	// retry, which would empty the fallback table every time.
	const isAwaitingDeployedVaults = !deployedVaults && !deployedVaultsError;

	const factoryVaults = useMemo((): TDict<TYDaemonVault> => {
		if (!collections || isAwaitingDeployedVaults) {
			return {};
		}
		return selectFactoryVaults(collections.vaults, deployedVaults);
	}, [collections, deployedVaults, isAwaitingDeployedVaults]);

	const totalAssetsKey = useMemo((): string[] | null => {
		const addresses = Object.keys(factoryVaults).sort();
		return addresses.length ? ['totalAssets', ...addresses] : null;
	}, [factoryVaults]);
	const {data: totalAssets, mutate: mutateTotalAssets} = useSWR(totalAssetsKey, fetchTotalAssets, {
		revalidateOnFocus: false
	});

	const contextValue = useMemo(
		(): TYearnContext => ({
			vaults: factoryVaults,
			vaultsMigrations: collections?.vaultsMigrations || defaultProps.vaultsMigrations,
			vaultsRetired: collections?.vaultsRetired || defaultProps.vaultsRetired,
			totalAssets: totalAssets || defaultProps.totalAssets,
			isLoadingVaultList: isLoadingList || isAwaitingDeployedVaults,
			mutateVaultList: async (): Promise<unknown> =>
				Promise.all([mutateList(), mutateDeployedVaults(), mutateTotalAssets()])
		}),
		[
			factoryVaults,
			collections,
			totalAssets,
			isLoadingList,
			isAwaitingDeployedVaults,
			mutateList,
			mutateDeployedVaults,
			mutateTotalAssets
		]
	);

	return <YearnContext.Provider value={contextValue}>{children}</YearnContext.Provider>;
};

export const useYearn = (): TYearnContext => useContext(YearnContext);
