import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";

// Public-client Sign in with ChatGPT. These credentials belong to AllMind only.
const ISSUER = "https://auth.openai.com";
const AUTHORIZE = `${ISSUER}/api/accounts/authorize`;
const TOKEN = `${ISSUER}/api/accounts/oauth/token`;
const RESOURCE = "https://api.openai.com/v1";
const SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const DATA_DIR = resolve(process.cwd(), ".allmind");
const COOKIE = "allmind_oauth";
const JWKS = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`));
const registrationSchema = z.object({ clientId: z.string().min(1), subject: z.string().min(1) });
const credentialsSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
  idToken: z.string().min(1),
  email: z.string().optional(),
  scopes: z.array(z.string()),
  expiresAt: z.number().finite(),
});
const savedSchema = z.object({
  registration: registrationSchema.optional(),
  retryClientId: z.string().min(1).optional(),
  credentials: credentialsSchema.optional(),
  model: z.string().optional(),
});
type Saved = z.infer<typeof savedSchema>;
type Credentials = z.infer<typeof credentialsSchema>;
type Model = { id: string; name: string };
type Attempt = {
  state: string;
  nonce: string;
  verifier: string;
  redirectUri: string;
  clientId: string;
  subject?: string | undefined;
  expiresAt: number;
  generation: number;
};
const attempts = new Map<string, Attempt>();
let queue: Promise<unknown> = Promise.resolve();
let lastError: string | undefined;
let generation = 0;
let catalog: { account: string; models: Model[]; expiresAt: number } | undefined;

export class ChatGptError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "ChatGptError";
  }
}

function failure(status: number, code: string, message: string): never {
  throw new ChatGptError(status, code, message);
}

function isFsError(error: unknown, code: string) {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

async function privateDirectory() {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const stat = await lstat(DATA_DIR);
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    (process.getuid && stat.uid !== process.getuid())
  )
    failure(500, "storage_unavailable", "AllMind's private connection storage is unavailable.");
  await chmod(DATA_DIR, 0o700);
}

async function readPrivate(name: string): Promise<unknown | undefined> {
  await privateDirectory();
  const path = join(DATA_DIR, name);
  try {
    const stat = await lstat(path);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      (process.getuid && stat.uid !== process.getuid())
    )
      failure(500, "storage_unavailable", "AllMind's private connection storage is unavailable.");
    await chmod(path, 0o600);
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (isFsError(error, "ENOENT")) return undefined;
    throw error;
  }
}

async function writePrivate(name: string, value: unknown) {
  const temporary = join(DATA_DIR, `.${name}.${randomUUID()}.tmp`);
  try {
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(JSON.stringify(value), "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, join(DATA_DIR, name));
  } finally {
    await rm(temporary, { force: true });
  }
}

async function readSaved(): Promise<Saved> {
  const value = await readPrivate("chatgpt.json");
  return value === undefined ? {} : savedSchema.parse(value);
}

// The filesystem lock also protects a rotating refresh token when two local
// AllMind processes share the same project directory.
function withStorageLock<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(async () => {
    await privateDirectory();
    const lock = join(DATA_DIR, "chatgpt.lock");
    const deadline = Date.now() + 12_000;
    while (true) {
      try {
        await mkdir(lock, { mode: 0o700 });
        break;
      } catch (error) {
        if (!isFsError(error, "EEXIST")) throw error;
        // A crashed process cannot retain the lock forever. Requests below have
        // a 20-second network deadline; two minutes leaves a generous margin.
        const stat = await lstat(lock).catch(() => undefined);
        if (
          stat &&
          stat.isDirectory() &&
          !stat.isSymbolicLink() &&
          Date.now() - stat.mtimeMs > 120_000
        ) {
          await rm(lock, { recursive: true, force: true });
          continue;
        }
        if (Date.now() >= deadline)
          failure(503, "connection_busy", "The ChatGPT connection is busy. Try again in a moment.");
        await delay(80);
      }
    }
    try {
      return await work();
    } finally {
      await rm(lock, { recursive: true, force: true });
    }
  });
  queue = result.catch(() => undefined);
  return result;
}

async function hostId() {
  const value = await readPrivate("host.json");
  const parsed = z.object({ id: z.string().regex(/^urn:uuid:[0-9a-f-]{36}$/i) }).safeParse(value);
  if (value !== undefined && !parsed.success)
    failure(500, "storage_unavailable", "AllMind's saved host identity could not be read.");
  if (parsed.success) return parsed.data.id;
  const id = `urn:uuid:${randomUUID()}`;
  await writePrivate("host.json", { id });
  return id;
}

function planEnabled(credentials: Credentials) {
  return (
    credentials.scopes.includes("chatgpt.tokens.use.direct") &&
    credentials.scopes.includes("resource.invoke")
  );
}

async function requestTokens(body: URLSearchParams) {
  let response: Response;
  try {
    response = await fetch(TOKEN, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    failure(503, "connection_unavailable", "ChatGPT could not be reached. Try again in a moment.");
  }
  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const parsed = z
      .object({
        error: z.union([z.string(), z.object({ code: z.string().optional() })]).optional(),
      })
      .safeParse(payload);
    const error = parsed.success ? parsed.data.error : undefined;
    const code = typeof error === "string" ? error : error?.code;
    const terminal = new Set([
      "invalid_grant",
      "invalid_refresh_token",
      "token_expired",
      "refresh_token_expired",
      "refresh_token_invalidated",
      "refresh_token_reused",
    ]);
    if (code && terminal.has(code))
      failure(401, "sign_in_required", "Please connect your ChatGPT account again.");
    if (code === "invalid_client")
      failure(
        400,
        "invalid_client",
        "ChatGPT could not recognize this AllMind connection. Please reconnect.",
      );
    failure(
      response.status >= 500 ? 503 : 400,
      "authorization_failed",
      "ChatGPT authorization could not be completed. Please try connecting again.",
    );
  }
  const parsed = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1).optional(),
      id_token: z.string().min(1).optional(),
      token_type: z.string(),
      expires_in: z.number().positive().finite(),
      scope: z.string().optional(),
    })
    .safeParse(payload);
  if (!parsed.success || parsed.data.token_type.toLowerCase() !== "bearer")
    failure(
      502,
      "invalid_token_response",
      "ChatGPT returned an incomplete connection. Please reconnect.",
    );
  return parsed.data;
}

async function revokeSession(saved: Saved): Promise<boolean> {
  if (!saved.registration || !saved.credentials?.refreshToken) return true;
  try {
    const discovery = await fetch(`${ISSUER}/.well-known/openid-configuration`, {
      redirect: "error",
      signal: AbortSignal.timeout(4_000),
    });
    if (!discovery.ok) return false;
    const config = z
      .object({ issuer: z.literal(ISSUER), revocation_endpoint: z.string().url() })
      .parse(await discovery.json());
    const endpoint = new URL(config.revocation_endpoint);
    if (endpoint.origin !== ISSUER || endpoint.username || endpoint.password) return false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token: saved.credentials.refreshToken,
            token_type_hint: "refresh_token",
            client_id: saved.registration.clientId,
          }),
          redirect: "error",
          signal: AbortSignal.timeout(4_000),
        });
        if (response.status === 200) return true;
        if (response.status < 500) return false;
      } catch {
        /* Retry once while the renewable session is still available. */
      }
      if (attempt === 0) await delay(150);
    }
  } catch {
    /* Local disconnection still completes if discovery is unavailable. */
  }
  return false;
}

async function verifyIdentity(idToken: string, clientId: string, nonce?: string) {
  try {
    const { payload } = await jwtVerify(idToken, JWKS, {
      issuer: ISSUER,
      audience: clientId,
      requiredClaims: ["sub", "exp", "iat"],
      clockTolerance: 5,
    });
    if (
      typeof payload.sub !== "string" ||
      !payload.sub.trim() ||
      (nonce !== undefined && payload["nonce"] !== nonce)
    )
      throw new Error("Invalid identity");
    return {
      subject: payload.sub,
      email: typeof payload["email"] === "string" ? payload["email"] : undefined,
    };
  } catch {
    failure(
      400,
      "identity_not_verified",
      "The ChatGPT sign-in could not be verified. Please connect again.",
    );
  }
}

async function refreshSaved(saved: Saved): Promise<Saved> {
  if (!saved.registration || !saved.credentials)
    failure(401, "sign_in_required", "Connect your ChatGPT account to use the tutor.");
  if (!saved.credentials.refreshToken) {
    const { credentials: _credentials, ...remaining } = saved;
    await writePrivate("chatgpt.json", remaining);
    catalog = undefined;
    failure(401, "sign_in_required", "Please connect your ChatGPT account again.");
  }
  const previous = saved.credentials;
  try {
    const tokens = await requestTokens(
      new URLSearchParams({
        grant_type: "refresh_token",
        client_id: saved.registration.clientId,
        refresh_token: previous.refreshToken!,
        resource: RESOURCE,
      }),
    );
    let email = previous.email;
    if (tokens.id_token) {
      const identity = await verifyIdentity(tokens.id_token, saved.registration.clientId);
      if (identity.subject !== saved.registration.subject)
        failure(401, "identity_not_verified", "The ChatGPT account changed. Please connect again.");
      email = identity.email;
    }
    const credentials: Credentials = {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? previous.refreshToken,
      idToken: tokens.id_token ?? previous.idToken,
      scopes:
        tokens.scope === undefined ? previous.scopes : tokens.scope.split(/\s+/).filter(Boolean),
      expiresAt: Date.now() + tokens.expires_in * 1000,
      ...(email ? { email } : {}),
    };
    const updated = { ...saved, credentials };
    await writePrivate("chatgpt.json", updated);
    return updated;
  } catch (error) {
    if (
      error instanceof ChatGptError &&
      ["sign_in_required", "identity_not_verified"].includes(error.code)
    ) {
      const { credentials: _credentials, ...remaining } = saved;
      await writePrivate("chatgpt.json", remaining);
      catalog = undefined;
    }
    throw error;
  }
}

async function authorized(forceAfterToken?: string): Promise<Credentials> {
  return withStorageLock(async () => {
    let saved = await readSaved();
    if (!saved.registration || !saved.credentials)
      failure(401, "sign_in_required", "Connect your ChatGPT account to use the tutor.");
    if (
      saved.credentials.expiresAt <= Date.now() + 60_000 ||
      (forceAfterToken && saved.credentials.accessToken === forceAfterToken)
    )
      saved = await refreshSaved(saved);
    if (!saved.credentials || !planEnabled(saved.credentials))
      failure(
        403,
        "plan_permission_required",
        "Enable ChatGPT plan usage by connecting your account again.",
      );
    return saved.credentials;
  });
}

export async function authenticatedChatGptFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  if (!((path === "/models" && method === "GET") || (path === "/responses" && method === "POST")))
    failure(400, "unsupported_route", "This ChatGPT operation is unavailable.");
  let credentials = await authorized();
  const send = async () => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${credentials.accessToken}`);
    try {
      return await fetch(`${RESOURCE}${path}`, {
        ...init,
        method,
        headers,
        redirect: "error",
        signal: init.signal ?? AbortSignal.timeout(120_000),
      });
    } catch {
      failure(
        503,
        "connection_unavailable",
        "ChatGPT could not be reached. Try again in a moment.",
      );
    }
  };
  let response = await send();
  if (response.status === 401) {
    await response.body?.cancel();
    credentials = await authorized(credentials.accessToken);
    response = await send();
  }
  return response;
}

async function availableModels(): Promise<Model[]> {
  const saved = await readSaved();
  if (!saved.registration || !saved.credentials || !planEnabled(saved.credentials))
    failure(401, "sign_in_required", "Connect your ChatGPT account to choose a model.");
  const account = `${saved.registration.clientId}:${saved.registration.subject}`;
  if (catalog?.account === account && catalog.expiresAt > Date.now()) return catalog.models;
  const response = await authenticatedChatGptFetch("/models");
  if (!response.ok)
    failure(
      response.status,
      "models_unavailable",
      "ChatGPT's available models could not be loaded. Try again shortly.",
    );
  const parsed = z
    .object({
      models: z.array(
        z.object({
          slug: z.string().min(1),
          display_name: z.string().min(1),
          visibility: z.string(),
        }),
      ),
    })
    .safeParse(await response.json().catch(() => null));
  if (!parsed.success)
    failure(
      502,
      "models_unavailable",
      "ChatGPT's available models could not be loaded. Try again shortly.",
    );
  const models = parsed.data.models
    .filter((model) => model.visibility === "list")
    .map((model) => ({ id: model.slug, name: model.display_name }));
  catalog = { account, models, expiresAt: Date.now() + 5 * 60_000 };
  return models;
}

export async function getSelectedChatGptModel(): Promise<string> {
  const models = await availableModels();
  const saved = await readSaved();
  const selected = models.find((model) => model.id === saved.model) ?? models[0];
  if (!selected)
    failure(403, "models_unavailable", "No tutor models are available for this ChatGPT account.");
  return selected.id;
}

function json(body: unknown, status = 200, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      ...headers,
    },
  });
}

function localUrl(request: Request) {
  const url = new URL(request.url);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    url.username ||
    url.password ||
    request.headers.get("host") !== url.host
  )
    failure(403, "local_only", "Open AllMind at its http://127.0.0.1 address to use ChatGPT.");
  if (request.method === "POST" && request.headers.get("origin") !== url.origin)
    failure(403, "invalid_origin", "This request must come from your AllMind window.");
  return url;
}

async function status() {
  let saved = await readSaved();
  let error = lastError;
  let models: Model[] = [];
  if (saved.credentials && planEnabled(saved.credentials)) {
    try {
      models = await availableModels();
    } catch (caught) {
      error =
        caught instanceof ChatGptError
          ? caught.message
          : "The ChatGPT connection could not be checked. Please try again.";
    }
    saved = await readSaved();
  }
  return {
    connected: Boolean(saved.registration && saved.credentials),
    ...(saved.credentials?.email ? { email: saved.credentials.email } : {}),
    planEnabled: Boolean(saved.credentials && planEnabled(saved.credentials)),
    model: models.find((model) => model.id === saved.model)?.id ?? models[0]?.id ?? null,
    models,
    ...(error ? { error } : {}),
  };
}

async function connect(url: URL) {
  const authUrl = await withStorageLock(async () => {
    const saved = await readSaved();
    const host = await hostId();
    const clientId = saved.registration?.clientId ?? saved.retryClientId ?? "dynamic_agent_client";
    const browserKey = randomBytes(32).toString("base64url");
    const attempt: Attempt = {
      state: randomBytes(32).toString("base64url"),
      nonce: randomBytes(32).toString("base64url"),
      verifier: randomBytes(64).toString("base64url"),
      redirectUri: `${url.origin}/auth/callback`,
      clientId,
      subject: saved.registration?.subject,
      expiresAt: Date.now() + 10 * 60_000,
      generation,
    };
    for (const [key, existing] of attempts)
      if (existing.expiresAt <= Date.now()) attempts.delete(key);
    if (attempts.size >= 32) attempts.delete(attempts.keys().next().value!);
    attempts.set(browserKey, attempt);
    const authorize = new URL(AUTHORIZE);
    authorize.search = new URLSearchParams({
      client_id: clientId,
      ...(clientId === "dynamic_agent_client" ? { agent_name_hint: "AllMind" } : {}),
      ext_agent_host_id: host,
      response_type: "code",
      redirect_uri: attempt.redirectUri,
      scope: SCOPE,
      resource: RESOURCE,
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(attempt.verifier).digest("base64url"),
      ...(saved.credentials?.email ? { login_hint: saved.credentials.email } : {}),
      ...(saved.credentials && !planEnabled(saved.credentials) ? { prompt: "consent" } : {}),
    }).toString();
    return { url: authorize.toString(), browserKey };
  });
  lastError = undefined;
  return json({ url: authUrl.url }, 200, {
    "set-cookie": `${COOKIE}=${authUrl.browserKey}; Path=/auth/callback; HttpOnly; SameSite=Lax; Max-Age=600`,
  });
}

function equal(a: string, b: string) {
  const first = Buffer.from(a);
  const second = Buffer.from(b);
  return first.length === second.length && timingSafeEqual(first, second);
}

async function callback(request: Request, url: URL) {
  try {
    const cookie = request.headers
      .get("cookie")
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${COOKIE}=`))
      ?.slice(COOKIE.length + 1);
    const attempt = cookie ? attempts.get(cookie) : undefined;
    if (cookie) attempts.delete(cookie);
    if (
      !attempt ||
      attempt.expiresAt <= Date.now() ||
      !equal(url.searchParams.get("state") ?? "", attempt.state) ||
      `${url.origin}${url.pathname}` !== attempt.redirectUri
    )
      failure(
        400,
        "invalid_state",
        "This ChatGPT sign-in expired or could not be verified. Please connect again.",
      );
    if (url.searchParams.has("error"))
      failure(
        400,
        "authorization_declined",
        "ChatGPT sign-in was canceled. You can connect again whenever you are ready.",
      );
    const code = url.searchParams.get("code");
    const issued = url.searchParams.get("client_id");
    if (
      !code ||
      (attempt.clientId === "dynamic_agent_client" &&
        (!issued || issued === "dynamic_agent_client")) ||
      (issued && attempt.clientId !== "dynamic_agent_client" && issued !== attempt.clientId)
    )
      failure(
        400,
        "invalid_callback",
        "ChatGPT registration was incomplete. Please connect again.",
      );
    const clientId = issued ?? attempt.clientId;
    await withStorageLock(async () => {
      if (attempt.generation !== generation)
        failure(400, "authorization_canceled", "This sign-in was canceled. Please connect again.");
      const saved = await readSaved();
      let tokens;
      try {
        tokens = await requestTokens(
          new URLSearchParams({
            grant_type: "authorization_code",
            client_id: clientId,
            code,
            code_verifier: attempt.verifier,
            redirect_uri: attempt.redirectUri,
            resource: RESOURCE,
          }),
        );
      } catch (error) {
        if (
          error instanceof ChatGptError &&
          error.code === "sign_in_required" &&
          !saved.registration
        )
          await writePrivate("chatgpt.json", { ...saved, retryClientId: clientId });
        throw error;
      }
      if (!tokens.id_token)
        failure(
          400,
          "identity_not_verified",
          "ChatGPT did not return a verified identity. Please connect again.",
        );
      const identity = await verifyIdentity(tokens.id_token, clientId, attempt.nonce);
      if (attempt.subject && identity.subject !== attempt.subject)
        failure(
          400,
          "account_mismatch",
          "Please connect the same ChatGPT account used for this registration.",
        );
      const credentials: Credentials = {
        accessToken: tokens.access_token,
        ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
        idToken: tokens.id_token,
        ...(identity.email ? { email: identity.email } : {}),
        scopes: tokens.scope?.split(/\s+/).filter(Boolean) ?? [],
        expiresAt: Date.now() + tokens.expires_in * 1000,
      };
      await writePrivate("chatgpt.json", {
        registration: { clientId, subject: identity.subject },
        credentials,
        ...(saved.model ? { model: saved.model } : {}),
      });
      catalog = undefined;
    });
    lastError = undefined;
  } catch (error) {
    lastError =
      error instanceof ChatGptError
        ? error.message
        : "The ChatGPT connection could not be saved. Please try connecting again.";
  }
  return new Response(null, {
    status: 303,
    headers: {
      location: lastError ? "/?chatgpt=error" : "/?chatgpt=connected",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "set-cookie": `${COOKIE}=; Path=/auth/callback; HttpOnly; SameSite=Lax; Max-Age=0`,
    },
  });
}

export async function handleChatGptRequest(request: Request): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (!path.startsWith("/api/chatgpt/") && path !== "/auth/callback") return null;
  try {
    const url = localUrl(request);
    if (path === "/auth/callback" && request.method === "GET") return callback(request, url);
    if (path === "/api/chatgpt/status" && request.method === "GET") return json(await status());
    if (path === "/api/chatgpt/connect" && request.method === "POST") return await connect(url);
    if (path === "/api/chatgpt/disconnect" && request.method === "POST") {
      generation += 1;
      let warning: string | undefined;
      await withStorageLock(async () => {
        const saved = await readSaved();
        if (!(await revokeSession(saved)))
          warning =
            "Disconnected from AllMind. Remote revocation could not be confirmed; remove AllMind in ChatGPT Settings to end its remote access.";
        await writePrivate("chatgpt.json", {
          ...(saved.registration ? { registration: saved.registration } : {}),
          ...(saved.retryClientId ? { retryClientId: saved.retryClientId } : {}),
        });
        attempts.clear();
        catalog = undefined;
        lastError = warning;
      });
      return json({ ok: true, ...(warning ? { warning } : {}) });
    }
    if (path === "/api/chatgpt/model" && request.method === "POST") {
      const text = await request.text();
      if (text.length > 2048)
        failure(400, "invalid_model", "Choose a model from the available list.");
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        failure(400, "invalid_model", "Choose a model from the available list.");
      }
      const body = z.object({ model: z.string().min(1).max(200) }).safeParse(value);
      const models = await availableModels();
      if (!body.success || !models.some((model) => model.id === body.data.model))
        failure(400, "invalid_model", "Choose a model from the available list.");
      await withStorageLock(async () => {
        const saved = await readSaved();
        await writePrivate("chatgpt.json", { ...saved, model: body.data.model });
      });
      return json({ ok: true });
    }
    return json({ error: "This ChatGPT operation is unavailable." }, 405);
  } catch (error) {
    const known = error instanceof ChatGptError;
    return json(
      {
        error: known
          ? error.message
          : "The ChatGPT connection could not be updated. Please try again.",
      },
      known ? error.status : 500,
    );
  }
}
