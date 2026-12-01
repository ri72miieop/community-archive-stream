// Profile-page timelines. X retired UserTweets and UserTweetsAndReplies in
// 2026-08 and split them per tab; every one returns the same
// data.user.result.timeline.timeline payload, so they share one record type.
//
// https://x.com/i/api/graphql/<id>/UserOriginalsTimeline   (Posts tab)
// https://x.com/i/api/graphql/<id>/UserRepliesTimeline     (Replies tab)
// https://x.com/i/api/graphql/<id>/UserRepostsTimeline     (Reposts)
// https://x.com/i/api/graphql/<id>/UserHighlightsTweets    (Highlights tab)
// https://x.com/i/api/graphql/<id>/UserTweets              (retired 2026-08)
// https://x.com/i/api/graphql/<id>/UserTweetsAndReplies    (retired 2026-08)
const USER_TIMELINE_ENDPOINT =
  /\/graphql\/[^/]+\/(?:UserTweets(?:AndReplies)?|User(?:Originals|Replies|Reposts)Timeline|UserHighlightsTweets)(?:[?#]|$)/

export function isUserTimelineEndpoint(url: string): boolean {
  return USER_TIMELINE_ENDPOINT.test(url)
}
