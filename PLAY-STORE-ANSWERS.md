# Play Store form answers

Written 2026-12-23 from the code of the live build (1.3.0, commit e85dbb9) and the next release. Google's form must cover every version on Play, and these answers fit both.

Replaces the table in `DEPLOYMENT-READINESS.md` section 6.4, which leaves out ads, chat, photos and purchases.

## Data safety

**First questions**

| Question | Answer |
|---|---|
| Does the app collect or share the listed types of data? | Yes |
| Is all of it encrypted in transit? | Yes |
| How can people create an account? | Username and password; OAuth (Google) |
| Link to delete an account | `https://barhopcreator.netlify.app/delete-account` |

**Data types.** Tick only these. Answer **No** to "processed ephemerally" for all of them: the old form said Yes, which is why the store page showed "No data collected". Remove **Phone number**, **User payment info**, **Videos** and **Other user-generated content**, which were ticked before: the app collects none of them.

"Shared" is Yes only where Google's own ads tool (AdMob) sends the data on. Showing something to your squad or friends doesn't count as sharing, because the user chooses it. Firebase, Expo, Sentry and RevenueCat don't count either, because they work for us.

| Data type | Shared | Required? | Why it is collected |
|---|---|---|---|
| Approximate location | Yes | Required | App functionality, Personalization, Analytics, Advertising, Fraud prevention |
| Precise location | No | Optional | App functionality, Personalization |
| Name | No | Required | App functionality, Account management |
| Email address | No | Required | App functionality, Account management |
| User IDs | No | Required | App functionality, Account management |
| Sexual orientation (LGBTQ+ venue interest, synced only with consent) | No | Optional | Personalization |
| Other info (date of birth; gender and dietary preferences if given) | No | Required | App functionality, Personalization, Fraud prevention |
| Purchase history | No | Required | App functionality, Analytics |
| Other in-app messages (squad chat) | No | Optional | App functionality |
| Photos | No | Optional | App functionality |
| App interactions | Yes | Required | App functionality, Personalization, Analytics, Advertising, Fraud prevention |
| Other actions (swipes, likes, check-ins) | No | Required | App functionality, Personalization, Analytics |
| Crash logs | Yes | Required | Analytics, Advertising, Fraud prevention |
| Diagnostics | Yes | Required | Analytics, Advertising, Fraud prevention |
| Device or other IDs (advertising ID, push token) | Yes | Required | App functionality, Analytics, Advertising, Fraud prevention |

For every "Yes" under Shared, the reasons for sharing are **Analytics, Advertising or marketing, and Fraud prevention, security and compliance**.

Judgement calls:
- **Contacts** is left out, because the app never reads the phone's address book. Friends are added inside BarHop by code.
- **ID verification (Didit)** is left out, because it is switched off. Add it before switching it on.

## Other pages

| Page | Answer |
|---|---|
| Privacy policy | `https://barhopcreator.netlify.app/privacy` |
| Target age | 18 and over only, with the box that restricts minors ticked |
| Ads | Yes |
| Content rating | Alcohol is referred to: yes. People can interact: yes. Location is shared with other users: yes. Digital purchases: yes. |
| Description | Change "Upgrade to Pro or Elite" to "Upgrade to Pro" |

## Location permissions form (due 27 January 2027)

- **Tick only:** Live tracking. Nearby venues work with approximate location, and the app hands directions to Google Maps or Uber.
- **Reason (468 characters):**

> BarHop's squad map shows friends where each other are in real time on a night out, so they can meet up and move between bars together. Pins must be accurate to about 100 metres. Approximate location covers about 3 square km, so friends would appear at the wrong bar. The location button suits one-time actions, but pins must update continuously while the map is open. Tracking stops when the user leaves the screen or closes the app, and only their squad sees the pin.

- Google wants the feature to be promoted in the listing, so add this to the full description:

> 🧭 Find your squad
> On a night out together? With your permission, your squad can see where you are on the map while you have it open, so nobody gets left behind.

- **When 1.4.0 is uploaded:** also tick Geofencing, for automatic nights. That needs the separate background location declaration and its video.

## Background location declaration (send with 1.4.0)

Play Console → App content → Sensitive app permissions → Location permissions. Google reviews **one feature only** and rejects a form that names more, so name only automatic nights.

**What is the main purpose of your app?**

> BarHop helps adults in South Africa find bars and clubs, plan a night out with friends, and keep a record of the places they went.

**Why does your app need access to the location in the background?**

> Automatic nights records the bars a user visits on a night out. When the user arrives at a bar listed in BarHop and stays about 15 minutes, the app adds that bar to their night and tells them they can now post a photo there. This happens while the phone is in a pocket and the app is closed, because people don't open an app at every stop. With foreground access only, a stop is recorded only if the user opens BarHop there, so most of the night would be missing. The feature is off until the user reads our notice and turns it on. We save the bar, the night and the times, never coordinates. LGBTQ+ and adult venues are never recorded. Users can turn it off at any time. Location is not used for ads by this feature.

**Video** (30 seconds or less, unlisted YouTube link, recorded on an Android phone, with captions)

| Seconds | Show | Caption |
|---|---|---|
| 0-3 | Open BarHop, tap the map | Opening BarHop |
| 3-11 | The "Build your year in nightlife" notice, all of the text readable | Notice shown before any permission |
| 11-17 | Tap "Turn on automatic nights", then "Allow all the time" | The user chooses to turn it on |
| 17-24 | Close the app; the "Your camera is open" notification arrives at a bar | 15 minutes later, app closed |
| 24-30 | Tap the notification and show the bar on the map | The visit was recorded automatically |

The notice only opens by itself the first time, so use a fresh install. The 17-24 part has to be filmed at a listed bar in Johannesburg.

**Add to the full description** (Google wants background location mentioned there):

> 🌙 Automatic nights
> Turn this on and BarHop collects location data to record the bars you visit and unlock photo posts there, even when the app is closed or not in use. It's optional, and you can turn it off at any time.

**Also check:** App content → App access has a working test login, because Google rejects what it can't try.

**Risk:** Google counts entertainment and convenience as minor benefits, and asks whether the app would work without background location. If it refuses, set `isAndroidBackgroundLocationEnabled` to false in `app.json` and send a new build: the app then offers Check in only. Google also wants builds with the permission removed from every test track.

Rules: [background location](https://support.google.com/googleplay/android-developer/answer/9799150), [notice and consent](https://support.google.com/googleplay/android-developer/answer/11150561), [review time](https://support.google.com/googleplay/android-developer/answer/9214102).

Sources: [location form rules](https://support.google.com/googleplay/android-developer/answer/17033915), [Data safety rules](https://support.google.com/googleplay/android-developer/answer/10787469), [AdMob disclosure](https://developers.google.com/admob/android/privacy/play-data-disclosure), [RevenueCat guide](https://www.revenuecat.com/docs/platform-resources/google-platform-resources/google-plays-data-safety), [account deletion](https://support.google.com/googleplay/android-developer/answer/13327111).
