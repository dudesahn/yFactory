import {createContext, useContext, useMemo} from 'react';
import {VAULT_FACTORY_ABI} from 'app/abi/vaultFactory.abi';
import {YFACTORY_SUPPORTED_NETWORK} from 'app/utils';
import useSWR from 'swr';
import {toAddress} from '@builtbymom/web3/utils';
import {multicall, readContract} from '@wagmi/core';
import {VAULT_FACTORY_ADDRESS} from '@yearn-finance/web-lib/utils/constants';

import {collectTotalAssets, selectFactoryVaults, toListedVaults} from './kongVaults';

import type {ReactElement} from 'react';
import type {TYDaemonVault} from '@yearn-finance/web-lib/utils/schemas/yDaemonVaultsSchemas';
import type {TAddress, TDict} from '@builtbymom/web3/types';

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

export type TYearnContext = {
	vaults: TDict<TYDaemonVault>;
	// Raw totalAssets by checksummed vault address. A vault is absent until its read succeeds.
	totalAssets: TDict<bigint>;
	isLoadingVaultList: boolean;
	mutateVaultList: () => Promise<unknown>;
};

const defaultProps: TYearnContext = {
	vaults: {},
	totalAssets: {},
	isLoadingVaultList: false,
	mutateVaultList: async (): Promise<void> => undefined
};

async function fetchListedVaults(url: string): Promise<TDict<TYDaemonVault>> {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(`Kong vault list request failed (${response.status})`);
	}
	const rows: unknown = await response.json();
	if (!Array.isArray(rows)) {
		throw new Error('Kong vault list response is not an array');
	}
	return toListedVaults(rows);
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
		data: listedVaults,
		isLoading: isLoadingList,
		mutate: mutateList
	} = useSWR(KONG_VAULT_LIST_URL, fetchListedVaults, {revalidateOnFocus: false});
	// The table waits for the factory's own list. SWR retries it while the RPC is down.
	const {data: deployedVaults, mutate: mutateDeployedVaults} = useSWR('allDeployedVaults', fetchFactoryVaults, {
		revalidateOnFocus: false
	});

	const factoryVaults = useMemo((): TDict<TYDaemonVault> => {
		if (!listedVaults || !deployedVaults) {
			return {};
		}
		return selectFactoryVaults(listedVaults, deployedVaults);
	}, [listedVaults, deployedVaults]);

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
			totalAssets: totalAssets || defaultProps.totalAssets,
			isLoadingVaultList: isLoadingList || !deployedVaults,
			mutateVaultList: async (): Promise<unknown> =>
				Promise.all([mutateList(), mutateDeployedVaults(), mutateTotalAssets()])
		}),
		[factoryVaults, totalAssets, isLoadingList, deployedVaults, mutateList, mutateDeployedVaults, mutateTotalAssets]
	);

	return <YearnContext.Provider value={contextValue}>{children}</YearnContext.Provider>;
};

export const useYearn = (): TYearnContext => useContext(YearnContext);
