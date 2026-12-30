import base from './playwright.config.ts';

export default { ...base, testMatch: 'shots.spec.ts', use: { ...base.use, baseURL: 'http://127.0.0.1:4392', actionTimeout: 45_000, navigationTimeout: 90_000 }, webServer: { command: 'node --import tsx e2e/shots-server.ts 4392', url: 'http://127.0.0.1:4392/api/health', timeout: 240_000, reuseExistingServer: false, stdout: 'pipe' } };
