// Shared external links. Owner: F (SCREENS & COPY).
import { Platform } from 'react-native';

const IOS = Platform.OS === 'ios';

export const PRIVACY_URL = 'https://barhopcreator.netlify.app/privacy';

// Company, contact and complaints details, kept on the Creator site.
export const CONTACT_URL = 'https://barhopcreator.netlify.app/legal';

// Each store rejects apps that name the other one, so all store copy comes from here.
export const STORE_NAME = IOS ? 'the App Store' : 'Google Play';

// Where a subscriber changes or cancels their plan. Both stores require this path.
export const SUBSCRIPTIONS_URL = IOS
  ? 'https://apps.apple.com/account/subscriptions'
  : 'https://play.google.com/store/account/subscriptions';

// The store listing the share-card QR code points to. Null on iPhone until the app has an App Store ID.
const APP_STORE_ID = process.env.EXPO_PUBLIC_APP_STORE_ID;
export const STORE_URL: string | null = IOS
  ? APP_STORE_ID ? `https://apps.apple.com/app/id${APP_STORE_ID}` : null
  : 'https://play.google.com/store/apps/details?id=com.barhop.mobile';
