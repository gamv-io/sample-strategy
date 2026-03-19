'use server';

import { createGameServer } from '@gamvio/game-sdk/server';

const API_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:8080';

const gamvio = createGameServer({
  apiUrl: API_URL,
  gameId: '',
  apiSecret: '',
});

/** Resolve game ID from slug. */
export async function resolveGameId(slug: string): Promise<string | null> {
  return gamvio.resolveGameId(slug);
}

/** Start a game session -- wraps SDK server. */
export async function startGameSession(
  accessToken: string,
  gameId: string,
) {
  const server = createGameServer({ apiUrl: API_URL, gameId, apiSecret: '' });
  return server.startSession(accessToken);
}

/** Submit score with HMAC signing -- wraps SDK server. */
export async function submitScore(
  accessToken: string,
  sessionId: string,
  hmacKey: string,
  score: number,
  metadata: Record<string, unknown> = {},
) {
  const server = createGameServer({ apiUrl: API_URL, gameId: '', apiSecret: '' });
  return server.submitScore(accessToken, sessionId, hmacKey, score, metadata);
}
