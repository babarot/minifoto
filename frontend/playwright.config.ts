import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  // A test that passes the second time is broken all the same
  retries: 0,
  reporter: 'list',
  // Every test runs in both languages: a word can be too long in one of them
  projects: Object.entries({
    iphone: devices['iPhone 15'],
    android: devices['Pixel 7'],
    'mac-safari': devices['Desktop Safari'],
    'mac-chrome': devices['Desktop Chrome'],
  }).flatMap(([name, device]) =>
    ['ja-JP', 'en-US'].map((locale) => ({ name: `${name}-${locale.slice(0, 2)}`, use: { ...device, locale } })),
  ),
})
