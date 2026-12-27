// Google Sign-In is Android only (see src/services/googleSignin.ts) and needs excluding
// twice: here, or its missing button class crashes the iPhone app at launch (build 5),
// and in package.json expo.autolinking, or its Expo adapter breaks pod install.
module.exports = {
  dependencies: {
    '@react-native-google-signin/google-signin': { platforms: { ios: null } },
  },
};
