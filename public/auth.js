// Spotify sign-in using Authorization Code with PKCE, which needs no client secret.
const TOKENS = 'az.tokens';
const PENDING = 'az.pending';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const EXPIRY_MARGIN_MS = 60_000;
const PLAY_SCOPE = 'user-modify-playback-state';
const DEVICES_SCOPE = 'user-read-playback-state';
const SCOPES = `user-library-read ${PLAY_SCOPE} ${DEVICES_SCOPE}`;

export class SignInRequired extends Error {}

export const redirectUri = () => `${location.origin}/callback`;
export const isSignedIn = () => Boolean(readTokens());
const hasScope = (scope) => Boolean(readTokens()?.scope?.split(' ').includes(scope));
/** These are false for sign-ins made before the page asked for that permission. */
export const canPlay = () => hasScope(PLAY_SCOPE);
export const canSeeDevices = () => hasScope(DEVICES_SCOPE);
export const signOut = () => localStorage.removeItem(TOKENS);

function readTokens() {
  return JSON.parse(localStorage.getItem(TOKENS));
}

function saveTokens(data, previous) {
  const tokens = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? previous?.refreshToken,
    scope: data.scope ?? previous?.scope,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  localStorage.setItem(TOKENS, JSON.stringify(tokens));
  return tokens.accessToken;
}

const base64url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const randomString = () => base64url(crypto.getRandomValues(new Uint8Array(48)));

export async function signIn(clientId) {
  const verifier = randomString();
  const state = randomString();
  // Not sessionStorage, as Android may bring the listener back in another window.
  localStorage.setItem(PENDING, JSON.stringify({ verifier, state }));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  location.assign(`https://accounts.spotify.com/authorize?${new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri(),
    scope: SCOPES,
    state,
    code_challenge_method: 'S256',
    code_challenge: base64url(new Uint8Array(hash)),
  })}`);
}

/** Completes sign-in when Spotify has sent the browser back to /callback. */
export async function finishSignIn(clientId) {
  if (location.pathname !== '/callback') return;
  const params = new URLSearchParams(location.search);
  const pending = JSON.parse(localStorage.getItem(PENDING));
  localStorage.removeItem(PENDING);
  history.replaceState(null, '', '/');

  if (!pending || params.get('state') !== pending.state) {
    throw new Error('That sign-in link has expired. Please connect again.');
  }
  if (params.get('error')) throw new Error('Spotify sign-in was cancelled.');
  const data = await requestTokens({
    client_id: clientId,
    grant_type: 'authorization_code',
    code: params.get('code'),
    redirect_uri: redirectUri(),
    code_verifier: pending.verifier,
  });
  saveTokens({ ...data, scope: data.scope ?? SCOPES }); // Left out when it is what we asked for.
}

/** A valid access token, refreshed first if needed. `rejected` is one Spotify refused. */
export function getAccessToken(clientId, rejected) {
  // The lock stops two tabs from spending the same refresh token.
  return navigator.locks.request('az.refresh', async () => {
    const tokens = readTokens();
    if (!tokens) throw new SignInRequired('Please connect to Spotify.');
    if (tokens.accessToken !== rejected && Date.now() < tokens.expiresAt - EXPIRY_MARGIN_MS) {
      return tokens.accessToken;
    }
    const data = await requestTokens({
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
    });
    if (!readTokens()) throw new SignInRequired('Please connect to Spotify.');
    return saveTokens(data, tokens);
  });
}

async function requestTokens(fields) {
  const res = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams(fields) });
  if (res.ok) return res.json();
  const { error } = await res.json().catch(() => ({}));
  if (error === 'invalid_client') {
    throw new Error('Spotify did not recognise that Client ID. Use "Change Client ID" to check it.');
  }
  if (error === 'invalid_grant') {
    signOut();
    throw new SignInRequired('Your Spotify sign-in has expired. Please connect again.');
  }
  throw new Error(`Spotify sign-in failed (${error ?? res.status}). Please try again.`);
}
