import {useCallback, useMemo, useState} from 'react';
import {VAULT_FACTORY_ABI} from 'app/abi/vaultFactory.abi';
import {createNewVaultsAndStrategies, gasOfCreateNewVaultsAndStrategies} from 'app/actions';
import {VaultListFactory} from 'app/components/VaultListFactory';
import {filterCreatableGauges, toEligibilityCandidates} from 'app/contexts/curveGauges';
import {useCurve} from 'app/contexts/useCurve';
import {useYearn} from 'app/contexts/useYearn';
import {Dropdown} from 'app/GaugeDropdown';
import {YFACTORY_SUPPORTED_NETWORK} from 'app/utils';
import useSWR from 'swr';
import {useWeb3} from '@builtbymom/web3/contexts/useWeb3';
import {useAsyncTrigger} from '@builtbymom/web3/hooks/useAsyncTrigger';
import {formatAmount, formatPercent, isZeroAddress, toAddress} from '@builtbymom/web3/utils';
import {decodeAsBoolean, decodeAsString} from '@builtbymom/web3/utils/decoder';
import {defaultTxStatus} from '@builtbymom/web3/utils/wagmi/transaction';
import {getNetwork} from '@builtbymom/web3/utils/wagmi/utils';
import {erc20ABI, multicall} from '@wagmi/core';
import {Button} from '@yearn-finance/web-lib/components/Button';
import {ImageWithFallback} from '@yearn-finance/web-lib/components/ImageWithFallback';
import {Renderable} from '@yearn-finance/web-lib/components/Renderable';
import {toast} from '@yearn-finance/web-lib/components/yToast';
import {IconLinkOut} from '@yearn-finance/web-lib/icons/IconLinkOut';
import {VAULT_FACTORY_ADDRESS, ZERO_ADDRESS} from '@yearn-finance/web-lib/utils/constants';

import type {TGaugeOption} from 'app/GaugeDropdown';
import type {ReactElement} from 'react';
import type {TAddress} from '@builtbymom/web3/types';

type TGaugeDisplayData = {
	name: string;
	symbol: string;
	poolAddress: TAddress;
	gaugeAddress: TAddress;
};

const defaultOption: TGaugeOption = {
	label: '',
	value: {
		name: '',
		tokenAddress: ZERO_ADDRESS,
		poolAddress: ZERO_ADDRESS,
		gaugeAddress: ZERO_ADDRESS,
		APY: 0
	},
	apyRange: [0, 0]
};

function formatAPY(value: number): string {
	return formatPercent(value, 2, 2, 1_000_000);
}

/* 🔵 - Yearn Finance ******************************************************
 ** Only a vault for a gauge with no already created vault can be created.
 ** Ask the factory which of the candidate gauges are still open.
 **************************************************************************/
async function fetchCreatableGauges([, ...gaugeAddresses]: string[]): Promise<TAddress[]> {
	const results = await multicall({
		contracts: gaugeAddresses.map(gaugeAddress => ({
			address: VAULT_FACTORY_ADDRESS,
			abi: VAULT_FACTORY_ABI,
			functionName: 'canCreateVaultPermissionlessly' as const,
			args: [toAddress(gaugeAddress)]
		})),
		chainId: YFACTORY_SUPPORTED_NETWORK
	});
	return gaugeAddresses
		.filter((_gaugeAddress, index): boolean => decodeAsBoolean(results[index]))
		.map((gaugeAddress): TAddress => toAddress(gaugeAddress));
}

function Factory(): ReactElement {
	const {mutateVaultList} = useYearn();
	const {provider, isActive, address, chainID} = useWeb3();
	const isOnFactoryNetwork = chainID === YFACTORY_SUPPORTED_NETWORK;
	const {gauges} = useCurve();
	const [gaugeDisplayData, set_gaugeDisplayData] = useState<TGaugeDisplayData | undefined>(undefined);
	const [isLoadingGaugeDisplay, set_isLoadingGaugeDisplay] = useState(false);
	const [estimate, set_estimate] = useState(0n);
	const [selectedOption, set_selectedOption] = useState(defaultOption);
	const [hasError, set_hasError] = useState(false);
	const [txStatus, set_txStatus] = useState(defaultTxStatus);

	/* 🔵 - Yearn Finance ******************************************************
	 ** The eligibility check is keyed on the candidate gauge addresses only,
	 ** so it runs once per gauge list. Its result is joined with the latest
	 ** gauges, which keeps base and reward APYs that arrive after it.
	 **************************************************************************/
	const eligibilityKey = useMemo((): string[] | null => {
		const candidates = toEligibilityCandidates(gauges);
		return candidates.length ? ['canCreateVaultPermissionlessly', ...candidates] : null;
	}, [gauges]);
	const {data: creatableGauges, mutate: mutateCreatableGauges} = useSWR(eligibilityKey, fetchCreatableGauges, {
		revalidateOnFocus: false
	});
	const filteredGauges = useMemo(() => filterCreatableGauges(gauges, creatableGauges), [gauges, creatableGauges]);

	/* 🔵 - Yearn Finance ******************************************************
	 ** We need to create the possible elements for the dropdown by removing all
	 ** the extra impossible gauges and formating them to the expected
	 ** TDropdownGaugeOption type
	 **************************************************************************/
	const gaugesOptions = useMemo((): TGaugeOption[] => {
		return filteredGauges.map(
			(gauge): TGaugeOption => ({
				label: gauge.name,
				icon: (
					<ImageWithFallback
						src={`${process.env.BASE_YEARN_ASSETS_URI}/1/${toAddress(gauge.swap_token)}/logo-32.png`}
						alt={gauge.name}
						width={32}
						height={32}
					/>
				),
				value: {
					name: gauge.name,
					tokenAddress: toAddress(gauge.swap_token),
					poolAddress: toAddress(gauge.swap),
					gaugeAddress: toAddress(gauge.gauge),
					APY: gauge.yield.totalAPY[0]
				},
				apyRange: gauge.yield.totalAPY
			})
		);
	}, [filteredGauges]);

	const selectedGaugeYield = useMemo(
		() => filteredGauges.find(gauge => toAddress(gauge.gauge) === toAddress(gaugeDisplayData?.gaugeAddress))?.yield,
		[filteredGauges, gaugeDisplayData?.gaugeAddress]
	);

	/* 🔵 - Yearn Finance ******************************************************
	 ** Name and symbol from the Curve API are not the one we want to display.
	 ** We need to fetch the name and symbol from the gauge contract.
	 **************************************************************************/
	useAsyncTrigger(async (): Promise<void> => {
		set_isLoadingGaugeDisplay(true);
		const baseContract = {
			address: selectedOption.value.gaugeAddress,
			abi: erc20ABI
		};
		const results = await multicall({
			contracts: [
				{...baseContract, functionName: 'name'},
				{...baseContract, functionName: 'symbol'}
			],
			chainId: YFACTORY_SUPPORTED_NETWORK
		});

		const name = decodeAsString(results[0]);
		const symbol = decodeAsString(results[1]);
		set_gaugeDisplayData({
			name: name.replace('Curve.finance', '').replace('Gauge Deposit', '') || selectedOption.value.name,
			symbol: symbol.replace('-gauge', '').replace('-f', '') || selectedOption.value.name,
			poolAddress: selectedOption.value.poolAddress,
			gaugeAddress: selectedOption.value.gaugeAddress
		});
		set_isLoadingGaugeDisplay(false);
	}, [selectedOption]);

	/* 🔵 - Yearn Finance ******************************************************
	 ** Perform a smartContract call to the ZAP contract to get the expected
	 ** out for a given in/out pair with a specific amount.
	 **************************************************************************/
	useAsyncTrigger(async (): Promise<void> => {
		// The factory is on mainnet only, so an estimate from another chain would be meaningless.
		if (!isActive || !isOnFactoryNetwork || toAddress(selectedOption.value.gaugeAddress) === ZERO_ADDRESS) {
			return;
		}

		set_hasError(false);
		try {
			set_estimate(
				await gasOfCreateNewVaultsAndStrategies({
					connector: provider,
					chainID: YFACTORY_SUPPORTED_NETWORK,
					contractAddress: VAULT_FACTORY_ADDRESS,
					gaugeAddress: selectedOption.value.gaugeAddress
				})
			);
		} catch (error) {
			const err = error as {reason: string; code: string};
			if (err.code === 'UNPREDICTABLE_GAS_LIMIT') {
				toast({
					type: 'warning',
					content: (err?.reason || '').replace('execution reverted: ', '')
				});
			} else {
				toast({
					type: 'error',
					content: (err?.reason || '').replace('execution reverted: ', '')
				});
				set_hasError(true);
			}
			set_estimate(0n);
		}
	}, [isActive, isOnFactoryNetwork, provider, selectedOption.value.gaugeAddress]);

	/* 🔵 - Yearn Finance ******************************************************
	 ** Say why there is no gas estimate yet. Deploying from another chain
	 ** still works, since the wallet is asked to switch to Ethereum first.
	 **************************************************************************/
	const deployHint = useMemo((): string => {
		if (!address) {
			return 'Connect a wallet to deploy';
		}
		if (!isOnFactoryNetwork) {
			return 'Switch your wallet to Ethereum to deploy';
		}
		if (toAddress(selectedOption.value.gaugeAddress) === ZERO_ADDRESS) {
			return 'Select a Curve pool to deploy';
		}
		return `Est. gas ${formatAmount(Number(estimate), 0, 0)}`;
	}, [address, isOnFactoryNetwork, selectedOption.value.gaugeAddress, estimate]);

	const onCreateNewVault = useCallback(async (): Promise<void> => {
		const result = await createNewVaultsAndStrategies({
			connector: provider,
			chainID: YFACTORY_SUPPORTED_NETWORK,
			contractAddress: VAULT_FACTORY_ADDRESS,
			gaugeAddress: selectedOption.value.gaugeAddress,
			statusHandler: set_txStatus
		});
		if (result.isSuccessful) {
			await setTimeout(async (): Promise<void> => {
				await Promise.all([mutateCreatableGauges(), mutateVaultList()]);
			}, 1000);
		}
	}, [mutateCreatableGauges, mutateVaultList, provider, selectedOption.value.gaugeAddress]);

	function loadingFallback(): ReactElement {
		return (
			<div className={'flex h-10 items-center bg-neutral-200 p-2 pl-5 text-neutral-600'}>
				<span className={'loader'} />
			</div>
		);
	}

	return (
		<section className={'px-4 pt-20'}>
			<div className={'mb-4 w-full bg-neutral-100 p-4 md:p-8'}>
				<div
					aria-label={'new vault card title'}
					className={'flex flex-col pb-8'}>
					<h2 className={'pb-4 text-3xl font-bold'}>{'Create new Vault'}</h2>
					<div className={'w-full md:w-7/12'}>
						<p>
							{
								'Deploy a new auto-compounding yVault for any Curve pool with an active liquidity gauge. All factory-deployed vaults have no management fees and a flat 10% performance fee. Permissionless finance just got permissionless-er. To learn more, check our '
							}
							<a
								href={'https://docs.yearn.fi/developers/v2/vault-factory'}
								target={'_blank'}
								className={'text-neutral-900 underline'}
								rel={'noreferrer'}>
								{'docs'}
							</a>
							{'.'}
						</p>
					</div>
				</div>

				<div
					aria-label={'Available Curve pools'}
					className={'flex flex-col pb-[52px]'}>
					<div className={'grid grid-cols-1 gap-x-0 gap-y-5 md:grid-cols-6 md:gap-x-8'}>
						<div className={'yearn--input relative z-10 col-span-3'}>
							<p className={'!text-neutral-600'}>{'Available Curve pools'}</p>
							<Dropdown
								placeholder={'Select Curve Pool'}
								options={gaugesOptions}
								selected={selectedOption}
								onSelect={set_selectedOption}
							/>
						</div>

						<div className={'col-span-3 w-full space-y-1'}>
							<p className={'text-neutral-600'}>{'Est. APY'}</p>
							<Renderable
								shouldRender={!isLoadingGaugeDisplay}
								fallback={loadingFallback()}>
								<div
									className={
										'flex h-10 flex-row items-center justify-between bg-neutral-200 p-2 font-mono'
									}>
									<Renderable shouldRender={!!gaugeDisplayData}>
										<p className={'overflow-hidden text-ellipsis text-neutral-600'}>
											{formatAPY(selectedGaugeYield?.totalAPY[0] || 0)}
											&nbsp; &rarr; &nbsp;
											{formatAPY(selectedGaugeYield?.totalAPY[1] || 0)}
										</p>
									</Renderable>
								</div>
								<Renderable shouldRender={!!gaugeDisplayData && !!selectedGaugeYield}>
									<p className={'font-number text-xs text-neutral-600'}>
										{`Base ${formatAPY(selectedGaugeYield?.baseAPY || 0)} · CRV ${formatAPY(
											selectedGaugeYield?.crvAPY[0] || 0
										)} → ${formatAPY(selectedGaugeYield?.crvAPY[1] || 0)}`}
										{selectedGaugeYield?.rewards.length
											? ` · Rewards ${selectedGaugeYield.rewards
													.map(
														(reward): string => `${reward.symbol} ${formatAPY(reward.apy)}`
													)
													.join(', ')}`
											: ''}
									</p>
								</Renderable>
							</Renderable>
						</div>

						<div className={'col-span-3 w-full space-y-1'}>
							<p className={'text-neutral-600'}>{'Vault name'}</p>
							<Renderable
								shouldRender={!isLoadingGaugeDisplay}
								fallback={loadingFallback()}>
								<div className={'h-10 bg-neutral-200 p-2 text-neutral-600'}>
									{!gaugeDisplayData?.name ? '' : `Curve ${gaugeDisplayData.name} Factory`}
								</div>
							</Renderable>
						</div>

						<div className={'col-span-3 w-full space-y-1'}>
							<p className={'text-neutral-600'}>{'Symbol'}</p>
							<Renderable
								shouldRender={!isLoadingGaugeDisplay}
								fallback={loadingFallback()}>
								<div className={'h-10 bg-neutral-200 p-2 text-neutral-600'}>
									{!gaugeDisplayData?.symbol ? '' : `yvCurve-${gaugeDisplayData.symbol}-f`}
								</div>
							</Renderable>
						</div>

						<div className={'col-span-3 w-full space-y-1'}>
							<p className={'text-neutral-600'}>{'Pool address'}</p>
							<Renderable
								shouldRender={!isLoadingGaugeDisplay}
								fallback={loadingFallback()}>
								<div
									className={
										'flex h-10 flex-row items-center justify-between bg-neutral-200 p-2 font-mono'
									}>
									<Renderable shouldRender={!!gaugeDisplayData}>
										<p className={'overflow-hidden text-ellipsis text-neutral-600'}>
											{!gaugeDisplayData?.poolAddress ||
											isZeroAddress(gaugeDisplayData?.poolAddress)
												? '-'
												: toAddress(gaugeDisplayData?.poolAddress)}
										</p>
										<a
											href={`${
												getNetwork(YFACTORY_SUPPORTED_NETWORK)?.defaultBlockExplorer
											}/address/${toAddress(gaugeDisplayData?.poolAddress)}`}
											target={'_blank'}
											rel={'noreferrer'}
											className={'ml-4 cursor-pointer text-neutral-900'}>
											<IconLinkOut className={'size-6'} />
										</a>
									</Renderable>
								</div>
							</Renderable>
						</div>

						<div className={'col-span-3 w-full space-y-1'}>
							<p className={'text-neutral-600'}>{'Gauge address'}</p>
							<Renderable
								shouldRender={!isLoadingGaugeDisplay}
								fallback={loadingFallback()}>
								<div
									className={
										'flex h-10 flex-row items-center justify-between bg-neutral-200 p-2 font-mono'
									}>
									<Renderable shouldRender={!!gaugeDisplayData}>
										<p className={'overflow-hidden text-ellipsis text-neutral-600'}>
											{!gaugeDisplayData?.gaugeAddress ||
											isZeroAddress(gaugeDisplayData?.gaugeAddress)
												? '-'
												: toAddress(gaugeDisplayData?.gaugeAddress)}
										</p>
										<a
											href={`${
												getNetwork(YFACTORY_SUPPORTED_NETWORK)?.defaultBlockExplorer
											}/address/${toAddress(gaugeDisplayData?.gaugeAddress)}`}
											target={'_blank'}
											rel={'noreferrer'}
											className={'ml-4 cursor-pointer text-neutral-900'}>
											<IconLinkOut className={'size-6'} />
										</a>
									</Renderable>
								</div>
							</Renderable>
						</div>

						<div className={'col-span-3 w-full space-y-1'}>
							<p className={'text-neutral-600'}>&nbsp;</p>
							<div
								aria-label={'actions'}
								className={'flex flex-row items-center space-x-6'}>
								<div>
									<Button
										onClick={onCreateNewVault}
										isBusy={txStatus.pending}
										isDisabled={
											!isActive || selectedOption.value.gaugeAddress === ZERO_ADDRESS || hasError
										}
										className={'w-full'}>
										{'Create new Vault'}
									</Button>
								</div>
								<div>
									<p className={'font-number text-xs'}>{deployHint}</p>
								</div>
							</div>
						</div>
					</div>
				</div>
			</div>

			<VaultListFactory />
		</section>
	);
}

export default Factory;
