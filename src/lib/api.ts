import { findOfflineCopy, saveOfflineCopy } from "@/lib/offline/read-copies";

const CONFIGURED_API_BASE_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

const ACCESS_TOKEN_KEY = "vertex_access_token";
const REFRESH_TOKEN_KEY = "vertex_refresh_token";

type AuthTokens = {
  access_token: string;
  refresh_token: string;
};

export type AuthUser = {
  id: string;
  email: string;
  fullName?: string | null;
  avatarUrl?: string | null;
  roles?: Array<{ role: string; companyId?: string | null }>;
  mustChangePassword?: boolean;
};

function ensureApiUrl() {
  if (!CONFIGURED_API_BASE_URL) {
    throw new Error("Configure VITE_API_URL=/api no frontend e API_PROXY_TARGET apontando para o backend.");
  }

  if (typeof window !== "undefined") {
    try {
      const configuredUrl = new URL(CONFIGURED_API_BASE_URL, window.location.origin);

      if (configuredUrl.origin !== window.location.origin) {
        if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
          return "http://localhost:3000";
        }
        return "";
      }
    } catch {
      return "";
    }
  }

  return CONFIGURED_API_BASE_URL;
}

function canUseStorage() {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

export function getAccessToken() {
  if (!canUseStorage()) return null;
  return window.localStorage.getItem(ACCESS_TOKEN_KEY);
}

// Identificador local para separar contas. A autorização continua no servidor.
export function offlineUserId(): string | null {
  try {
    const part = getAccessToken()?.split(".")[1];
    if (!part) return null;
    const { sub } = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof sub === "string" && sub ? sub : null;
  } catch { return null; }
}

export function checkinKey() {
  return "vertex.field.checkin.v2:" + offlineUserId();
}

function getRefreshToken() {
  if (!canUseStorage()) return null;
  return window.localStorage.getItem(REFRESH_TOKEN_KEY);
}

export function hasAuthTokens() {
  return Boolean(getAccessToken() && getRefreshToken());
}

export function setAuthTokens(tokens: AuthTokens) {
  if (!canUseStorage()) return;
  window.localStorage.setItem(ACCESS_TOKEN_KEY, tokens.access_token);
  window.localStorage.setItem(REFRESH_TOKEN_KEY, tokens.refresh_token);
  window.dispatchEvent(new Event("vertex-auth-change"));
}

export function clearAuthTokens() {
  if (!canUseStorage()) return;
  window.localStorage.removeItem(checkinKey());
  window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  window.localStorage.removeItem(REFRESH_TOKEN_KEY);
  window.dispatchEvent(new Event("vertex-auth-change"));
}

// Toda tela de campo dispara getFieldMe() tanto no shell (route.tsx) quanto
// no próprio componente da página ao montar — se o access token já expirou,
// as duas chamadas tomam 401 quase ao mesmo tempo e cada uma tentava renovar
// o token sozinha. O backend roda rotação de refresh token (o antigo é
// invalidado ao emitir um novo), então a segunda renovação usava um
// refresh_token já trocado, falhava, e derrubava a sessão inteira — um
// "deslogou sozinho" que não tinha nada a ver com a tela em si. Compartilhar
// a mesma promise entre chamadas concorrentes elimina a corrida.
let refreshPromise: Promise<boolean> | null = null;

async function refreshAccessToken() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = doRefreshAccessToken().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

async function doRefreshAccessToken() {
  const refresh_token = getRefreshToken();
  if (!refresh_token) return false;

  const apiBase = ensureApiUrl();
  const response = await fetch(`${apiBase}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({ refresh_token }),
  });

  if (!response.ok) {
    if (![400, 401, 403].includes(response.status)) throw new ApiError("Falha temporária ao renovar sessão", response.status);
    clearAuthTokens();
    return false;
  }

  const tokens = (await response.json()) as AuthTokens;
  setAuthTokens(tokens);
  return true;
}

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

async function readError(response: Response) {
  try {
    const body = await response.json();
    if (Array.isArray(body.message)) return body.message.join("\n");
    return body.message || body.error || `Erro ${response.status}`;
  } catch {
    return `Erro ${response.status}`;
  }
}

// Na roça o celular costuma indicar "conectado" com um sinal que não carrega
// nada. Depois de uma espera curta sem resposta, as consultas que já têm cópia
// no aparelho deixam de aguardar a rede por um tempo, em vez de cada uma
// gastar o próprio limite de espera.
const QUICK_TIMEOUT_MS = 4000;
const WEAK_NETWORK_MS = 45_000;
let weakUntil = 0;

export function isNetworkWeak() {
  return (typeof navigator !== "undefined" && !navigator.onLine) || Date.now() < weakUntil;
}

if (typeof window !== "undefined") window.addEventListener("online", () => { weakUntil = 0; });

type ApiOptions = RequestInit & {
  auth?: boolean;
  retry?: boolean;
  /** A consulta tem cópia salva e quem chama cai nela sem esperar a rede. */
  quick?: boolean;
  /** Guarda a resposta no aparelho mesmo fora das telas de campo. */
  offlineCopy?: boolean;
};

let warming = false;

/** Executa uma consulta baixando dados novos para o uso offline, sem aceitar a cópia antiga. */
export function warmOffline<T>(run: () => Promise<T>): Promise<T> {
  warming = true;
  try { return run(); } finally { warming = false; }
}

// No app de campo toda consulta fica salva no aparelho, então qualquer tela
// abre sem internet com os últimos dados. As funções que informam `quick`
// cuidam da própria cópia.
export async function apiRequest<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const warm = warming;
  const owner = offlineUserId();
  const isRead = !options.body && (options.method ?? "GET") === "GET" && options.auth !== false;
  const inField = typeof window !== "undefined" && /^\/campo(\/|$)/.test(window.location.pathname);
  if (!isRead || options.quick !== undefined || !owner || !(warm || options.offlineCopy || inField)) {
    return sendRequest<T>(path, options);
  }
  const copy = warm ? undefined : await findOfflineCopy<T>(owner, path).catch(() => undefined);
  try {
    const data = await sendRequest<T>(path, {
      ...options,
      quick: Boolean(copy),
      ...(copy || options.signal ? {} : { signal: AbortSignal.timeout(warm ? 20000 : 12000) }),
    });
    await saveOfflineCopy(owner, path, data).catch(() => undefined);
    return data;
  } catch (error) {
    if (!copy || (error instanceof ApiError && error.status < 500)) throw error;
    return copy.data;
  }
}

async function sendRequest<T>(path: string, options: ApiOptions): Promise<T> {
  const { auth = true, retry = true, quick = false, offlineCopy: _copy, headers, body, ...init } = options;
  const requestHeaders = new Headers(headers);

  if (body && !requestHeaders.has("Content-Type")) {
    requestHeaders.set("Content-Type", "application/json");
  }

  if (auth) {
    const token = getAccessToken();
    if (token) requestHeaders.set("Authorization", `Bearer ${token}`);
  }

  const apiBase = ensureApiUrl();
  const normalizedPath = path.startsWith('/api/') ? path.replace('/api/', '/') : (path.startsWith('/') ? path : `/${path}`);
  const fieldRead = !body && /^\/(field\/|scheduled-tasks|tappers\/rotation|tapping-)/.test(normalizedPath);
  if (fieldRead && typeof navigator !== "undefined" && !navigator.onLine) throw new TypeError("Sem conexão");
  if (quick && isNetworkWeak()) throw new TypeError("Sinal sem resposta");
  const timeout = quick ? QUICK_TIMEOUT_MS : fieldRead ? 12000 : 0;
  let response: Response;
  try {
    response = await fetch(`${apiBase}${normalizedPath}`, {
      ...(timeout ? { signal: AbortSignal.timeout(timeout) } : {}),
      ...init,
      headers: requestHeaders,
      body,
    });
    weakUntil = 0;
  } catch (error) {
    if (timeout || init.signal) weakUntil = Date.now() + WEAK_NETWORK_MS;
    throw error;
  }

  if (response.status === 401 && auth && retry) {
    if (await refreshAccessToken()) {
      return sendRequest<T>(path, { ...options, retry: false });
    }
    clearAuthTokens();
    if (typeof window !== "undefined" && !window.location.pathname.startsWith("/auth")) {
      window.location.replace("/auth");
    }
  }

  if (!response.ok) {
    const errorMsg = await readError(response);
    console.error(`API Error [${path}]:`, errorMsg);
    throw new ApiError(errorMsg, response.status);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function login(email: string, password: string) {
  const tokens = await apiRequest<AuthTokens>("/auth/login", {
    method: "POST",
    auth: false,
    body: JSON.stringify({ email, password }),
  });
  setAuthTokens(tokens);
  return getCurrentUser();
}

export function getCurrentUser() {
  return apiRequest<AuthUser>("/auth/me");
}

export async function logout() {
  try {
    if (getAccessToken()) {
      await apiRequest<{ ok: boolean }>("/auth/logout", { method: "POST" });
    }
  } finally {
    clearAuthTokens();
  }
}

export type UploadedFile = {
  url: string;
  filename: string;
  originalName: string;
  size: number;
  mime: string;
};

export async function uploadFile(file: File, retry = true): Promise<UploadedFile> {
  const form = new FormData();
  form.append("file", file);
  const headers = new Headers();
  const token = getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const apiBase = ensureApiUrl();
  const response = await fetch(`${apiBase}/uploads`, {
    method: "POST",
    headers,
    body: form,
    signal: AbortSignal.timeout(60000),
  }).catch(() => {
    throw new Error("Sem sinal para enviar o arquivo. Tente novamente com internet.");
  });

  if (response.status === 401 && retry && (await refreshAccessToken())) {
    return uploadFile(file, false);
  }
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return (await response.json()) as UploadedFile;
}
