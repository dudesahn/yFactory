import {describe, expect, it} from 'vitest';

import {curveGaugeSchema} from './schema';

describe('curveGaugeSchema', (): void => {
	it('parses a gauge without the factory flag', (): void => {
		// Curve's getAllGauges started omitting `factory` on some gauges, which used to fail the whole response.
		const result = curveGaugeSchema.safeParse({
			name: 'PYUSD+crvUSD (0x625E…6200)',
			gauge: '0xf69fb60b79e463384b40dbfdfb633ab5a863c9a2',
			swap: '0x625e92624bc2d88619accc1788365a69767f6200',
			isPool: true
		});

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.gauge).toBe('0xf69Fb60B79E463384b40dbFDFB633AB5a863C9A2');
			expect(result.data.factory).toBeUndefined();
		}
	});
});
