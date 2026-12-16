import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  classifyGraphqlEndpoint,
  normalizeGraphqlPayloadForFirehose,
  normalizeRelayTweet
} from "./graphqlPayloadAdapter"

const apiUrl = (op: string) =>
  `https://api.x.com/graphql/ihAVwY06tGsCRvmznoGmLQ/${op}?variables=%7B%7D`

const sampleXWebUser = (overrides: Record<string, any> = {}) => ({
  __typename: "User",
  rest_id: "1420469290369789958",
  avatar: { image_url: "https://pbs.twimg.com/profile_images/1/pic_normal.jpg" },
  core: { name: "Test Author", screen_name: "derbederdusler" },
  location: { location: "Earth" },
  privacy: { protected: false },
  profile_bio: { description: "hello bio" },
  relationship_counts: { followers: 120, following: 45 },
  tweet_counts: { tweets: 300 },
  action_counts: { favorites_count: 99 },
  verification: { is_blue_verified: false },
  ...overrides
})

const sampleXWebTweet = (overrides: Record<string, any> = {}) => ({
  __typename: "Tweet",
  rest_id: "1770888775830262034",
  core: {
    user_results: {
      rest_id: "1420469290369789958",
      result: sampleXWebUser()
    }
  },
  counts: {
    bookmark_count: 93,
    favorite_count: 8035,
    quote_count: 7,
    reply_count: 22,
    retweet_count: 136
  },
  details: {
    created_at_ms: 1711047760000,
    full_text: "@jack https://t.co/j0vbZrENcJ",
    hashtag_entities: [{ text: "archive", indices: [0, 8] }],
    cashtag_entities: []
  },
  url_entities: [
    {
      url: "https://t.co/j0vbZrENcJ",
      expanded_url: "https://community-archive.org",
      display_url: "community-archive.org",
      indices: [6, 29]
    }
  ],
  mention_entities: [
    {
      id_str: "12",
      screen_name: "jack",
      indices: [0, 5],
      is_unmentioned: false
    }
  ],
  media_entities2: [
    {
      id_str: "999999",
      type: "photo",
      media_url_https: "https://pbs.twimg.com/media/abc.jpg",
      url: "https://t.co/media1",
      original_info: { width: 1200, height: 800 }
    }
  ],
  reply_to_results: { rest_id: "20" },
  reply_to_user_results: {
    rest_id: "12",
    result: { __typename: "User", core: { screen_name: "jack" } }
  },
  legacy: {
    lang: "en",
    possibly_sensitive: false
  },
  ...overrides
})

describe("classifyGraphqlEndpoint", () => {
  it("maps x-web and legacy GraphQL URLs and bare Relay operation names", () => {
    const cases: Array<[string, string]> = [
      [apiUrl("TweetDetail"), "api_tweet-detail"],
      ["TweetDetail", "api_tweet-detail"],
      [apiUrl("TweetResultByRestId"), "api_tweet-detail"],
      ["TweetResultByRestId", "api_tweet-detail"],
      [apiUrl("HomeTimeline"), "api_home-timeline"],
      [apiUrl("HomeLatestTimeline"), "api_home-timeline"],
      [apiUrl("HomeLatestTimelineQuery"), "api_home-timeline"],
      ["HomeLatestTimelineQuery", "api_home-timeline"],
      [apiUrl("UserOriginalsTimeline"), "api_user-tweets"],
      [apiUrl("UserRepliesTimeline"), "api_user-tweets"],
      [apiUrl("UserRepostsTimeline"), "api_user-tweets"],
      [apiUrl("UserHighlightsTweets"), "api_user-tweets"],
      [apiUrl("UserTweets"), "api_user-tweets"],
      [apiUrl("UserTweetsAndReplies"), "api_user-tweets"],
      [apiUrl("SearchByRawQuery"), "api_search-timeline"],
      [apiUrl("SearchTimeline"), "api_search-timeline"],
      [apiUrl("likesQuery"), "api_liked_tweets"],
      [apiUrl("Likes"), "api_liked_tweets"],
      [apiUrl("ListLatestTweetsTimeline"), "api_list_tweets"]
    ]

    for (const [input, expected] of cases) {
      assert.equal(classifyGraphqlEndpoint(input), expected, input)
    }
  })

  it("ignores unrelated x-web GraphQL operations", () => {
    for (const op of [
      "UserByScreenName",
      "UserSportsProfile",
      "userHoverCardBodyQuery",
      "fetchNotificationBadgeCountsQuery",
      "earlyActiveUserRequestQuery",
      "ListByIdQuery",
      "https://api.x.com/1.1/flow/timeline.json"
    ]) {
      assert.equal(classifyGraphqlEndpoint(op), null, op)
    }
  })
})

describe("normalizeGraphqlPayloadForFirehose", () => {
  it("normalizes x-web TweetResultByRestId into a firehose-compatible api_tweet-detail envelope", () => {
    const raw = {
      data: {
        tweet_result_by_rest_id: {
          rest_id: "1770888775830262034",
          result: sampleXWebTweet()
        }
      }
    }

    const out = normalizeGraphqlPayloadForFirehose(raw, "api_tweet-detail")
    assert.ok(out)
    const parsed = JSON.parse(out)
    const entries =
      parsed.data.threaded_conversation_with_injections_v2.instructions[0].entries
    assert.equal(entries.length, 1)
    assert.equal(entries[0].entryId, "tweet-1770888775830262034")
    assert.equal(entries[0].content.entryType, "TimelineTimelineItem")
    assert.equal(entries[0].content.itemContent.__typename, "TimelineTweet")

    const tweet = entries[0].content.itemContent.tweet_results.result
    assert.equal(tweet.rest_id, "1770888775830262034")
    assert.equal(tweet.legacy.id_str, "1770888775830262034")
    assert.equal(tweet.legacy.user_id_str, "1420469290369789958")
    assert.equal(tweet.legacy.full_text, "@jack https://t.co/j0vbZrENcJ")
    assert.equal(
      new Date(tweet.legacy.created_at).toISOString(),
      "2024-03-21T19:02:40.000Z"
    )
    assert.equal(tweet.legacy.favorite_count, 8035)
    assert.equal(tweet.legacy.retweet_count, 136)
    assert.equal(tweet.legacy.quote_count, 7)
    assert.equal(tweet.legacy.in_reply_to_status_id_str, "20")
    assert.equal(tweet.legacy.in_reply_to_user_id_str, "12")
    assert.equal(tweet.legacy.in_reply_to_screen_name, "jack")
    assert.equal(tweet.legacy.entities.urls[0].expanded_url, "https://community-archive.org")
    assert.equal(tweet.legacy.entities.user_mentions[0].id_str, "12")
    assert.equal(tweet.legacy.entities.user_mentions[0].screen_name, "jack")
    assert.equal(tweet.legacy.entities.user_mentions[0].name, "jack")
    assert.equal(tweet.legacy.extended_entities.media[0].id_str, "999999")
    assert.equal(tweet.core.user_results.result.legacy.screen_name, "derbederdusler")
    assert.equal(tweet.core.user_results.result.privacy.protected, false)
    assert.equal(tweet.core.user_results.result.legacy.protected, false)
  })

  it("captures both focal tweet and module replies from x-web TweetDetail and deduplicates", () => {
    const focalTweet = sampleXWebTweet({
      rest_id: "20",
      details: {
        created_at_ms: 1142974214000,
        full_text: "just setting up my twttr"
      },
      core: {
        user_results: {
          rest_id: "12",
          result: sampleXWebUser({
            rest_id: "12",
            core: { name: "jack", screen_name: "jack" }
          })
        }
      }
    })
    const replyTweet = sampleXWebTweet()

    const raw = {
      data: {
        tweet_result_by_rest_id: {
          rest_id: "20",
          result: focalTweet
        },
        threaded_conversation_with_injections_v2: {
          instructions: [
            {
              __typename: "TimelineAddEntries",
              entries: [
                {
                  entry_id: "tweet-20",
                  content: {
                    __typename: "TimelineTimelineItem",
                    itemContent: {
                      __typename: "TimelineTweet",
                      tweet_results: { result: focalTweet }
                    }
                  }
                },
                {
                  entry_id: "conversationthread-1",
                  content: {
                    __typename: "TimelineTimelineModule",
                    items: [
                      {
                        entry_id: "conversationthread-1-tweet-1770888775830262034",
                        item: {
                          content: {
                            __typename: "TimelineTweet",
                            tweet_results: {
                              result: {
                                __typename: "TweetWithVisibilityResults",
                                tweet: replyTweet
                              }
                            }
                          }
                        }
                      }
                    ]
                  }
                }
              ]
            }
          ]
        }
      }
    }

    const out = normalizeGraphqlPayloadForFirehose(raw, "api_tweet-detail")
    assert.ok(out)
    const parsed = JSON.parse(out)
    const entries =
      parsed.data.threaded_conversation_with_injections_v2.instructions[0].entries
    assert.equal(entries.length, 2)
    assert.deepEqual(
      entries.map((e: any) => e.entryId).sort(),
      ["tweet-1770888775830262034", "tweet-20"]
    )
  })

  it("normalizes x-web UserRepliesTimeline and likesQuery into legacy firehose envelopes", () => {
    const userRepliesRaw = {
      data: {
        user_result_by_screen_name: {
          result: {
            __typename: "User",
            profile_user_replies_timeline: {
              timeline: {
                instructions: [
                  {
                    __typename: "TimelineAddEntries",
                    entries: [
                      {
                        entry_id: "tweet-1770888775830262034",
                        content: {
                          __typename: "TimelineTimelineItem",
                          itemContent: {
                            __typename: "TimelineTweet",
                            tweet_results: { result: sampleXWebTweet() }
                          }
                        }
                      }
                    ]
                  }
                ]
              }
            }
          }
        }
      }
    }

    const userOut = normalizeGraphqlPayloadForFirehose(
      userRepliesRaw,
      "api_user-tweets"
    )
    assert.ok(userOut)
    const parsedUser = JSON.parse(userOut)
    assert.equal(
      parsedUser.data.user.result.timeline.timeline.instructions[0].entries.length,
      1
    )

    const likesRaw = {
      data: {
        user_result_by_rest_id: {
          result: {
            __typename: "User",
            favorites_by_time_timeline_v2: {
              timeline: {
                instructions: [
                  {
                    __typename: "TimelineAddEntries",
                    entries: [
                      {
                        entry_id: "tweet-1770888775830262034",
                        content: {
                          __typename: "TimelineTimelineItem",
                          itemContent: {
                            __typename: "TimelineTweet",
                            tweet_results: { result: sampleXWebTweet() }
                          }
                        }
                      }
                    ]
                  }
                ]
              }
            }
          }
        }
      }
    }

    const likesOut = normalizeGraphqlPayloadForFirehose(
      likesRaw,
      "api_liked_tweets"
    )
    assert.ok(likesOut)
    const parsedLikes = JSON.parse(likesOut)
    assert.equal(
      parsedLikes.data.user.result.timeline.timeline.instructions[0].entries.length,
      1
    )
  })

  it("normalizes nested quoted_tweet_results and retweeted_status_results", () => {
    const quoted = sampleXWebTweet({
      rest_id: "555",
      details: { created_at_ms: 1711040000000, full_text: "quoted text" }
    })
    const retweeted = sampleXWebTweet({
      rest_id: "777",
      details: { created_at_ms: 1711030000000, full_text: "original text" }
    })
    const outer = sampleXWebTweet({
      rest_id: "888",
      quoted_tweet_results: { result: quoted },
      legacy: {
        lang: "en",
        retweeted_status_results: { result: retweeted }
      }
    })

    const normalized = normalizeRelayTweet(outer)
    assert.ok(normalized)
    assert.equal(normalized.quoted_status_result.result.rest_id, "555")
    assert.equal(
      normalized.quoted_status_result.result.legacy.full_text,
      "quoted text"
    )
    assert.equal(
      normalized.legacy.retweeted_status_result.result.rest_id,
      "777"
    )
    assert.equal("retweeted_status_results" in normalized.legacy, false)
  })

  it("preserves privacy guards (circle tweets, protected users, fail-closed on missing protected)", () => {
    const circleTweet = sampleXWebTweet({
      trusted_friends_info_result: { owner_results: { rest_id: "12" } }
    })
    const normalizedCircle = normalizeRelayTweet(circleTweet)
    assert.ok(normalizedCircle)
    assert.ok("trusted_friends_info_result" in normalizedCircle)

    const unknownPrivacyUser = sampleXWebUser()
    delete (unknownPrivacyUser as any).privacy
    const unknownPrivacyTweet = sampleXWebTweet({
      core: { user_results: { result: unknownPrivacyUser } }
    })
    const normalizedUnknown = normalizeRelayTweet(unknownPrivacyTweet)
    assert.ok(normalizedUnknown)
    assert.equal(normalizedUnknown.core.user_results.result.privacy, undefined)
    assert.equal(
      normalizedUnknown.core.user_results.result.legacy.protected,
      undefined
    )
    // Top-level payload normalization must drop tweets lacking explicit privacy metadata
    // so firehose never throws on undefined `privacy.protected` or leaks unknown-privacy users.
    assert.equal(
      normalizeGraphqlPayloadForFirehose(
        { data: { tweet_result_by_rest_id: { rest_id: "1770888775830262034", result: unknownPrivacyTweet } } },
        "api_tweet-detail"
      ),
      null
    )

    // When TweetDetail includes a stripped focal tweet (no privacy) in tweet_result_by_rest_id
    // AND the full focal tweet (with privacy) in threaded_conversation_with_injections_v2,
    // merging must keep the explicit privacy flag so the focal tweet is captured cleanly.
    const mergedOut = normalizeGraphqlPayloadForFirehose(
      {
        data: {
          tweet_result_by_rest_id: { rest_id: "1770888775830262034", result: unknownPrivacyTweet },
          threaded_conversation_with_injections_v2: {
            instructions: [
              {
                __typename: "TimelineAddEntries",
                entries: [
                  {
                    entry_id: "tweet-1770888775830262034",
                    content: {
                      __typename: "TimelineTimelineItem",
                      itemContent: {
                        __typename: "TimelineTweet",
                        tweet_results: { result: sampleXWebTweet() }
                      }
                    }
                  }
                ]
              }
            ]
          }
        }
      },
      "api_tweet-detail"
    )
    assert.ok(mergedOut)
    const mergedTweet =
      JSON.parse(mergedOut).data.threaded_conversation_with_injections_v2
        .instructions[0].entries[0].content.itemContent.tweet_results.result
    assert.equal(mergedTweet.core.user_results.result.privacy.protected, false)
    assert.equal(mergedTweet.core.user_results.result.legacy.protected, false)

    // Incomplete protected quoted tweet must fail closed and drop outer tweet
    const incompleteProtectedQuote = sampleXWebTweet({
      quoted_tweet_results: {
        result: {
          __typename: "Tweet",
          rest_id: "999",
          core: {
            user_results: {
              result: { __typename: "User", rest_id: "77", privacy: { protected: true } }
            }
          }
        }
      }
    })
    assert.equal(normalizeRelayTweet(incompleteProtectedQuote), null)
  })

  it("passes legacy rweb payloads through untouched", () => {
    const legacyJson = JSON.stringify({
      data: {
        home: {
          home_timeline_urt: {
            instructions: [
              {
                type: "TimelineAddEntries",
                entries: [
                  {
                    entryId: "tweet-123",
                    content: {
                      entryType: "TimelineTimelineItem",
                      itemContent: {
                        __typename: "TimelineTweet",
                        tweet_results: {
                          result: {
                            __typename: "Tweet",
                            rest_id: "123",
                            core: {
                              user_results: {
                                result: {
                                  __typename: "User",
                                  rest_id: "456",
                                  legacy: {
                                    screen_name: "alice",
                                    protected: false
                                  }
                                }
                              }
                            },
                            legacy: {
                              id_str: "123",
                              user_id_str: "456",
                              full_text: "legacy hello",
                              created_at: "Thu Mar 21 19:02:40 +0000 2024",
                              favorite_count: 1,
                              retweet_count: 0,
                              quote_count: 0
                            }
                          }
                        }
                      }
                    }
                  }
                ]
              }
            ]
          }
        }
      }
    })

    const out = normalizeGraphqlPayloadForFirehose(
      legacyJson,
      "api_home-timeline"
    )
    assert.equal(out, legacyJson)
  })
})
