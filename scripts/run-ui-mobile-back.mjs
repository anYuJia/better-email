process.env.BETTER_EMAIL_UI_MOBILE_BACK = '1';
process.env.BETTER_EMAIL_UI_CAPTURE_DIR ??= '/tmp/better-email-ui-mobile-back';
await import('./run-ui-smoke.mjs');
