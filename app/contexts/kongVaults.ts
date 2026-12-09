import {zeroAddress} from 'viem';
import {z} from 'zod';
import {toAddress} from '@builtbymom/web3/utils';
import {isAutomatedVault, yDaemonVaultSchema} from '@yearn-finance/web-lib/utils/schemas/yDaemonVaultsSchemas';

import {throwIfRequestFailed} from './multicall';

import type {TYDaemonVault} from '@yearn-finance/web-lib/utils/schemas/yDaemonVaultsSchemas';
import type {TAddress, TDict} from '@builtbymom/web3/types';
import type {TMulticallResult} from './multicall';

const optionalNumber = z.number().nullish().catch(undefined);
const optionalString = z.string().nullish().catch(undefined);
const optionalBoolean = z.boolean().nullish().catch(undefined);

const kongVaultSchema = z.object({
	chainId: z.number(),
	address: z.string(),
	name: z.string(),
	symbol: optionalString,
	apiVersion: optionalString,
	decimals: optionalNumber,
	asset: z.object({
		address: z.string(),
		name: optionalString,
		symbol: optionalString,
		decimals: optionalNumber
	}),
	tvl: optionalNumber,
	performance: z
		.object({
			estimated: z
				.object({
					apr: optionalNumber,
					type: optionalString,
					components: z.record(z.string(), z.number().nullable()).nullish().catch(undefined)
				})
				.nullish()
				.catch(undefined)
		})
		.nullish()
		.catch(undefined),
	fees: z
		.object({
			managementFee: optionalNumber,
			performanceFee: optionalNumber
		})
		.nullish()
		.catch(undefined),
	category: optionalString,
	type: optionalString,
	kind: optionalString,
	isRetired: optionalBoolean,
	isHidden: optionalBoolean,
	isBoosted: optionalBoolean,
	isHighlighted: optionalBoolean,
	riskLevel: optionalNumber,
	migration: z.unknown().optional(),
	staking: z
		.object({
			address: optionalString,
			available: optionalBoolean
		})
		.nullish()
		.catch(undefined)
});

type TKongVault = z.infer<typeof kongVaultSchema>;

export type TVaultCollections = {
	vaults: TDict<TYDaemonVault>;
	vaultsMigrations: TDict<TYDaemonVault>;
	vaultsRetired: TDict<TYDaemonVault>;
};

/* 🔵 - Yearn Finance ******************************************************
 ** Map a Kong list row into the TYDaemonVault shape the list components
 ** already render. The result goes through web-lib's yDaemon schema so it
 ** keeps the exact type and defaults the components expect. Historical APRs
 ** and staking rewards are not shown on this page, so they are not mapped.
 **************************************************************************/
function toYDaemonVault(row: TKongVault): TYDaemonVault | undefined {
	const estimated = row.performance?.estimated;
	const components = estimated?.components || {};
	const tvl = row.tvl ?? 0;
	const hasForwardAPR = typeof estimated?.apr === 'number';

	// web-lib's addressSchema rejects undefined outright, skipping its .default(), so pass every address explicitly.
	const parsed = yDaemonVaultSchema.safeParse({
		address: row.address,
		version: row.apiVersion || '',
		type: row.type,
		kind: row.kind,
		symbol: row.symbol || '',
		name: row.name,
		description: '',
		category: row.category,
		decimals: row.decimals ?? row.asset.decimals,
		chainID: row.chainId,
		token: {
			address: row.asset.address,
			name: row.asset.name || '',
			symbol: row.asset.symbol || '',
			description: '',
			decimals: row.asset.decimals ?? row.decimals
		},
		// Kong has no raw totalAssets. The table reads it on-chain through useYearn's totalAssets instead.
		tvl: {totalAssets: '0', tvl, price: 0},
		apr: {
			fees: {
				performance: (row.fees?.performanceFee ?? 0) / 10_000,
				management: (row.fees?.managementFee ?? 0) / 10_000,
				withdrawal: 0
			},
			forwardAPR: hasForwardAPR
				? {
						type: estimated?.type || 'estimated',
						netAPR: estimated?.apr,
						composite: {
							boost: components.boost ?? 0,
							poolAPY: components.poolAPY ?? 0,
							boostedAPR: components.boostedAPR ?? 0,
							baseAPR: components.baseAPR ?? 0,
							cvxAPR: components.cvxAPR ?? 0,
							// Kong leaves rewardsAPR null and reports the figure as rewardsAPY.
							rewardsAPR: components.rewardsAPR ?? components.rewardsAPY ?? 0,
							keepCRV: components.keepCRV ?? 0
						}
					}
				: {type: '', netAPR: 0, composite: {}}
		},
		featuringScore: tvl,
		strategies: [],
		staking: {
			address: row.staking?.address || zeroAddress,
			available: Boolean(row.staking?.available),
			source: '',
			rewards: []
		},
		migration: {available: Boolean(row.migration), address: zeroAddress, contract: zeroAddress},
		info: {
			riskLevel: row.riskLevel ?? -1,
			isRetired: Boolean(row.isRetired),
			isBoosted: Boolean(row.isBoosted),
			isHighlighted: Boolean(row.isHighlighted)
		}
	});
	return parsed.success ? parsed.data : undefined;
}

/* 🔵 - Yearn Finance ******************************************************
 ** Split Kong's vault list the way yDaemon's endpoints did: the main list
 ** drops retired and hidden vaults. It is ordered by TVL, which keeps tiny
 ** vaults with outlier APRs from floating to the top. Rows
 ** that do not fit the expected shape are skipped one by one, so a single
 ** odd row cannot empty the whole list.
 **************************************************************************/
export function toVaultCollections(rows: unknown[]): TVaultCollections {
	const mapped: {row: TKongVault; vault: TYDaemonVault}[] = [];
	for (const rawRow of rows) {
		const parsedRow = kongVaultSchema.safeParse(rawRow);
		if (!parsedRow.success) {
			continue;
		}
		const vault = toYDaemonVault(parsedRow.data);
		if (vault) {
			mapped.push({row: parsedRow.data, vault});
		}
	}
	mapped.sort((a, b): number => b.vault.tvl.tvl - a.vault.tvl.tvl);

	const collections: TVaultCollections = {vaults: {}, vaultsMigrations: {}, vaultsRetired: {}};
	for (const {row, vault} of mapped) {
		if (row.isRetired) {
			collections.vaultsRetired[vault.address] = vault;
			continue;
		}
		if (vault.migration.available) {
			collections.vaultsMigrations[vault.address] = vault;
		}
		if (!row.isHidden) {
			collections.vaults[vault.address] = vault;
		}
	}
	return collections;
}

/* 🔵 - Yearn Finance ******************************************************
 ** Keep the vaults this factory deployed. Kong's category and type labels
 ** are not consistent for factory vaults (some are 'Stablecoin', 'auto' or
 ** a plain 'Yearn Vault'), so membership comes from the factory's own
 ** allDeployedVaults list. If that read failed, fall back to the labels so
 ** the table still shows most vaults.
 **************************************************************************/
export function selectFactoryVaults(
	vaults: TDict<TYDaemonVault>,
	factoryVaults: TAddress[] | undefined
): TDict<TYDaemonVault> {
	const deployed = factoryVaults ? new Set(factoryVaults.map(address => toAddress(address))) : undefined;
	const selected: TDict<TYDaemonVault> = {};
	for (const [address, vault] of Object.entries(vaults)) {
		const isFactoryVault = deployed
			? deployed.has(toAddress(vault.address))
			: vault.category === 'Curve' && isAutomatedVault(vault);
		if (isFactoryVault) {
			selected[address] = vault;
		}
	}
	return selected;
}

/* 🔵 - Yearn Finance ******************************************************
 ** Keep only the totalAssets reads that succeeded, keyed by checksummed
 ** address. A vault missing from the result has no known amount, which is
 ** different from a successful read of zero. A vault whose read reverted
 ** is left out; if a request failed, throw so the read is retried.
 **************************************************************************/
export function collectTotalAssets(addresses: string[], results: readonly TMulticallResult<bigint>[]): TDict<bigint> {
	throwIfRequestFailed(results);
	const totalAssets: TDict<bigint> = {};
	results.forEach((result, index): void => {
		if (result.status === 'success' && addresses[index]) {
			totalAssets[toAddress(addresses[index])] = result.result;
		}
	});
	return totalAssets;
}
