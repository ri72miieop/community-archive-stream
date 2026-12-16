export interface RelayLogEvent {
  name?: string
  networkRequestId?: number | string
  params?: {
    name?: string
    id?: string | null
  }
  response?: unknown
}

export interface RelayEnvironmentLike {
  __log?: (event: RelayLogEvent) => void
}

export interface RelayDevtoolsHookLike {
  registerEnvironment?: (env: RelayEnvironmentLike) => void
  [key: string]: unknown
}

export interface RelayHookWindowLike {
  __RELAY_DEVTOOLS_HOOK__?: RelayDevtoolsHookLike
  fetch?: typeof fetch
}

export interface RelayOperationPayload {
  operationName: string
  response: Record<string, unknown>
}

export interface HttpResponsePayload {
  method: string
  url: string
  responseText: string
}

const MAX_PENDING_RELAY_REQUESTS = 500
const WRAPPED_ENV_SYMBOL = Symbol("ca_relay_env_wrapped")
const WRAPPED_HOOK_SYMBOL = Symbol("ca_relay_hook_wrapped")

export function attachRelayEnvironmentObserver(
  env: RelayEnvironmentLike | null | undefined,
  onPayload: (payload: RelayOperationPayload) => void
): void {
  if (!env || typeof env !== "object") {
    return
  }
  if ((env as Record<symbol, unknown>)[WRAPPED_ENV_SYMBOL]) {
    return
  }
  ;(env as Record<symbol, unknown>)[WRAPPED_ENV_SYMBOL] = true

  const pendingOps = new Map<string, string>()
  const originalLog = typeof env.__log === "function" ? env.__log.bind(env) : null

  env.__log = function (event: RelayLogEvent) {
    try {
      if (originalLog) {
        originalLog(event)
      }
    } finally {
      try {
        if (!event || typeof event !== "object") {
          return
        }
        const reqId =
          event.networkRequestId !== undefined && event.networkRequestId !== null
            ? String(event.networkRequestId)
            : null

        if (event.name === "network.start" && reqId && typeof event.params?.name === "string") {
          if (pendingOps.size >= MAX_PENDING_RELAY_REQUESTS) {
            const oldestKey = pendingOps.keys().next().value
            if (oldestKey !== undefined) {
              pendingOps.delete(oldestKey)
            }
          }
          pendingOps.set(reqId, event.params.name)
        } else if (event.name === "network.next" && reqId) {
          const operationName = pendingOps.get(reqId)
          if (!operationName || !event.response) {
            return
          }
          const responses = Array.isArray(event.response)
            ? event.response
            : [event.response]
          for (const resp of responses) {
            if (resp && typeof resp === "object" && !Array.isArray(resp)) {
              onPayload({
                operationName,
                response: resp as Record<string, unknown>
              })
            }
          }
        } else if (
          reqId &&
          (event.name === "network.complete" ||
            event.name === "network.error" ||
            event.name === "network.unsubscribe")
        ) {
          pendingOps.delete(reqId)
        }
      } catch {
        // Never allow observer errors to disrupt X's Relay runtime.
      }
    }
  }
}

function wrapRelayDevtoolsHook(
  hook: RelayDevtoolsHookLike,
  onPayload: (payload: RelayOperationPayload) => void
): RelayDevtoolsHookLike {
  if ((hook as Record<symbol, unknown>)[WRAPPED_HOOK_SYMBOL]) {
    return hook
  }

  const originalRegister =
    typeof hook.registerEnvironment === "function"
      ? hook.registerEnvironment.bind(hook)
      : null

  hook.registerEnvironment = function (env: RelayEnvironmentLike) {
    try {
      attachRelayEnvironmentObserver(env, onPayload)
    } catch {
      // Never block environment registration.
    }
    if (originalRegister) {
      return originalRegister(env)
    }
  }

  ;(hook as Record<symbol, unknown>)[WRAPPED_HOOK_SYMBOL] = true
  return hook
}

export function installRelayHook(
  targetWindow: RelayHookWindowLike,
  onPayload: (payload: RelayOperationPayload) => void
): void {
  let currentHook: RelayDevtoolsHookLike = wrapRelayDevtoolsHook(
    targetWindow.__RELAY_DEVTOOLS_HOOK__ &&
      typeof targetWindow.__RELAY_DEVTOOLS_HOOK__ === "object"
      ? targetWindow.__RELAY_DEVTOOLS_HOOK__
      : {},
    onPayload
  )

  try {
    Object.defineProperty(targetWindow, "__RELAY_DEVTOOLS_HOOK__", {
      configurable: true,
      enumerable: false,
      get() {
        return currentHook
      },
      set(nextHook: RelayDevtoolsHookLike | undefined) {
        if (nextHook && typeof nextHook === "object") {
          currentHook = wrapRelayDevtoolsHook(nextHook, onPayload)
        } else {
          currentHook = wrapRelayDevtoolsHook({}, onPayload)
        }
      }
    })
  } catch {
    targetWindow.__RELAY_DEVTOOLS_HOOK__ = currentHook
  }
}

function extractFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input
  }
  if (input instanceof URL) {
    return input.toString()
  }
  if (input && typeof input === "object" && "url" in input && typeof input.url === "string") {
    return input.url
  }
  return ""
}

function extractFetchMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) {
    return init.method.toUpperCase()
  }
  if (input && typeof input === "object" && "method" in input && typeof input.method === "string") {
    return input.method.toUpperCase()
  }
  return "GET"
}

export function installFetchInterceptor(
  targetWindow: RelayHookWindowLike,
  shouldInspectUrl: (url: string) => boolean,
  onResponse: (payload: HttpResponsePayload) => void
): void {
  const originalFetch = targetWindow.fetch
  if (typeof originalFetch !== "function") {
    return
  }

  targetWindow.fetch = function (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    const url = extractFetchUrl(input)
    const method = extractFetchMethod(input, init)
    const responsePromise = originalFetch.call(this, input, init)

    if (!url || !shouldInspectUrl(url)) {
      return responsePromise
    }

    responsePromise
      .then((response) => {
        if (!response || !response.ok || typeof response.clone !== "function") {
          return
        }
        return response
          .clone()
          .text()
          .then((responseText) => {
            if (responseText) {
              onResponse({ method, url, responseText })
            }
          })
      })
      .catch(() => {
        // Never surface interceptor errors to the host page.
      })

    return responsePromise
  }
}

function fnv1aHash(input: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${(h2 >>> 0).toString(16)}_${(h1 >>> 0).toString(16)}_${input.length}`
}

export function createPayloadDeduper(ttlMs = 10_000, maxEntries = 250) {
  const seen = new Map<string, number>()

  return {
    isDuplicate(type: string, payload: string, now = Date.now()): boolean {
      const key = `${type}:${fnv1aHash(payload)}`
      const prev = seen.get(key)
      if (prev !== undefined && now - prev < ttlMs) {
        return true
      }

      if (seen.size >= maxEntries) {
        for (const [entryKey, ts] of seen) {
          if (now - ts >= ttlMs) {
            seen.delete(entryKey)
          }
        }
        while (seen.size >= maxEntries) {
          const oldest = seen.keys().next().value
          if (oldest === undefined) break
          seen.delete(oldest)
        }
      }

      seen.set(key, now)
      return false
    }
  }
}
