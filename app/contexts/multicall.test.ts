import {VAULT_FACTORY_ABI} from 'app/abi/vaultFactory.abi';
import {createPublicClient, custom, encodeFunctionResult, multicall3Abi} from 'viem';
import {mainnet} from 'viem/chains';
import {describe, expect, it} from 'vitest';
import {VAULT_FACTORY_ADDRESS} from '@yearn-finance/web-lib/utils/constants';

import {toCreatableGauges} from './curveGauges';
import {collectTotalAssets} from './kongVaults';

import type {Hex, PublicClient} from 'viem';
import type {TMulticallResult} from './multicall';

/* 🔵 - Yearn Finance ******************************************************
 ** These run viem's own multicall against a fake RPC, so they check the
 ** shape viem gives a failed request and a reverted call, not an assumed one.
 **************************************************************************/
const GAUGES = [
	'0x0000000000000000000000000000000000000001',
	'0x0000000000000000000000000000000000000002',
	'0x0000000000000000000000000000000000000003'
];
const TOTAL_ASSETS_ABI = [
	{
		name: 'totalAssets',
		type: 'function',
		stateMutability: 'view',
		inputs: [],
		outputs: [{name: '', type: 'uint256'}]
	}
] as const;

function clientReturning(aggregate3Result: {success: boolean; returnData: Hex}[]): PublicClient {
	return createPublicClient({
		chain: mainnet,
		transport: custom(
			{
				async request({method}): Promise<unknown> {
					if (method === 'eth_call') {
						return encodeFunctionResult({
							abi: multicall3Abi,
							functionName: 'aggregate3',
							// viem 1 spreads an array result across the outputs, so wrap the single one.
							result: [aggregate3Result] as unknown as typeof aggregate3Result
						});
					}
					throw new Error(`unexpected ${method}`);
				}
			},
			{retryCount: 0}
		)
	});
}

const unreachableClient = createPublicClient({
	chain: mainnet,
	transport: custom(
		{
			async request(): Promise<unknown> {
				throw new Error('503 Service Unavailable');
			}
		},
		{retryCount: 0}
	)
});

function canCreate(isCreatable: boolean): Hex {
	return encodeFunctionResult({
		abi: VAULT_FACTORY_ABI,
		functionName: 'canCreateVaultPermissionlessly',
		result: isCreatable
	});
}

async function readEligibility(client: PublicClient): Promise<TMulticallResult<boolean>[]> {
	return client.multicall({
		allowFailure: true,
		contracts: GAUGES.map(gauge => ({
			address: VAULT_FACTORY_ADDRESS,
			abi: VAULT_FACTORY_ABI,
			functionName: 'canCreateVaultPermissionlessly' as const,
			args: [gauge as Hex]
		}))
	});
}

async function readTotalAssets(client: PublicClient): Promise<TMulticallResult<bigint>[]> {
	return client.multicall({
		allowFailure: true,
		contracts: GAUGES.map(address => ({
			address: address as Hex,
			abi: TOTAL_ASSETS_ABI,
			functionName: 'totalAssets' as const
		}))
	});
}

describe('reads that a failed request leaves unanswered', (): void => {
	it('throws for the eligibility check, so it is retried', async (): Promise<void> => {
		const results = await readEligibility(unreachableClient);

		// viem reports the failed request as a failure per call, not as an error.
		expect(results.map(result => result.status)).toEqual(['failure', 'failure', 'failure']);
		expect(() => toCreatableGauges(GAUGES, results)).toThrow();
	});

	it('throws for totalAssets, so it is retried', async (): Promise<void> => {
		const results = await readTotalAssets(unreachableClient);

		expect(() => collectTotalAssets(GAUGES, results)).toThrow();
	});
});

describe('reads that the contract answered', (): void => {
	it('lists only the gauges that returned true, treating a revert as false', async (): Promise<void> => {
		const client = clientReturning([
			{success: false, returnData: '0x'},
			{success: true, returnData: canCreate(false)},
			{success: true, returnData: canCreate(true)}
		]);
		const results = await readEligibility(client);

		expect(results[0].status).toBe('failure');
		expect(toCreatableGauges(GAUGES, results)).toEqual(['0x0000000000000000000000000000000000000003']);
	});

	it('leaves a vault whose totalAssets reverted without an amount', async (): Promise<void> => {
		const client = clientReturning([
			{success: true, returnData: '0x000000000000000000000000000000000000000000000000000000000000007b'},
			{success: false, returnData: '0x'},
			{success: true, returnData: '0x0000000000000000000000000000000000000000000000000000000000000000'}
		]);
		const results = await readTotalAssets(client);

		expect(collectTotalAssets(GAUGES, results)).toEqual({
			'0x0000000000000000000000000000000000000001': 123n,
			'0x0000000000000000000000000000000000000003': 0n
		});
	});
});
