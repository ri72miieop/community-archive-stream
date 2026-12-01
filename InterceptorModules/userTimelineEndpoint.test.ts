import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { isUserTimelineEndpoint } from "./userTimelineEndpoint"

const url = (operation: string) =>
  `https://x.com/i/api/graphql/jcbfqPu_2XMNOwVyGypRhw/${operation}?variables=%7B%7D`

describe("isUserTimelineEndpoint", () => {
  it("matches the per-tab profile timelines X uses since 2026-08", () => {
    for (const operation of [
      "UserOriginalsTimeline",
      "UserRepliesTimeline",
      "UserRepostsTimeline",
      "UserHighlightsTweets"
    ]) {
      assert.equal(isUserTimelineEndpoint(url(operation)), true, operation)
    }
  })

  it("still matches the retired endpoints", () => {
    assert.equal(isUserTimelineEndpoint(url("UserTweets")), true)
    assert.equal(isUserTimelineEndpoint(url("UserTweetsAndReplies")), true)
    assert.equal(
      isUserTimelineEndpoint("/i/api/graphql/abc/UserTweets"),
      true
    )
  })

  it("ignores other profile and timeline requests", () => {
    for (const operation of [
      "UserByScreenName",
      "UserMedia",
      "UserPhotoTimeline",
      "UserVideoTimeline",
      "UserSportsProfile",
      "HomeTimeline",
      "TweetDetail",
      "Likes"
    ]) {
      assert.equal(isUserTimelineEndpoint(url(operation)), false, operation)
    }
  })
})
