import { existsSync } from 'node:fs';
import { chromium, defineConfig } from '@playwright/test';

const BACKEND_PORT = Number(process.env.E2E_BACKEND_PORT || '3101');
const FRONTEND_PORT = Number(process.env.E2E_FRONTEND_PORT || '3100');
const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;
const FRONTEND_URL = `http://127.0.0.1:${FRONTEND_PORT}`;

function resolveChromiumExecutable(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  try {
    const bundled = chromium.executablePath();
    if (bundled && existsSync(bundled)) {
      return undefined;
    }
  } catch {
    // Fall back to system Chrome when Playwright's exact revision is not installed locally
  }
  const systemCandidates = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return systemCandidates.find((candidate) => existsSync(candidate));
}

const executablePath = resolveChromiumExecutable();
const useProdServer = process.env.E2E_USE_PROD_SERVER === '1' && existsSync('.next/BUILD_ID');

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 90_000,
  expect: {
    timeout: 20_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  use: {
    baseURL: FRONTEND_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        headless: true,
        launchOptions: {
          ...(executablePath ? { executablePath } : {}),
          args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-webgl'],
        },
      },
    },
  ],
  webServer: [
    {
      command: 'node ../tests/e2e/helpers/playwright-backend-server.mjs',
      url: `${BACKEND_URL}/healthz`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        E2E_BACKEND_PORT: String(BACKEND_PORT),
      },
    },
    {
      command: useProdServer
        ? `npx next start -H 127.0.0.1 -p ${FRONTEND_PORT}`
        : `npx next dev -H 127.0.0.1 -p ${FRONTEND_PORT}`,
      url: FRONTEND_URL,
      reuseExistingServer: false,
      timeout: 90_000,
      env: {
        ...process.env,
        BACKEND_URL,
        NEXT_TELEMETRY_DISABLED: '1',
      },
    },
  ],
});
