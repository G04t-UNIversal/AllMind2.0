// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SignJWT } from "jose";

const keys = vi.hoisted(() => ({ privateKey: null as CryptoKey | null }));
vi.mock("jose", async () => {
  const actual = await vi.importActual<typeof import("jose")>("jose");
  const pair = await actual.generateKeyPair("RS256");
  keys.privateKey = pair.privateKey;
  const jwk = await actual.exportJWK(pair.publicKey);
  return {
    ...actual,
    createRemoteJWKSet: () => actual.createLocalJWKSet({ keys: [{ ...jwk, kid: "test" }] }),
  };
});

const ORIGIN = "http://127.0.0.1:3210";
const FULL_SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const MODELS = {
  models: [
    { slug: "available-a", display_name: "Available A", visibility: "list" },
    { slug: "hidden", display_name: "Hidden", visibility: "hide" },
    { slug: "available-b", display_name: "Available B", visibility: "list" },
  ],
};
let directory: string;
let api: typeof import("./chatgpt.server");
let network: ReturnType<typeof vi.fn>;

function request(path: string, method = "GET", body?: unknown, headers: HeadersInit = {}) {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: {
      host: "127.0.0.1:3210",
      ...(method === "POST" ? { origin: ORIGIN } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function begin() {
  const response = (await api.handleChatGptRequest(request("/api/chatgpt/connect", "POST")))!;
  expect(response.status).toBe(200);
  const { url } = await response.json();
  return { authorize: new URL(url), cookie: response.headers.get("set-cookie")!.split(";")[0]! };
}

async function token(nonce: string, claims: Record<string, unknown> = {}) {
  return new SignJWT({ nonce, email: "learner@example.com", ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(typeof claims["iss"] === "string" ? claims["iss"] : "https://auth.openai.com")
    .setAudience(typeof claims["aud"] === "string" ? claims["aud"] : "oaiapp_test")
    .setSubject(typeof claims["sub"] === "string" ? claims["sub"] : "learner-subject")
    .setIssuedAt()
    .setExpirationTime(typeof claims["exp"] === "number" ? claims["exp"] : "1h")
    .sign(keys.privateKey!);
}

function tokenResponse(idToken: string, extra: Record<string, unknown> = {}) {
  return {
    access_token: "access-initial",
    refresh_token: "refresh-initial",
    id_token: idToken,
    token_type: "Bearer",
    expires_in: 3600,
    scope: FULL_SCOPE,
    ...extra,
  };
}

function callbackRequest(
  attempt: Awaited<ReturnType<typeof begin>>,
  parameters: Record<string, string> = {},
) {
  const query = new URLSearchParams({
    state: attempt.authorize.searchParams.get("state")!,
    code: "authorization-code",
    client_id: "oaiapp_test",
    ...parameters,
  });
  return request(`/auth/callback?${query}`, "GET", undefined, { cookie: attempt.cookie });
}

async function login(extra: Record<string, unknown> = {}, claims: Record<string, unknown> = {}) {
  const attempt = await begin();
  const idToken = await token(attempt.authorize.searchParams.get("nonce")!, claims);
  network.mockImplementation(async (input: string | URL) => {
    if (String(input).includes("/oauth/token")) return Response.json(tokenResponse(idToken, extra));
    if (String(input).endsWith("/models")) return Response.json(MODELS);
    throw new Error("Unexpected test request");
  });
  const response = (await api.handleChatGptRequest(callbackRequest(attempt)))!;
  return { attempt, idToken, response };
}

async function status() {
  return (await api.handleChatGptRequest(request("/api/chatgpt/status")))!.json();
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "allmind-auth-test-"));
  vi.spyOn(process, "cwd").mockReturnValue(directory);
  network = vi.fn();
  vi.stubGlobal("fetch", network);
  vi.resetModules();
  api = await import("./chatgpt.server");
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await rm(directory, { recursive: true, force: true });
});

describe("local ChatGPT authorization", () => {
  it("creates fresh PKCE, nonce and state with a stable private host identity", async () => {
    const first = await begin();
    const second = await begin();
    expect(first.authorize.origin + first.authorize.pathname).toBe(
      "https://auth.openai.com/api/accounts/authorize",
    );
    expect(first.authorize.searchParams.get("client_id")).toBe("dynamic_agent_client");
    expect(first.authorize.searchParams.get("agent_name_hint")).toBe("AllMind");
    expect(first.authorize.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/auth/callback`);
    expect(first.authorize.searchParams.get("resource")).toBe("https://api.openai.com/v1");
    expect(first.authorize.searchParams.get("scope")).toBe(FULL_SCOPE);
    expect(first.authorize.searchParams.get("ext_agent_host_id")).toMatch(/^urn:uuid:/);
    expect(first.authorize.searchParams.get("ext_agent_host_id")).toBe(
      second.authorize.searchParams.get("ext_agent_host_id"),
    );
    for (const name of ["state", "nonce", "code_challenge"])
      expect(first.authorize.searchParams.get(name)).not.toBe(
        second.authorize.searchParams.get(name),
      );
    expect(first.authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect((await stat(join(directory, ".allmind"))).mode & 0o777).toBe(0o700);
    expect((await stat(join(directory, ".allmind/host.json"))).mode & 0o777).toBe(0o600);
    expect(network).not.toHaveBeenCalled();
  });

  it("exchanges with the issued client ID and exact PKCE/callback, then keeps tokens server-side", async () => {
    const { attempt, response } = await login();
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/?chatgpt=connected");
    const options = network.mock.calls[0]![1] as RequestInit;
    const body = options.body as URLSearchParams;
    expect(body.get("client_id")).toBe("oaiapp_test");
    expect(body.get("redirect_uri")).toBe(`${ORIGIN}/auth/callback`);
    expect(body.get("resource")).toBe("https://api.openai.com/v1");
    expect(createHash("sha256").update(body.get("code_verifier")!).digest("base64url")).toBe(
      attempt.authorize.searchParams.get("code_challenge"),
    );
    const publicStatus = await status();
    expect(publicStatus).toMatchObject({
      connected: true,
      planEnabled: true,
      email: "learner@example.com",
      model: "available-a",
      models: [
        { id: "available-a", name: "Available A" },
        { id: "available-b", name: "Available B" },
      ],
    });
    expect(JSON.stringify(publicStatus)).not.toMatch(/access-initial|refresh-initial|id_token/);
    expect((await stat(join(directory, ".allmind/chatgpt.json"))).mode & 0o777).toBe(0o600);
    const repeated = (await api.handleChatGptRequest(callbackRequest(attempt)))!;
    expect(repeated.headers.get("location")).toBe("/?chatgpt=error");
    expect(network.mock.calls.filter(([url]) => String(url).includes("/oauth/token"))).toHaveLength(
      1,
    );
  });

  it("rejects missing, mismatched and expired browser-bound state before exchange", async () => {
    let attempt = await begin();
    await api.handleChatGptRequest(callbackRequest(attempt, { state: "incorrect" }));
    expect((await status()).error).toMatch(/could not be verified/);
    attempt = await begin();
    const noCookie = request(
      `/auth/callback?state=${attempt.authorize.searchParams.get("state")}&code=x&client_id=oaiapp_test`,
    );
    await api.handleChatGptRequest(noCookie);
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 11 * 60_000);
    await api.handleChatGptRequest(callbackRequest(attempt));
    expect(network).not.toHaveBeenCalled();
  });

  it("requires the issued registration ID and ignores callback scopes", async () => {
    const attempt = await begin();
    const callback = callbackRequest(attempt);
    const url = new URL(callback.url);
    url.searchParams.delete("client_id");
    await api.handleChatGptRequest(new Request(url, callback));
    expect(network).not.toHaveBeenCalled();
    const { response } = await login({ scope: "openid profile email" });
    expect(response.headers.get("location")).toBe("/?chatgpt=connected");
    expect(await status()).toMatchObject({ connected: true, planEnabled: false, models: [] });
    await expect(api.authenticatedChatGptFetch("/models")).rejects.toMatchObject({
      status: 403,
      code: "plan_permission_required",
    });
  });

  it("retains an issued client ID after a consumed code cannot be redeemed", async () => {
    const attempt = await begin();
    network.mockResolvedValue(Response.json({ error: "invalid_grant" }, { status: 400 }));
    await api.handleChatGptRequest(callbackRequest(attempt));
    const retry = await begin();
    expect(retry.authorize.searchParams.get("client_id")).toBe("oaiapp_test");
    expect(retry.authorize.searchParams.has("agent_name_hint")).toBe(false);
    expect(await status()).toMatchObject({ connected: false });
  });

  it("rejects returning client and identity changes without replacing the active account", async () => {
    await login();
    const differentClient = await begin();
    network.mockClear();
    await api.handleChatGptRequest(
      callbackRequest(differentClient, { client_id: "oaiapp_unrelated" }),
    );
    expect(network).not.toHaveBeenCalled();
    const differentIdentity = await begin();
    const idToken = await token(differentIdentity.authorize.searchParams.get("nonce")!, {
      sub: "different-user",
    });
    network.mockImplementation(async (input: string | URL) =>
      String(input).includes("/oauth/token")
        ? Response.json(tokenResponse(idToken))
        : Response.json(MODELS),
    );
    await api.handleChatGptRequest(callbackRequest(differentIdentity));
    expect(await status()).toMatchObject({
      connected: true,
      email: "learner@example.com",
      error: expect.stringMatching(/same ChatGPT account/),
    });
    const saved = JSON.parse(await readFile(join(directory, ".allmind/chatgpt.json"), "utf8"));
    expect(saved.registration.subject).toBe("learner-subject");
  });

  it.each([
    { nonce: "wrong-nonce" },
    { iss: "https://untrusted.example" },
    { aud: "wrong-client" },
    { exp: 1 },
  ])("rejects an ID token with invalid OIDC claims %o", async (claims) => {
    const { response } = await login({}, claims);
    expect(response.headers.get("location")).toBe("/?chatgpt=error");
    expect(await status()).toMatchObject({ connected: false, planEnabled: false });
  });

  it("rejects an invalid signature without saving a connection", async () => {
    const attempt = await begin();
    const valid = await token(attempt.authorize.searchParams.get("nonce")!);
    const parts = valid.split(".");
    parts[2] = "invalid-signature";
    network.mockResolvedValue(Response.json(tokenResponse(parts.join("."))));
    await api.handleChatGptRequest(callbackRequest(attempt));
    expect(await status()).toMatchObject({ connected: false });
  });

  it("protects local endpoints against non-loopback Host, cross-origin and missing-origin writes", async () => {
    for (const rejected of [
      new Request("http://localhost:3210/api/chatgpt/status", {
        headers: { host: "localhost:3210" },
      }),
      request("/api/chatgpt/status", "GET", undefined, { host: "attacker.example" }),
      request("/api/chatgpt/connect", "POST", undefined, { origin: "https://attacker.example" }),
      new Request(`${ORIGIN}/api/chatgpt/connect`, {
        method: "POST",
        headers: { host: "127.0.0.1:3210" },
      }),
    ]) {
      const response = (await api.handleChatGptRequest(rejected))!;
      expect(response.status).toBe(403);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    await expect(api.authenticatedChatGptFetch("https://attacker.example/")).rejects.toMatchObject({
      code: "unsupported_route",
    });
    await expect(
      api.authenticatedChatGptFetch("/responses", { method: "GET" }),
    ).rejects.toMatchObject({ code: "unsupported_route" });
    expect(network).not.toHaveBeenCalled();
  });

  it("refuses a symlink in place of private connection storage", async () => {
    const other = join(directory, "unrelated");
    await mkdir(other);
    await symlink(other, join(directory, ".allmind"));
    const response = (await api.handleChatGptRequest(request("/api/chatgpt/status")))!;
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: expect.stringMatching(/private connection storage/),
    });
    expect(network).not.toHaveBeenCalled();
  });

  it("selects only current account models and remembers an available selection", async () => {
    await login();
    expect(await api.getSelectedChatGptModel()).toBe("available-a");
    expect(
      (await api.handleChatGptRequest(request("/api/chatgpt/model", "POST", { model: "hidden" })))!
        .status,
    ).toBe(400);
    expect(
      (await api.handleChatGptRequest(
        request("/api/chatgpt/model", "POST", { model: "available-b" }),
      ))!.status,
    ).toBe(200);
    expect(await api.getSelectedChatGptModel()).toBe("available-b");
  });

  it("serializes concurrent refreshes and atomically rotates both credentials", async () => {
    await login({ expires_in: 1 });
    network.mockImplementation(async (input: string | URL, options: RequestInit) => {
      if (String(input).includes("/oauth/token")) {
        const body = options.body as URLSearchParams;
        expect(body.get("client_id")).toBe("oaiapp_test");
        expect(body.get("resource")).toBe("https://api.openai.com/v1");
        expect(body.get("grant_type")).toBe("refresh_token");
        expect(body.get("refresh_token")).toBe("refresh-initial");
        expect(body.has("scope")).toBe(false);
        return Response.json({
          access_token: "access-rotated",
          refresh_token: "refresh-rotated",
          expires_in: 3600,
          token_type: "Bearer",
          scope: FULL_SCOPE,
        });
      }
      expect(new Headers(options.headers).get("authorization")).toBe("Bearer access-rotated");
      return Response.json(MODELS);
    });
    network.mockClear();
    await Promise.all([
      api.authenticatedChatGptFetch("/models"),
      api.authenticatedChatGptFetch("/models"),
      api.authenticatedChatGptFetch("/models"),
    ]);
    expect(network.mock.calls.filter(([url]) => String(url).includes("/oauth/token"))).toHaveLength(
      1,
    );
    const saved = JSON.parse(await readFile(join(directory, ".allmind/chatgpt.json"), "utf8"));
    expect(saved.credentials).toMatchObject({
      accessToken: "access-rotated",
      refreshToken: "refresh-rotated",
    });
  });

  it("clears terminally unusable tokens while retaining the issued registration", async () => {
    await login({ expires_in: 1 });
    network.mockImplementation(async () =>
      Response.json({ error: "invalid_grant" }, { status: 400 }),
    );
    await expect(api.authenticatedChatGptFetch("/models")).rejects.toMatchObject({
      status: 401,
      code: "sign_in_required",
    });
    expect(await status()).toMatchObject({ connected: false, planEnabled: false });
    const reconnect = await begin();
    expect(reconnect.authorize.searchParams.get("client_id")).toBe("oaiapp_test");
    expect(reconnect.authorize.searchParams.has("agent_name_hint")).toBe(false);
    expect(reconnect.authorize.searchParams.has("login_hint")).toBe(false);
    expect(reconnect.authorize.searchParams.has("id_token_hint")).toBe(false);
  });

  it("preserves credentials after a temporary refresh failure", async () => {
    await login({ expires_in: 1 });
    network.mockResolvedValue(Response.json({ error: "temporarily_unavailable" }, { status: 503 }));
    await expect(api.authenticatedChatGptFetch("/models")).rejects.toMatchObject({ status: 503 });
    const saved = JSON.parse(await readFile(join(directory, ".allmind/chatgpt.json"), "utf8"));
    expect(saved.credentials.refreshToken).toBe("refresh-initial");
  });

  it("revokes the renewable session, clears credentials and reuses registration without hints", async () => {
    const { attempt } = await login();
    network.mockImplementation(async (input: string | URL, options?: RequestInit) => {
      if (String(input).endsWith("openid-configuration"))
        return Response.json({
          issuer: "https://auth.openai.com",
          revocation_endpoint: "https://auth.openai.com/oauth/revoke",
        });
      expect(String(input)).toBe("https://auth.openai.com/oauth/revoke");
      const body = options?.body as URLSearchParams;
      expect(body.get("token")).toBe("refresh-initial");
      expect(body.get("client_id")).toBe("oaiapp_test");
      return new Response(null, { status: 200 });
    });
    const result = (await api.handleChatGptRequest(request("/api/chatgpt/disconnect", "POST")))!;
    expect(await result.json()).toEqual({ ok: true });
    expect(await status()).toMatchObject({ connected: false, planEnabled: false, models: [] });
    const reconnect = await begin();
    expect(reconnect.authorize.searchParams.get("client_id")).toBe("oaiapp_test");
    expect(reconnect.authorize.searchParams.get("ext_agent_host_id")).toBe(
      attempt.authorize.searchParams.get("ext_agent_host_id"),
    );
    expect(reconnect.authorize.searchParams.has("login_hint")).toBe(false);
  });

  it("finishes local disconnection with a warning when revocation cannot be confirmed", async () => {
    await login();
    network.mockRejectedValue(new Error("offline"));
    const result = (await api.handleChatGptRequest(request("/api/chatgpt/disconnect", "POST")))!;
    expect(await result.json()).toMatchObject({
      ok: true,
      warning: expect.stringMatching(/Remote revocation could not be confirmed/),
    });
    expect(await status()).toMatchObject({ connected: false });
    expect(await readFile(join(directory, ".allmind/chatgpt.json"), "utf8")).not.toMatch(
      /access-initial|refresh-initial|learner@example/,
    );
  });
});
