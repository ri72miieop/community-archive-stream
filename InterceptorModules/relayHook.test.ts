import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  createPayloadDeduper,
  installFetchInterceptor,
  installRelayHook,
  type RelayHookWindowLike
} from "./relayHook"

describe("installRelayHook", () => {
  it("captures Relay network.next payloads (SSR and live) and chains existing devtools hook", () => {
    let devtoolsRegistered = false
    const fakeWindow: RelayHookWindowLike = {
      __RELAY_DEVTOOLS_HOOK__: {
        registerEnvironment() {
          devtoolsRegistered = true
        }
      }
    }

    const captured: Array<{ operationName: string; response: Record<string, unknown> }> = []
    installRelayHook(fakeWindow, (payload) => {
      captured.push(payload)
    })

    let originalLogCalled = 0
    const fakeEnv: { __log: (event: any) => void } = {
      __log() {
        originalLogCalled += 1
      }
    }

    fakeWindow.__RELAY_DEVTOOLS_HOOK__?.registerEnvironment?.(fakeEnv)
    assert.equal(devtoolsRegistered, true)

    fakeEnv.__log({
      name: "network.start",
      networkRequestId: 1,
      params: { name: "TweetDetail", id: "ihAVwY06tGsCRvmznoGmLQ" }
    })
    fakeEnv.__log({
      name: "network.next",
      networkRequestId: 1,
      response: { data: { tweet_result_by_rest_id: { rest_id: "20" } } }
    })
    fakeEnv.__log({
      name: "network.complete",
      networkRequestId: 1
    })

    assert.equal(originalLogCalled, 3)
    assert.equal(captured.length, 1)
    assert.equal(captured[0].operationName, "TweetDetail")
    assert.deepEqual(captured[0].response, {
      data: { tweet_result_by_rest_id: { rest_id: "20" } }
    })
  })

  it("continues capturing even if Relay DevTools overwrites __RELAY_DEVTOOLS_HOOK__ later", () => {
    const fakeWindow: RelayHookWindowLike = {}
    const captured: string[] = []
    installRelayHook(fakeWindow, ({ operationName }) => {
      captured.push(operationName)
    })

    let laterHookCalled = false
    fakeWindow.__RELAY_DEVTOOLS_HOOK__ = {
      registerEnvironment() {
        laterHookCalled = true
      }
    }

    const fakeEnv: { __log?: (event: any) => void } = {}
    fakeWindow.__RELAY_DEVTOOLS_HOOK__?.registerEnvironment?.(fakeEnv)
    fakeEnv.__log?.({
      name: "network.start",
      networkRequestId: 7,
      params: { name: "HomeTimeline" }
    })
    fakeEnv.__log?.({
      name: "network.next",
      networkRequestId: 7,
      response: [{ data: { home: {} } }]
    })

    assert.equal(laterHookCalled, true)
    assert.deepEqual(captured, ["HomeTimeline"])
  })
})

describe("installFetchInterceptor", () => {
  it("clones and captures matching GraphQL fetch responses without consuming the caller body", async () => {
    const bodyText = JSON.stringify({ data: { ok: true } })
    const fakeWindow: RelayHookWindowLike = {
      fetch: (async () =>
        new Response(bodyText, {
          status: 200,
          headers: { "content-type": "application/json" }
        })) as typeof fetch
    }

    const captured: Array<{ method: string; url: string; responseText: string }> = []
    installFetchInterceptor(
      fakeWindow,
      (url) => url.includes("/graphql/"),
      (payload) => captured.push(payload)
    )

    const res = await fakeWindow.fetch!(
      "https://api.x.com/graphql/abc/TweetDetail?variables=%7B%7D"
    )
    const callerText = await res.text()
    // Let the async clone().text() microtask settle
    await new Promise((resolve) => setTimeout(resolve, 10))

    assert.equal(callerText, bodyText)
    assert.equal(captured.length, 1)
    assert.equal(captured[0].method, "GET")
    assert.equal(captured[0].responseText, bodyText)

    // Non-matching URL should not be captured
    await fakeWindow.fetch!("https://api.x.com/1.1/hashflags.json")
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(captured.length, 1)
  })
})

describe("createPayloadDeduper", () => {
  it("deduplicates identical payloads within TTL and allows them again after TTL", () => {
    const deduper = createPayloadDeduper(5_000, 10)
    assert.equal(deduper.isDuplicate("api_tweet-detail", '{"a":1}', 1_000), false)
    assert.equal(deduper.isDuplicate("api_tweet-detail", '{"a":1}', 2_000), true)
    assert.equal(deduper.isDuplicate("api_home-timeline", '{"a":1}', 2_000), false)
    assert.equal(deduper.isDuplicate("api_tweet-detail", '{"a":1}', 7_000), false)
  })
})
