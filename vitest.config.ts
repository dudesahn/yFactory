import path from 'node:path';
import {defineConfig} from 'vitest/config';

export default defineConfig({
	resolve: {
		alias: {app: path.resolve(__dirname, 'app')}
	},
	test: {
		environment: 'node',
		server: {
			deps: {
				// web-lib's ESM build imports package directories, which Node's resolver rejects.
				inline: ['@yearn-finance/web-lib', '@builtbymom/web3']
			}
		}
	}
});
