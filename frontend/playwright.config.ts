import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  // A test that passes the second time is broken all the same
  retries: 0,
  // For what is waited for. A busy machine takes longer than the usual 5 seconds
  expect: { timeout: 10_000 },
  reporter: 'list',
  // The tests run in both languages: a word can be too long in one of them.
  // Those of the grid by itself show no words, and once is enough
  projects: Object.entries({
    iphone: devices['iPhone 15'],
    android: devices['Pixel 7'],
    'mac-safari': devices['Desktop Safari'],
    'mac-chrome': devices['Desktop Chrome'],
  }).flatMap(([name, device]) =>
    ['ja-JP', 'en-US'].map((locale) => ({
      name: `${name}-${locale.slice(0, 2)}`,
      use: { ...device, locale },
      testIgnore: locale === 'ja-JP' ? ['choose.spec.ts', 'cover.spec.ts', 'grid.spec.ts', 'pinch.spec.ts', 'pinch-large.spec.ts', 'video-ends.spec.ts', 'video-fails.spec.ts', 'video-hand.spec.ts', 'viewer-close.spec.ts', 'viewer-list.spec.ts', 'viewer-move.spec.ts', 'viewer-pull.spec.ts', 'viewer-strip.spec.ts', 'viewer-strip-large.spec.ts', 'viewer-track.spec.ts', 'viewer-original.spec.ts', 'viewer-zoom.spec.ts', 'zoom.spec.ts'] : [],
    })),
  ),
})
