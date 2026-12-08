import {useMemo} from 'react';
import Link from 'next/link';
import {useYearn} from 'app/contexts/useYearn';
import {useBalance} from 'app/hooks/useBalance';
import {getVaultName} from 'app/utils';
import useWallet from '@builtbymom/web3/contexts/useWallet';
import {formatAmount, isZero, toAddress, toNormalizedBN} from '@builtbymom/web3/utils';
import {ImageWithFallback} from '@yearn-finance/web-lib/components/ImageWithFallback';
import {ETH_TOKEN_ADDRESS, WETH_TOKEN_ADDRESS, WFTM_TOKEN_ADDRESS} from '@yearn-finance/web-lib/utils/constants';

import {RenderAmount} from './common/RenderAmount';

import type {ReactElement} from 'react';
import type {TYDaemonVault} from '@yearn-finance/web-lib/utils/schemas/yDaemonVaultsSchemas';

/* 🔵 - Yearn Finance ******************************************************
 ** Kong's forward (estimated) APR. Vaults without an estimate show a dash
 ** instead of falling back to a historical figure labelled as an estimate.
 **************************************************************************/
export function VaultForwardAPR({currentVault}: {currentVault: TYDaemonVault}): ReactElement {
	const {forwardAPR} = currentVault.apr;
	if (forwardAPR.type === '') {
		return (
			<div className={'flex flex-col text-right'}>
				<b className={'yearn--table-data-section-item-value text-neutral-400'}>{'-'}</b>
			</div>
		);
	}

	const hasZeroAPR = isZero(forwardAPR.netAPR) || Number(forwardAPR.netAPR.toFixed(2)) === 0;
	if (currentVault.chainID === 1 && forwardAPR.composite?.boost > 0) {
		// Kong's unboosted CRV APR. Dividing netAPR by the boost would also divide pool fees and other rewards.
		const baseCrvAPR = forwardAPR.composite.baseAPR;
		return (
			<span className={'tooltip'}>
				<div className={'flex flex-col text-right'}>
					<b
						className={
							'yearn--table-data-section-item-value underline decoration-neutral-600/30 decoration-dotted underline-offset-4 transition-opacity hover:decoration-neutral-600'
						}>
						<RenderAmount
							shouldHideTooltip
							value={forwardAPR.netAPR}
							symbol={'percent'}
							decimals={6}
						/>
					</b>
					<small className={'text-xs text-neutral-900'}>
						{`BOOST ${formatAmount(forwardAPR.composite.boost, 2, 2)}x`}
					</small>
					<span className={'tooltipLight bottom-full mb-1'}>
						<div
							className={
								'font-number w-fit border border-neutral-300 bg-neutral-100 p-1 px-2 text-center text-xxs text-neutral-900'
							}>
							<div className={'flex flex-col items-start justify-start text-left'}>
								<div
									className={
										'font-number flex w-full flex-row justify-between space-x-4 whitespace-nowrap text-neutral-400 md:text-xs'
									}>
									<p>{'• Base CRV APR '}</p>
									<RenderAmount
										shouldHideTooltip
										value={baseCrvAPR}
										symbol={'percent'}
										decimals={6}
									/>
								</div>

								<div
									className={
										'font-number flex w-full flex-row justify-between space-x-4 whitespace-nowrap text-neutral-400 md:text-xs'
									}>
									<p>{'• Boost '}</p>
									<p>{`${formatAmount(forwardAPR.composite.boost, 2, 2)} x`}</p>
								</div>
							</div>
						</div>
					</span>
				</div>
			</span>
		);
	}

	return (
		<div className={'flex flex-col text-right'}>
			<b className={'yearn--table-data-section-item-value'}>
				<RenderAmount
					shouldHideTooltip={hasZeroAPR}
					value={forwardAPR.netAPR}
					symbol={'percent'}
					decimals={6}
				/>
			</b>
		</div>
	);
}

export function VaultStakedAmount({currentVault}: {currentVault: TYDaemonVault}): ReactElement {
	const {getToken} = useWallet();

	const staked = useMemo((): bigint => {
		const vaultToken = getToken({chainID: currentVault.chainID, address: currentVault.address});
		if (currentVault.staking.available) {
			const stakingToken = getToken({chainID: currentVault.chainID, address: currentVault.staking.address});
			return vaultToken.balance.raw + stakingToken.balance.raw;
		}
		return vaultToken.balance.raw;
	}, [
		currentVault.address,
		currentVault.chainID,
		currentVault.staking.address,
		currentVault.staking.available,
		getToken
	]);

	return (
		<p
			className={`yearn--table-data-section-item-value ${
				isZero(staked) ? 'text-neutral-400' : 'text-neutral-900'
			}`}>
			<RenderAmount
				value={staked}
				symbol={currentVault.token.symbol}
				decimals={currentVault.token.decimals}
				options={{shouldDisplaySymbol: false, maximumFractionDigits: 4}}
			/>
		</p>
	);
}

/* 🔵 - Yearn Finance ******************************************************
 ** The vault's totalAssets in token units, read on-chain. A dash means the
 ** read has not succeeded yet, so a funded vault never shows as zero.
 **************************************************************************/
function VaultTotalAssets({currentVault}: {currentVault: TYDaemonVault}): ReactElement {
	const {totalAssets} = useYearn();
	const amount = totalAssets[toAddress(currentVault.address)];
	if (amount === undefined) {
		return <p className={'yearn--table-data-section-item-value text-neutral-400'}>{'-'}</p>;
	}
	return (
		<p className={'yearn--table-data-section-item-value'}>
			<RenderAmount
				value={Number(toNormalizedBN(amount, currentVault.token.decimals).normalized)}
				symbol={''}
				decimals={6}
				options={{
					shouldCompactValue: true,
					maximumFractionDigits: 2,
					minimumFractionDigits: 2
				}}
			/>
		</p>
	);
}

export function VaultsListRow({currentVault}: {currentVault: TYDaemonVault}): ReactElement {
	const balanceOfWant = useBalance({chainID: currentVault.chainID, address: currentVault.token.address});
	const balanceOfCoin = useBalance({chainID: currentVault.chainID, address: ETH_TOKEN_ADDRESS});
	const balanceOfWrappedCoin = useBalance({
		chainID: currentVault.chainID,
		address: toAddress(currentVault.token.address) === WFTM_TOKEN_ADDRESS ? WFTM_TOKEN_ADDRESS : WETH_TOKEN_ADDRESS //TODO: Create a wagmi Chain upgrade to add the chain wrapper token address
	});
	const vaultName = useMemo((): string => getVaultName(currentVault), [currentVault]);

	const availableToDeposit = useMemo((): bigint => {
		if (toAddress(currentVault.token.address) === WETH_TOKEN_ADDRESS) {
			// Handle ETH native coin
			return balanceOfWrappedCoin.raw + balanceOfCoin.raw;
		}
		if (toAddress(currentVault.token.address) === WFTM_TOKEN_ADDRESS) {
			// Handle FTM native coin
			return balanceOfWrappedCoin.raw + balanceOfCoin.raw;
		}
		return balanceOfWant.raw;
	}, [balanceOfCoin.raw, balanceOfWant.raw, balanceOfWrappedCoin.raw, currentVault.token.address]);

	return (
		<Link
			key={`${currentVault.address}`}
			target={'_blank'}
			href={`https://yearn.fi/vaults/${currentVault.chainID}/${toAddress(currentVault.address)}`}>
			<div className={'yearn--table-wrapper cursor-pointer transition-colors hover:bg-neutral-300'}>
				<div className={'flex max-w-[32px] flex-row items-center'}>
					<ImageWithFallback
						src={`${process.env.BASE_YEARN_CHAIN_URI}/${currentVault.chainID}/logo-32.png`}
						alt={`Chain ${currentVault.chainID}`}
						width={32}
						height={32}
					/>
				</div>
				<div className={'yearn--table-token-section -ml-4'}>
					<div className={'yearn--table-token-section-item'}>
						<div className={'yearn--table-token-section-item-image'}>
							<ImageWithFallback
								src={`${process.env.BASE_YEARN_ASSETS_URI}/${currentVault.chainID}/${currentVault.token.address}/logo-32.png`}
								alt={''}
								width={32}
								height={32}
							/>
						</div>
						<p>{vaultName}</p>
					</div>
				</div>

				<div className={'col-span-5 grid grid-cols-1 gap-0 md:grid-cols-8 md:gap-x-7'}>
					<div
						className={'yearn--table-data-section-item md:col-span-2'}
						datatype={'number'}>
						<p className={'yearn--table-data-section-item-label !font-aeonik'}>{'Estimated APR'}</p>
						<VaultForwardAPR currentVault={currentVault} />
					</div>

					<div
						className={'yearn--table-data-section-item md:col-span-2'}
						datatype={'number'}>
						<p className={'yearn--table-data-section-item-label !font-aeonik'}>{'Available'}</p>
						<p
							className={`yearn--table-data-section-item-value ${
								isZero(availableToDeposit) ? 'text-neutral-400' : 'text-neutral-900'
							}`}>
							<RenderAmount
								value={availableToDeposit}
								symbol={currentVault.token.symbol}
								decimals={currentVault.token.decimals}
								options={{shouldDisplaySymbol: false, maximumFractionDigits: 4}}
							/>
						</p>
					</div>

					<div
						className={'yearn--table-data-section-item md:col-span-2'}
						datatype={'number'}>
						<p className={'yearn--table-data-section-item-label !font-aeonik'}>{'Deposited'}</p>
						<VaultStakedAmount currentVault={currentVault} />
					</div>

					<div
						className={'yearn--table-data-section-item md:col-span-2'}
						datatype={'number'}>
						<p className={'yearn--table-data-section-item-label !font-aeonik'}>{'TVL'}</p>
						<div className={'flex flex-col text-right'}>
							<VaultTotalAssets currentVault={currentVault} />
							<small className={'text-xs text-neutral-900/40'}>
								<RenderAmount
									value={currentVault.tvl?.tvl}
									symbol={'USD'}
									decimals={0}
									options={{
										shouldCompactValue: true,
										maximumFractionDigits: 2,
										minimumFractionDigits: 0
									}}
								/>
							</small>
						</div>
					</div>
				</div>
			</div>
		</Link>
	);
}
