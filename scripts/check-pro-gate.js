#!/usr/bin/env node
// Runs the real useConsumerSubscription with fake native modules: no store key means
// no Pro upsell, no swipe limit and no ad cards.  node scripts/check-pro-gate.js
const fs = require('fs');
const path = require('path');
const Module = require('module');
const assert = require('assert');
const ts = require('typescript');

const compile = (module, file) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText,
    file
  );
require.extensions['.ts'] = compile;

let OS;
let profile;
const fakes = {
  react: { useSyncExternalStore: (_subscribe, get) => get() },
  'react-native': { Platform: { get OS() { return OS; } } },
  'react-native-purchases': {},
  'react-native-google-mobile-ads': { TestIds: { NATIVE: 'test', REWARDED: 'test' } },
  '../context/AuthContext': { useAuth: () => ({ profile }) },
};
const load = Module._load;
Module._load = (id, ...rest) => fakes[id] ?? load(id, ...rest);
global.__DEV__ = false;

const src = path.join(__dirname, '..', 'src');
function subscription(os, env, tier) {
  for (const k of Object.keys(process.env)) if (/^EXPO_PUBLIC_/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  OS = os;
  profile = { consumerTier: tier };
  for (const k of Object.keys(require.cache)) if (k.startsWith(src)) delete require.cache[k];
  return require(path.join(src, 'hooks', 'useConsumerSubscription.ts')).useConsumerSubscription();
}
const pick = ({ isPro, showPro, hasUnlimitedSwipes, showAds }) => ({ isPro, showPro, hasUnlimitedSwipes, showAds });

const ANDROID = { EXPO_PUBLIC_REVENUECAT_ANDROID_KEY: 'k', EXPO_PUBLIC_ADMOB_NATIVE_AD_UNIT: 'u' };
const IOS = { EXPO_PUBLIC_REVENUECAT_IOS_KEY: 'k', EXPO_PUBLIC_ADMOB_IOS_NATIVE_AD_UNIT: 'u' };
const FREE = { isPro: false, showPro: true, hasUnlimitedSwipes: false, showAds: true };
const PRO = { isPro: true, showPro: true, hasUnlimitedSwipes: true, showAds: false };

// The Android keys are set too, so a mix-up between the platforms fails here.
assert.deepStrictEqual(pick(subscription('ios', ANDROID, 'free')), { isPro: false, showPro: false, hasUnlimitedSwipes: true, showAds: false });
assert.deepStrictEqual(pick(subscription('ios', ANDROID, 'pro')), PRO);
assert.deepStrictEqual(pick(subscription('ios', IOS, 'free')), FREE);
assert.deepStrictEqual(pick(subscription('android', ANDROID, 'free')), FREE);
assert.deepStrictEqual(pick(subscription('android', ANDROID, 'pro')), PRO);
console.log('PASS: 5 Pro gate cases');
