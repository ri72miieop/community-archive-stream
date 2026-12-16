import type { PlasmoCSConfig } from "plasmo"

import {
  classifyGraphqlEndpoint,
  normalizeGraphqlPayloadForFirehose
} from "~InterceptorModules/graphqlPayloadAdapter"
import {
  createPayloadDeduper,
  installFetchInterceptor,
  installRelayHook
} from "~InterceptorModules/relayHook"
import { DevLog } from "~utils/devUtils"

//inspo: https://github.com/prinsss/twitter-web-exporter/blob/main/src/core/extensions/manager.ts#L59
export const config: PlasmoCSConfig = {
  matches: ["https://*.x.com/*"],
  run_at: "document_start",
  world: "MAIN"
}

const injectInterceptor = () => {
  // Only run if we're in the top window
  if (window && window.self && window.self === window.top) {
    // Flag to ensure one-time execution
    const xhrInterceptorKey = "__xhrInterceptorInitialized"
    if (!(xhrInterceptorKey in window)) {
      // @ts-ignore
      window[xhrInterceptorKey] = true

      const deduper = createPayloadDeduper()

      const dispatchGraphqlPayload = (
        urlOrOperation: string,
        rawPayload: string | Record<string, unknown>,
        source: "relay" | "fetch" | "xhr"
      ) => {
        if (!urlOrOperation || urlOrOperation.includes("video.twimg.com")) {
          return
        }

        const type = classifyGraphqlEndpoint(urlOrOperation)
        if (!type) {
          return
        }

        const normalizedJson = normalizeGraphqlPayloadForFirehose(rawPayload, type)
        if (!normalizedJson) {
          return
        }

        if (deduper.isDuplicate(type, normalizedJson)) {
          return
        }

        const eventObject = {
          detail: {
            data: normalizedJson,
            type,
            timestamp: new Date().toISOString()
          }
        }
        DevLog(`Intercepted ${type} via ${source}`, eventObject)
        window.dispatchEvent(
          new CustomEvent("dataInterceptedEvent", eventObject)
        )
      }

      // 1. x-web Relay hook: captures both SSR-streamed initial payloads and client-side Relay queries.
      installRelayHook(window as any, ({ operationName, response }) => {
        dispatchGraphqlPayload(operationName, response, "relay")
      })

      // 2. fetch() hook: captures x-web GraphQL fetch calls (and any non-Relay GraphQL fetches).
      installFetchInterceptor(
        window as any,
        (url) => classifyGraphqlEndpoint(url) !== null,
        ({ url, responseText }) => {
          dispatchGraphqlPayload(url, responseText, "fetch")
        }
      )

      // 3. XHR hook: preserves support for legacy rweb GraphQL XHR requests.
      const xhrOpen = window.XMLHttpRequest.prototype.open
      const xhrSend = window.XMLHttpRequest.prototype.send

      window.XMLHttpRequest.prototype.open = function (method, url) {
        this._requestDetails = {
          method,
          url: typeof url === "string" ? url : url?.toString?.() ?? "",
          requestBody: null
        }

        this.addEventListener("load", () => {
          const details = this._requestDetails
          delete this._requestDetails
          if (!details?.url) {
            return
          }
          if (typeof this.responseText === "string" && this.responseText.length > 0) {
            dispatchGraphqlPayload(details.url, this.responseText, "xhr")
          }
        })

        xhrOpen.apply(this, arguments)
      }

      window.XMLHttpRequest.prototype.send = function (body) {
        if (this._requestDetails) {
          this._requestDetails.requestBody = body
        }
        return xhrSend.apply(this, arguments)
      }
    }
  }
}

// Execute the injection
injectInterceptor()
