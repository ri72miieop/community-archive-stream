import { isUserTimelineEndpoint } from "./userTimelineEndpoint"

export type InterceptedEndpointType =
  | "api_tweet-detail"
  | "api_home-timeline"
  | "api_user-tweets"
  | "api_search-timeline"
  | "api_liked_tweets"
  | "api_list_tweets"

const OPERATION_FROM_URL = /\/graphql\/[^/]+\/([^/?#]+)/

const TWEET_DETAIL_OPERATION = /^(?:TweetDetail|TweetResultByRestId)$/
const HOME_TIMELINE_OPERATION = /^Home(?:Latest)?Timeline(?:Query)?$/
const SEARCH_TIMELINE_OPERATION = /^(?:SearchTimeline|SearchByRawQuery)$/
const LIKED_TWEETS_OPERATION = /^(?:Likes|likesQuery)$/
const LIST_TWEETS_OPERATION = /^List(?:Latest)?TweetsTimeline$/

export function extractGraphqlOperationName(urlOrOpName: string): string | null {
  if (!urlOrOpName) {
    return null
  }
  const match = OPERATION_FROM_URL.exec(urlOrOpName)
  if (match?.[1]) {
    return match[1]
  }
  if (!urlOrOpName.includes("/") && !urlOrOpName.includes(":")) {
    return urlOrOpName
  }
  return null
}

export function classifyGraphqlEndpoint(
  urlOrOpName: string
): InterceptedEndpointType | null {
  const opName = extractGraphqlOperationName(urlOrOpName)
  if (!opName) {
    return null
  }

  if (TWEET_DETAIL_OPERATION.test(opName)) {
    return "api_tweet-detail"
  }
  if (HOME_TIMELINE_OPERATION.test(opName)) {
    return "api_home-timeline"
  }
  if (isUserTimelineEndpoint(`/graphql/op/${opName}`)) {
    return "api_user-tweets"
  }
  if (SEARCH_TIMELINE_OPERATION.test(opName)) {
    return "api_search-timeline"
  }
  if (LIKED_TWEETS_OPERATION.test(opName)) {
    return "api_liked_tweets"
  }
  if (LIST_TWEETS_OPERATION.test(opName)) {
    return "api_list_tweets"
  }

  return null
}

type UnknownRecord = Record<string, any>

function isObject(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function unwrapTweetUnion(value: unknown): UnknownRecord | null {
  if (!isObject(value)) {
    return null
  }
  if (value.__typename === "TweetWithVisibilityResults" && isObject(value.tweet)) {
    return value.tweet
  }
  if (
    value.__typename === "TweetTombstone" ||
    value.__typename === "TweetUnavailable" ||
    value.__typename === "TweetPreviewDisplay"
  ) {
    return null
  }
  if (value.__typename === "Tweet" || value.rest_id || isObject(value.legacy) || isObject(value.details)) {
    return value
  }
  return null
}

function getExplicitProtectedFlag(userRaw: unknown): boolean | undefined {
  if (!isObject(userRaw)) {
    return undefined
  }
  if (typeof userRaw.privacy?.protected === "boolean") {
    return userRaw.privacy.protected
  }
  if (typeof userRaw.legacy?.protected === "boolean") {
    return userRaw.legacy.protected
  }
  return undefined
}

function isProtectedTweetUnion(tweetUnion: unknown): boolean {
  const tweet = unwrapTweetUnion(tweetUnion)
  if (!tweet) {
    return false
  }
  const userRaw = tweet.core?.user_results?.result
  return getExplicitProtectedFlag(userRaw) === true
}

function normalizeCreatedAt(tweet: UnknownRecord): string | undefined {
  if (typeof tweet.legacy?.created_at === "string" && tweet.legacy.created_at.length > 0) {
    return tweet.legacy.created_at
  }
  const ms = tweet.details?.created_at_ms
  if (ms !== undefined && ms !== null && ms !== "") {
    const parsedMs = Number(ms)
    if (Number.isFinite(parsedMs)) {
      return new Date(parsedMs).toUTCString()
    }
  }
  return undefined
}

function normalizeUser(userRaw: UnknownRecord, fallbackRestId?: string): UnknownRecord | null {
  const restId =
    (typeof userRaw.rest_id === "string" && userRaw.rest_id) ||
    fallbackRestId
  if (!restId) {
    return null
  }

  const protectedVal = getExplicitProtectedFlag(userRaw)
  const existingLegacy = isObject(userRaw.legacy) ? userRaw.legacy : {}

  const screenName = existingLegacy.screen_name ?? userRaw.core?.screen_name
  const name = existingLegacy.name ?? userRaw.core?.name
  const createdAt = existingLegacy.created_at ?? userRaw.core?.created_at
  const profileImageUrl =
    existingLegacy.profile_image_url_https ?? userRaw.avatar?.image_url
  const profileBannerUrl =
    existingLegacy.profile_banner_url ?? userRaw.banner?.image_url
  const description =
    existingLegacy.description ?? userRaw.profile_bio?.description
  const location = existingLegacy.location ?? userRaw.location?.location
  const followersCount =
    existingLegacy.followers_count ?? userRaw.relationship_counts?.followers
  const friendsCount =
    existingLegacy.friends_count ?? userRaw.relationship_counts?.following
  const statusesCount =
    existingLegacy.statuses_count ?? userRaw.tweet_counts?.tweets
  const favouritesCount =
    existingLegacy.favourites_count ?? userRaw.action_counts?.favorites_count

  let entities = existingLegacy.entities ?? userRaw.profile_bio?.entities
  if (!entities && typeof userRaw.website?.url === "string" && userRaw.website.url.length > 0) {
    entities = {
      url: {
        urls: [{ expanded_url: userRaw.website.url }]
      }
    }
  }

  const normalizedLegacy: UnknownRecord = {
    ...existingLegacy,
    ...(screenName !== undefined && { screen_name: screenName }),
    ...(name !== undefined && { name }),
    ...(createdAt !== undefined && { created_at: createdAt }),
    ...(profileImageUrl !== undefined && { profile_image_url_https: profileImageUrl }),
    ...(profileBannerUrl !== undefined && { profile_banner_url: profileBannerUrl }),
    ...(description !== undefined && { description }),
    ...(location !== undefined && { location }),
    ...(followersCount !== undefined && { followers_count: followersCount }),
    ...(friendsCount !== undefined && { friends_count: friendsCount }),
    ...(statusesCount !== undefined && { statuses_count: statusesCount }),
    ...(favouritesCount !== undefined && { favourites_count: favouritesCount }),
    ...(entities !== undefined && { entities }),
    ...(protectedVal !== undefined && { protected: protectedVal })
  }

  return {
    ...userRaw,
    __typename: "User",
    rest_id: restId,
    ...(protectedVal !== undefined && {
      privacy: {
        ...(isObject(userRaw.privacy) ? userRaw.privacy : {}),
        protected: protectedVal
      }
    }),
    legacy: normalizedLegacy
  }
}

function normalizeMediaEntities(tweet: UnknownRecord): UnknownRecord[] | undefined {
  const sourceMedia = Array.isArray(tweet.legacy?.extended_entities?.media)
    ? tweet.legacy.extended_entities.media
    : Array.isArray(tweet.media_entities2)
      ? tweet.media_entities2
      : Array.isArray(tweet.media_entities)
        ? tweet.media_entities
        : undefined

  if (!sourceMedia?.length) {
    return undefined
  }

  const normalized: UnknownRecord[] = []
  for (const item of sourceMedia) {
    if (!isObject(item)) {
      continue
    }
    const idStr = typeof item.id_str === "string" && item.id_str ? item.id_str : undefined
    const mediaType = typeof item.type === "string" && item.type ? item.type : undefined
    const mediaUrlHttps =
      typeof item.media_url_https === "string" && item.media_url_https
        ? item.media_url_https
        : undefined
    const width = item.original_info?.width
    const height = item.original_info?.height
    if (
      !idStr ||
      !mediaType ||
      !mediaUrlHttps ||
      typeof width !== "number" ||
      typeof height !== "number"
    ) {
      continue
    }

    normalized.push({
      ...item,
      id_str: idStr,
      type: mediaType,
      media_url_https: mediaUrlHttps,
      url:
        typeof item.url === "string" && item.url
          ? item.url
          : typeof item.expanded_url === "string" && item.expanded_url
            ? item.expanded_url
            : mediaUrlHttps,
      original_info: {
        ...(isObject(item.original_info) ? item.original_info : {}),
        width,
        height
      }
    })
  }

  return normalized.length > 0 ? normalized : undefined
}

function normalizeUrlEntities(tweet: UnknownRecord): UnknownRecord[] | undefined {
  const sourceUrls = Array.isArray(tweet.url_entities)
    ? tweet.url_entities
    : Array.isArray(tweet.legacy?.entities?.urls)
      ? tweet.legacy.entities.urls
      : undefined

  if (!sourceUrls?.length) {
    return undefined
  }

  const normalized = sourceUrls
    .filter((u): u is UnknownRecord => isObject(u) && typeof u.url === "string" && u.url.length > 0)
    .map((u) => ({
      ...u,
      url: u.url,
      expanded_url: u.expanded_url ?? u.url,
      display_url: u.display_url ?? u.expanded_url ?? u.url
    }))

  return normalized.length > 0 ? normalized : undefined
}

function normalizeMentionEntities(tweet: UnknownRecord): UnknownRecord[] | undefined {
  const sourceMentions = Array.isArray(tweet.mention_entities)
    ? tweet.mention_entities
    : Array.isArray(tweet.legacy?.entities?.user_mentions)
      ? tweet.legacy.entities.user_mentions
      : undefined

  if (!sourceMentions?.length) {
    return undefined
  }

  const normalized = sourceMentions
    .filter((m): m is UnknownRecord => isObject(m) && typeof m.id_str === "string" && m.id_str.length > 0)
    .map((m) => ({
      ...m,
      id_str: m.id_str,
      screen_name: typeof m.screen_name === "string" ? m.screen_name : "",
      name:
        typeof m.name === "string" && m.name.length > 0
          ? m.name
          : typeof m.screen_name === "string"
            ? m.screen_name
            : "",
      indices: Array.isArray(m.indices) ? m.indices : [0, 0]
    }))

  return normalized.length > 0 ? normalized : undefined
}

export function normalizeRelayTweet(
  tweetUnion: unknown,
  depth = 0
): UnknownRecord | null {
  if (depth > 3) {
    return null
  }

  const tweet = unwrapTweetUnion(tweetUnion)
  if (!tweet) {
    return null
  }

  const restId =
    (typeof tweet.rest_id === "string" && tweet.rest_id) ||
    (typeof tweet.legacy?.id_str === "string" && tweet.legacy.id_str)
  const fullText =
    typeof tweet.legacy?.full_text === "string"
      ? tweet.legacy.full_text
      : typeof tweet.details?.full_text === "string"
        ? tweet.details.full_text
        : undefined
  const createdAt = normalizeCreatedAt(tweet)

  const userResultRaw = tweet.core?.user_results?.result
  const fallbackUserId =
    (typeof tweet.legacy?.user_id_str === "string" && tweet.legacy.user_id_str) ||
    (typeof tweet.core?.user_results?.rest_id === "string" &&
      tweet.core.user_results.rest_id) ||
    undefined
  const normalizedUser = isObject(userResultRaw)
    ? normalizeUser(userResultRaw, fallbackUserId)
    : null

  if (!restId || fullText === undefined || !createdAt || !normalizedUser) {
    return null
  }

  const existingLegacy = isObject(tweet.legacy) ? tweet.legacy : {}
  const counts = isObject(tweet.counts) ? tweet.counts : {}

  const replyToTweetId =
    existingLegacy.in_reply_to_status_id_str ??
    tweet.reply_to_results?.rest_id ??
    tweet.reply_to_results?.result?.rest_id ??
    null
  const replyToUserId =
    existingLegacy.in_reply_to_user_id_str ??
    tweet.reply_to_user_results?.rest_id ??
    tweet.reply_to_user_results?.result?.rest_id ??
    null
  const replyToScreenName =
    existingLegacy.in_reply_to_screen_name ??
    tweet.reply_to_user_results?.result?.core?.screen_name ??
    tweet.reply_to_user_results?.result?.legacy?.screen_name ??
    null

  const urls = normalizeUrlEntities(tweet)
  const mentions = normalizeMentionEntities(tweet)
  const hashtags = Array.isArray(tweet.details?.hashtag_entities)
    ? tweet.details.hashtag_entities
    : existingLegacy.entities?.hashtags
  const symbols = Array.isArray(tweet.details?.cashtag_entities)
    ? tweet.details.cashtag_entities
    : existingLegacy.entities?.symbols
  const media = normalizeMediaEntities(tweet)

  // Handle quoted tweet recursively; fail closed if a nested protected tweet is incomplete.
  const quotedRaw =
    tweet.quoted_status_result?.result ?? tweet.quoted_tweet_results?.result
  let normalizedQuoted: UnknownRecord | null = null
  if (quotedRaw !== undefined && quotedRaw !== null) {
    normalizedQuoted = normalizeRelayTweet(quotedRaw, depth + 1)
    if (!normalizedQuoted && isProtectedTweetUnion(quotedRaw)) {
      return null
    }
  }

  // Handle retweeted tweet recursively; fail closed if a nested protected tweet is incomplete.
  const retweetedRaw =
    existingLegacy.retweeted_status_result?.result ??
    existingLegacy.retweeted_status_results?.result
  let normalizedRetweeted: UnknownRecord | null = null
  if (retweetedRaw !== undefined && retweetedRaw !== null) {
    normalizedRetweeted = normalizeRelayTweet(retweetedRaw, depth + 1)
    if (!normalizedRetweeted && isProtectedTweetUnion(retweetedRaw)) {
      return null
    }
  }

  const normalizedEntities: UnknownRecord = {
    ...(isObject(existingLegacy.entities) ? existingLegacy.entities : {}),
    ...(urls !== undefined && { urls }),
    ...(mentions !== undefined && { user_mentions: mentions }),
    ...(hashtags !== undefined && { hashtags }),
    ...(symbols !== undefined && { symbols })
  }

  const normalizedLegacy: UnknownRecord = {
    ...existingLegacy,
    id_str: restId,
    user_id_str: normalizedUser.rest_id,
    created_at: createdAt,
    full_text: fullText,
    favorite_count: Number(
      existingLegacy.favorite_count ?? counts.favorite_count ?? 0
    ),
    retweet_count: Number(
      existingLegacy.retweet_count ?? counts.retweet_count ?? 0
    ),
    quote_count: Number(existingLegacy.quote_count ?? counts.quote_count ?? 0),
    reply_count: Number(existingLegacy.reply_count ?? counts.reply_count ?? 0),
    bookmark_count: Number(
      existingLegacy.bookmark_count ?? counts.bookmark_count ?? 0
    ),
    in_reply_to_status_id_str: replyToTweetId,
    in_reply_to_user_id_str: replyToUserId,
    in_reply_to_screen_name: replyToScreenName,
    entities: normalizedEntities,
    ...(media !== undefined && {
      extended_entities: {
        ...(isObject(existingLegacy.extended_entities)
          ? existingLegacy.extended_entities
          : {}),
        media
      }
    }),
    ...(normalizedRetweeted && {
      retweeted_status_result: {
        result: normalizedRetweeted
      }
    })
  }

  // Remove x-web-only plural retweet key so downstream consumers read the canonical field.
  delete normalizedLegacy.retweeted_status_results

  const normalizedTweet: UnknownRecord = {
    ...tweet,
    __typename: "Tweet",
    rest_id: restId,
    core: {
      ...(isObject(tweet.core) ? tweet.core : {}),
      user_results: {
        ...(isObject(tweet.core?.user_results) ? tweet.core.user_results : {}),
        result: normalizedUser
      }
    },
    legacy: normalizedLegacy,
    ...(normalizedQuoted && {
      quoted_status_result: {
        result: normalizedQuoted
      }
    })
  }

  // Ensure trusted_friends_info_result (circle tweet guard) is always preserved if present.
  if ("trusted_friends_info_result" in tweet) {
    normalizedTweet.trusted_friends_info_result = tweet.trusted_friends_info_result
  }

  return normalizedTweet
}

function getLegacyInstructions(
  parsed: UnknownRecord,
  type: InterceptedEndpointType
): unknown[] | null {
  const data = parsed.data
  if (!isObject(data)) {
    return null
  }
  switch (type) {
    case "api_tweet-detail":
      return Array.isArray(data.threaded_conversation_with_injections_v2?.instructions)
        ? data.threaded_conversation_with_injections_v2.instructions
        : null
    case "api_home-timeline":
      return Array.isArray(data.home?.home_timeline_urt?.instructions)
        ? data.home.home_timeline_urt.instructions
        : null
    case "api_user-tweets":
    case "api_liked_tweets":
      return Array.isArray(data.user?.result?.timeline?.timeline?.instructions)
        ? data.user.result.timeline.timeline.instructions
        : null
    case "api_search-timeline":
      return Array.isArray(data.search_by_raw_query?.search_timeline?.timeline?.instructions)
        ? data.search_by_raw_query.search_timeline.timeline.instructions
        : null
    case "api_list_tweets":
      return Array.isArray(data.list?.tweets_timeline?.timeline?.instructions)
        ? data.list.tweets_timeline.timeline.instructions
        : null
  }
}

function isLegacyTweetComplete(tweetUnion: unknown): boolean {
  const tweet = unwrapTweetUnion(tweetUnion)
  if (!tweet) {
    return false
  }
  return (
    typeof tweet.rest_id === "string" &&
    isObject(tweet.legacy) &&
    typeof tweet.legacy.id_str === "string" &&
    typeof tweet.legacy.full_text === "string" &&
    typeof tweet.legacy.created_at === "string" &&
    typeof tweet.legacy.user_id_str === "string"
  )
}

function isAlreadyLegacyPayload(
  parsed: UnknownRecord,
  type: InterceptedEndpointType
): boolean {
  // If x-web's focal tweet field is present alongside threaded_conversation_with_injections_v2,
  // normalize so the focal tweet is never dropped.
  if (type === "api_tweet-detail" && isObject(parsed.data?.tweet_result_by_rest_id)) {
    return false
  }

  const instructions = getLegacyInstructions(parsed, type)
  if (!instructions) {
    return false
  }

  let sawEntry = false
  for (const instruction of instructions) {
    if (!isObject(instruction)) {
      continue
    }
    if (typeof instruction.type !== "string") {
      return false
    }
    const entries: unknown[] = []
    if (instruction.type === "TimelineAddEntries" && Array.isArray(instruction.entries)) {
      entries.push(...instruction.entries)
    } else if (instruction.type === "TimelinePinEntry" && isObject(instruction.entry)) {
      entries.push(instruction.entry)
    }

    for (const entry of entries) {
      if (!isObject(entry)) {
        continue
      }
      if ("entry_id" in entry && !("entryId" in entry)) {
        return false
      }
      const itemContent = entry.content?.itemContent
      if (itemContent?.__typename === "TimelineTweet") {
        sawEntry = true
        const tweetResult = itemContent.tweet_results?.result
        if (tweetResult && unwrapTweetUnion(tweetResult) && !isLegacyTweetComplete(tweetResult)) {
          return false
        }
      }
      if (Array.isArray(entry.content?.items)) {
        for (const modItem of entry.content.items) {
          const modContent = modItem?.item?.itemContent
          if (modContent?.__typename === "TimelineTweet") {
            sawEntry = true
            const tweetResult = modContent.tweet_results?.result
            if (tweetResult && unwrapTweetUnion(tweetResult) && !isLegacyTweetComplete(tweetResult)) {
              return false
            }
          }
        }
      }
    }
  }

  return sawEntry
}

function collectInstructionArrays(node: unknown, out: unknown[][], depth = 0): void {
  if (depth > 8 || !node) {
    return
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectInstructionArrays(item, out, depth + 1)
    }
    return
  }
  if (!isObject(node)) {
    return
  }
  // Do not descend into individual tweets when looking for timeline instructions.
  if (node.__typename === "Tweet" || node.__typename === "TweetWithVisibilityResults") {
    return
  }
  if (Array.isArray(node.instructions)) {
    out.push(node.instructions)
  }
  for (const value of Object.values(node)) {
    if (isObject(value) || Array.isArray(value)) {
      collectInstructionArrays(value, out, depth + 1)
    }
  }
}

function extractItemContentTweet(itemContent: unknown): unknown | null {
  if (!isObject(itemContent)) {
    return null
  }
  const tweetResult = itemContent.tweet_results?.result
  if (tweetResult) {
    return tweetResult
  }
  return null
}

function extractTweetsFromEntry(entry: unknown, out: unknown[]): void {
  if (!isObject(entry)) {
    return
  }
  const content = entry.content
  if (!isObject(content)) {
    return
  }

  // Single timeline item (legacy uses `itemContent`; x-web Relay may use `itemContent` or `content`)
  const directItemContent = content.itemContent ?? content.content
  const directTweet = extractItemContentTweet(directItemContent)
  if (directTweet) {
    out.push(directTweet)
  }

  // Timeline module (conversation threads, profile conversations, search grids, etc.)
  if (Array.isArray(content.items)) {
    for (const moduleItem of content.items) {
      if (!isObject(moduleItem)) {
        continue
      }
      const itemContent = moduleItem.item?.itemContent ?? moduleItem.item?.content
      const tweet = extractItemContentTweet(itemContent)
      if (tweet) {
        out.push(tweet)
      }
    }
  }
}

function harvestTopLevelTweets(parsed: UnknownRecord): UnknownRecord[] {
  const data = parsed.data
  if (!isObject(data)) {
    return []
  }

  const rawTweets: unknown[] = []

  // Focal tweet on TweetResultByRestId and x-web TweetDetail
  if (isObject(data.tweet_result_by_rest_id) && data.tweet_result_by_rest_id.result) {
    rawTweets.push(data.tweet_result_by_rest_id.result)
  }
  if (isObject(data.tweetResult) && data.tweetResult.result) {
    rawTweets.push(data.tweetResult.result)
  }

  // Timeline instructions across all x-web & rweb timeline shapes
  const instructionArrays: unknown[][] = []
  collectInstructionArrays(data, instructionArrays)

  for (const instructions of instructionArrays) {
    for (const instruction of instructions) {
      if (!isObject(instruction)) {
        continue
      }
      const kind = instruction.type ?? instruction.__typename
      if (kind === "TimelineAddEntries" && Array.isArray(instruction.entries)) {
        for (const entry of instruction.entries) {
          extractTweetsFromEntry(entry, rawTweets)
        }
      } else if (kind === "TimelinePinEntry" && isObject(instruction.entry)) {
        extractTweetsFromEntry(instruction.entry, rawTweets)
      } else if (kind === "TimelineAddToModule") {
        const moduleItems = Array.isArray(instruction.moduleItems)
          ? instruction.moduleItems
          : Array.isArray(instruction.module_items)
            ? instruction.module_items
            : []
        for (const moduleItem of moduleItems) {
          if (!isObject(moduleItem)) {
            continue
          }
          const itemContent = moduleItem.item?.itemContent ?? moduleItem.item?.content
          const tweet = extractItemContentTweet(itemContent)
          if (tweet) {
            rawTweets.push(tweet)
          }
        }
      }
    }
  }

  // Normalize and deduplicate by rest_id, merging duplicates so a stripped
  // metadata stub (e.g. TweetDetail's tweet_result_by_rest_id without `privacy`)
  // never shadows the full timeline tweet from threaded_conversation_with_injections_v2.
  const byId = new Map<string, UnknownRecord>()
  for (const rawTweet of rawTweets) {
    const normalized = normalizeRelayTweet(rawTweet)
    if (!normalized) {
      continue
    }
    const existing = byId.get(normalized.rest_id)
    if (!existing) {
      byId.set(normalized.rest_id, normalized)
    } else {
      byId.set(normalized.rest_id, mergeNormalizedTweets(existing, normalized))
    }
  }

  // Firehose's /ingest-raw calls extractTweetUserIsProtected() across every tweet
  // (plus nested quoted/retweeted tweets) in a batch and throws if `protected` is
  // undefined. Filter out any tweet lacking explicit boolean privacy metadata so
  // we fail closed on privacy and never abort the rest of the batch.
  return Array.from(byId.values()).filter(hasExplicitPrivacyMetadata)
}

function hasExplicitPrivacyMetadata(tweet: UnknownRecord): boolean {
  const user = tweet.core?.user_results?.result
  if (typeof user?.privacy?.protected !== "boolean") {
    return false
  }
  const quoted = tweet.quoted_status_result?.result
  if (quoted && !hasExplicitPrivacyMetadata(quoted)) {
    return false
  }
  const retweeted = tweet.legacy?.retweeted_status_result?.result
  if (retweeted && !hasExplicitPrivacyMetadata(retweeted)) {
    return false
  }
  return true
}

function mergeNormalizedTweets(
  a: UnknownRecord,
  b: UnknownRecord
): UnknownRecord {
  const primary = tweetRichnessScore(b) > tweetRichnessScore(a) ? b : a
  const secondary = primary === b ? a : b

  const primaryUser = primary.core?.user_results?.result ?? {}
  const secondaryUser = secondary.core?.user_results?.result ?? {}
  const mergedUser = {
    ...secondaryUser,
    ...primaryUser,
    ...(primaryUser.privacy ?? secondaryUser.privacy
      ? { privacy: primaryUser.privacy ?? secondaryUser.privacy }
      : {}),
    legacy: {
      ...(isObject(secondaryUser.legacy) ? secondaryUser.legacy : {}),
      ...(isObject(primaryUser.legacy) ? primaryUser.legacy : {})
    }
  }

  return {
    ...secondary,
    ...primary,
    core: {
      ...(isObject(secondary.core) ? secondary.core : {}),
      ...(isObject(primary.core) ? primary.core : {}),
      user_results: {
        ...(isObject(secondary.core?.user_results)
          ? secondary.core.user_results
          : {}),
        ...(isObject(primary.core?.user_results)
          ? primary.core.user_results
          : {}),
        result: mergedUser
      }
    },
    legacy: {
      ...(isObject(secondary.legacy) ? secondary.legacy : {}),
      ...(isObject(primary.legacy) ? primary.legacy : {}),
      entities: {
        ...(isObject(secondary.legacy?.entities) ? secondary.legacy.entities : {}),
        ...(isObject(primary.legacy?.entities) ? primary.legacy.entities : {})
      },
      ...(primary.legacy?.extended_entities ?? secondary.legacy?.extended_entities
        ? {
            extended_entities:
              primary.legacy?.extended_entities ??
              secondary.legacy?.extended_entities
          }
        : {})
    }
  }
}

function tweetRichnessScore(tweet: UnknownRecord): number {
  let score = 0
  const user = tweet.core?.user_results?.result
  if (typeof user?.privacy?.protected === "boolean") score += 50
  if (user?.relationship_counts) score += 5
  if (user?.tweet_counts) score += 5
  if (user?.legacy?.created_at) score += 4
  if (tweet.note_tweet?.note_tweet_results?.result?.text) score += 10
  if (tweet.legacy?.extended_entities?.media?.length) score += 5
  if (tweet.legacy?.entities?.urls?.length) score += 3
  if (tweet.legacy?.entities?.user_mentions?.length) score += 2
  if (tweet.quoted_status_result?.result) score += 3
  if (tweet.legacy?.retweeted_status_result?.result) score += 3
  if (tweet.legacy?.in_reply_to_status_id_str) score += 2
  return score
}

function buildLegacyEnvelope(
  type: InterceptedEndpointType,
  tweets: UnknownRecord[]
): UnknownRecord {
  const entries = tweets.map((tweet) => ({
    entryId: `tweet-${tweet.rest_id}`,
    content: {
      entryType: "TimelineTimelineItem",
      itemContent: {
        __typename: "TimelineTweet",
        tweet_results: {
          result: tweet
        }
      }
    }
  }))

  const instructions = [
    {
      type: "TimelineAddEntries",
      entries
    }
  ]

  switch (type) {
    case "api_tweet-detail":
      return {
        data: {
          threaded_conversation_with_injections_v2: {
            instructions
          }
        }
      }
    case "api_home-timeline":
      return {
        data: {
          home: {
            home_timeline_urt: {
              instructions
            }
          }
        }
      }
    case "api_user-tweets":
    case "api_liked_tweets":
      return {
        data: {
          user: {
            result: {
              __typename: "User",
              timeline: {
                timeline: {
                  instructions
                }
              }
            }
          }
        }
      }
    case "api_search-timeline":
      return {
        data: {
          search_by_raw_query: {
            search_timeline: {
              timeline: {
                instructions
              }
            }
          }
        }
      }
    case "api_list_tweets":
      return {
        data: {
          list: {
            tweets_timeline: {
              timeline: {
                instructions
              }
            }
          }
        }
      }
  }
}

export function normalizeGraphqlPayloadForFirehose(
  rawPayload: string | UnknownRecord,
  type: InterceptedEndpointType
): string | null {
  let parsed: UnknownRecord
  let originalString: string | null = null

  if (typeof rawPayload === "string") {
    originalString = rawPayload
    try {
      const json = JSON.parse(rawPayload)
      if (!isObject(json)) {
        return null
      }
      parsed = json
    } catch {
      return null
    }
  } else if (isObject(rawPayload)) {
    parsed = rawPayload
  } else {
    return null
  }

  if (isAlreadyLegacyPayload(parsed, type)) {
    return originalString ?? JSON.stringify(parsed)
  }

  const normalizedTweets = harvestTopLevelTweets(parsed)
  if (normalizedTweets.length === 0) {
    return null
  }

  return JSON.stringify(buildLegacyEnvelope(type, normalizedTweets))
}
