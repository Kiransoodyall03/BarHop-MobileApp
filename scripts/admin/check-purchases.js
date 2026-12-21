// check-purchases.js: which RevenueCat key each phone uses, and when the paywall
// may promise a free trial. Runs src/services/purchasesModule.ts with a fake SDK.
//    node scripts/admin/check-purchases.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const FILE = path.join(__dirname, '..', '..', 'src', 'services', 'purchasesModule.ts');
const js = ts.transpileModule(fs.readFileSync(FILE, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = 'appl_test';
process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY = 'goog_test';

const week = { price: 0, periodUnit: 'WEEK', periodNumberOfUnits: 1 };
const pkg = (identifier, product) => ({ product: { identifier, introPrice: null, defaultOption: null, ...product } });

function load(os, packages, eligibility) {
  const sdk = {
    INTRO_ELIGIBILITY_STATUS: { INTRO_ELIGIBILITY_STATUS_ELIGIBLE: 2 },
    default: {
      configure: ({ apiKey }) => { sdk.key = apiKey; },
      getCustomerInfo: async () => ({ entitlements: { active: {} } }),
      getOfferings: async () => ({ current: { availablePackages: packages } }),
      checkTrialOrIntroductoryPriceEligibility: eligibility,
    },
  };
  const fakes = { 'react-native': { Platform: { OS: os } }, 'react-native-purchases': sdk };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', js)((name) => fakes[name], module, module.exports);
  module.exports.initPurchases('u1');
  return { ...module.exports, key: sdk.key };
}

(async () => {
  const apple = [pkg('fresh', { introPrice: week }), pkg('used', { introPrice: week }), pkg('discount', { introPrice: { ...week, price: 9 } }), pkg('none', {})];
  const ios = load('ios', apple, async () => ({ fresh: { status: 2 }, used: { status: 1 }, discount: { status: 2 }, none: { status: 3 } }));
  assert.equal(ios.key, 'appl_test');
  assert.equal(ios.getFreeTrialDays(apple[0]), null, 'no promise before eligibility is known');
  assert.equal((await ios.getProPackages()).length, 4);
  assert.deepEqual(apple.map(ios.getFreeTrialDays), [7, null, null, null]);

  const offline = load('ios', apple, async () => { throw new Error('offline'); });
  assert.equal((await offline.getProPackages()).length, 4, 'an eligibility failure must not hide the plans');
  assert.equal(offline.getFreeTrialDays(apple[0]), null);

  const google = [pkg('trial', { defaultOption: { freePhase: { billingPeriod: { unit: 'DAY', value: 7 } } } }), pkg('plain', {})];
  const android = load('android', google, () => assert.fail('Apple-only call on Android'));
  assert.equal(android.key, 'goog_test');
  await android.getProPackages();
  assert.deepEqual(google.map(android.getFreeTrialDays), [7, null]);
  console.log('check-purchases: all assertions passed');
})().catch((e) => { console.error(e); process.exit(1); });
