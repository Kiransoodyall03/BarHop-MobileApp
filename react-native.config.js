// Google Sign-In is Android only (see src/services/googleSignin.ts). This keeps it
// out of the iPhone app AND out of React Native's generated component list. Excluding
// it only through expo.autolinking left a missing class in that list, and the app
// crashed at launch (build 5).
module.exports = {
  dependencies: {
    '@react-native-google-signin/google-signin': { platforms: { ios: null } },
  },
};
