// Expo's default config plus the debug IDs Sentry needs to match source maps to a crash.
const { getSentryExpoConfig } = require('@sentry/react-native/metro');

module.exports = getSentryExpoConfig(__dirname);
