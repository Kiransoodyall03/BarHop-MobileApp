// Features whose server function isn't deployed yet, so they stay out of sight.
// Set one to true in the first release after its function goes live.
export const LIVE = {
  verify: false, // diditSession + diditWebhook
  leaderboard: false, // publishLeaderboard
  wrapped: false, // publishWrapped: monthly and yearly recaps (night cards work without it)
};
