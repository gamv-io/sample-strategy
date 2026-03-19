'use client';

import { useState, lazy, Suspense } from 'react';
import { getAllGames, getGame } from '@/games/registry';
import type { GameProps } from '@/games/registry';
import { getTestToken, startSession, submitScore, getLeaderboard, getMyRank } from '@/lib/gamvio';
import { GamvioGameProvider, useGamvio } from '@gamvio/game-sdk/client';
import { useEffect } from 'react';

export default function HomePage() {
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [playerName, setPlayerName] = useState('Player');
  const [loading, setLoading] = useState(true);
  const games = getAllGames();

  useEffect(() => {
    getTestToken().then((t) => {
      if (t) {
        setToken(t.token);
        setPlayerName(t.display_name);
      }
      setLoading(false);
    });
  }, []);

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: '#0a0a12', color: '#fff' }}>
        <p>Connecting to Gamvio...</p>
      </div>
    );
  }

  if (!token) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', height: '100vh', background: '#0a0a12', color: '#fff', gap: 16 }}>
        <h1 style={{ fontSize: 24 }}>Gamvio Strategy & Puzzle Sample</h1>
        <p style={{ color: '#888' }}>Set GAMVIO_API_KEY in .env.local to enable test mode</p>
      </div>
    );
  }

  if (selectedSlug) {
    const game = getGame(selectedSlug);
    if (!game) return null;
    const GameComponent = lazy(game.loader);
    return (
      <div style={{ background: '#0a0a12', minHeight: '100vh' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderBottom: '1px solid #333' }}>
          <button onClick={() => setSelectedSlug(null)} style={{ background: 'none', border: '1px solid #555', borderRadius: 8, padding: '6px 14px', color: '#ccc', cursor: 'pointer' }}>← Back</button>
          <span style={{ color: '#fff', fontWeight: 600 }}>{game.title}</span>
        </div>
        <Suspense fallback={<div style={{ textAlign: 'center', padding: 40, color: '#888' }}>Loading...</div>}>
          <GameComponent accessToken={token} userName={playerName} slug={selectedSlug} />
        </Suspense>
      </div>
    );
  }

  return (
    <div style={{ background: '#0a0a12', minHeight: '100vh', padding: 24 }}>
      <div style={{ maxWidth: 600, margin: '0 auto' }}>
        <h1 style={{ color: '#00E5FF', fontSize: 28, fontWeight: 700, marginBottom: 8 }}>🎮 Gamvio Strategy & Puzzle Sample</h1>
        <p style={{ color: '#888', marginBottom: 24 }}>5 strategy games built with @gamvio/game-sdk</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {games.map((g) => (
            <button
              key={g.slug}
              onClick={() => setSelectedSlug(g.slug)}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', background: '#1a1a2e', border: '1px solid #333', borderRadius: 12, color: '#fff', fontSize: 16, fontWeight: 600, cursor: 'pointer', transition: 'border-color 0.15s' }}
              onMouseOver={(e) => (e.currentTarget.style.borderColor = '#00E5FF')}
              onMouseOut={(e) => (e.currentTarget.style.borderColor = '#333')}
            >
              {g.title}
              <span style={{ color: '#00E5FF' }}>Play →</span>
            </button>
          ))}
        </div>
        <p style={{ color: '#555', fontSize: 12, marginTop: 24, textAlign: 'center' }}>
          Built with <a href="https://gamv.io/developers" style={{ color: '#00E5FF' }}>@gamvio/game-sdk</a> · <a href="https://github.com/gamv-io/sample-strategy" style={{ color: '#00E5FF' }}>Source on GitHub</a>
        </p>
      </div>
    </div>
  );
}
