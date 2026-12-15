import { loadEnv } from 'vite';
import { configDefaults, defineConfig } from 'vitest/config';

const isIntegrationRun = process.argv.some((arg) => arg.includes('tests/integration'));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode === 'test' ? 'test' : mode, process.cwd(), '');
  Object.assign(process.env, env);

  return {
    test: {
      exclude: isIntegrationRun
        ? [...configDefaults.exclude]
        : [...configDefaults.exclude, 'tests/integration/**'],
    },
  };
});
