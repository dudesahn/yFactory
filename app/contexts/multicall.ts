import {ContractFunctionExecutionError} from 'viem';

export type TMulticallResult<T> = {status: 'success'; result: T} | {status: 'failure'; error?: unknown};

/* 🔵 - Yearn Finance ******************************************************
 ** With allowFailure, a multicall batch whose request failed (an RPC outage
 ** or a rate limit) comes back as a failure for every call in it instead of
 ** an error. Those failures carry the error of the batch's own aggregate3
 ** call. A call that reverted carries its own function's error, and that is
 ** a real answer. Throw on a failed request, so SWR retries the read rather
 ** than caching the failures as answers.
 **************************************************************************/
export function throwIfRequestFailed(results: readonly TMulticallResult<unknown>[]): void {
	for (const result of results) {
		if (
			result.status === 'failure' &&
			result.error instanceof ContractFunctionExecutionError &&
			result.error.functionName === 'aggregate3'
		) {
			throw result.error;
		}
	}
}
