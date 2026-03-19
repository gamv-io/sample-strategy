'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { resolveGameId, startGameSession, submitScore } from './actions';

interface PortalMazeGameProps {
  accessToken: string;
  userName: string;
  slug: string;
}

type GameState = 'idle' | 'playing' | 'level-complete' | 'game-over';
type Cell = number; // bitmask: 1=N, 2=E, 4=S, 8=W walls; 16=visited; 32=portal; 64=key; 128=door; 256=start; 512=end

const WALL_N = 1, WALL_E = 2, WALL_S = 4, WALL_W = 8;
const LS_KEY = 'portal-maze-highscore';

interface Portal { r: number; c: number; color: string; pairR: number; pairC: number; oneWay?: boolean }
interface Key { r: number; c: number; color: string }
interface Door { r: number; c: number; color: string }

interface Level {
  size: number;
  maze: Cell[][];
  portals: Portal[];
  keys: Key[];
  doors: Door[];
  start: [number, number];
  end: [number, number];
  movingWalls?: { r: number; c: number; dir: 'h' | 'v' }[];
}

const PORTAL_COLORS = ['#3b82f6', '#f97316', '#22c55e', '#a855f7', '#ef4444'];
const PORTAL_NAMES = ['Blue', 'Orange', 'Green', 'Purple', 'Red'];

/** Generate maze using recursive backtracking */
function generateMaze(size: number): Cell[][] {
  const maze: Cell[][] = Array.from({ length: size }, () =>
    Array(size).fill(WALL_N | WALL_E | WALL_S | WALL_W)
  );
  const visited: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const dirs: [number, number, number, number][] = [
    [-1, 0, WALL_N, WALL_S], // N
    [0, 1, WALL_E, WALL_W],  // E
    [1, 0, WALL_S, WALL_N],  // S
    [0, -1, WALL_W, WALL_E], // W
  ];

  function carve(r: number, c: number) {
    visited[r][c] = true;
    const shuffled = [...dirs].sort(() => Math.random() - 0.5);
    for (const [dr, dc, wall, oppWall] of shuffled) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < size && nc >= 0 && nc < size && !visited[nr][nc]) {
        maze[r][c] &= ~wall;
        maze[nr][nc] &= ~oppWall;
        carve(nr, nc);
      }
    }
  }

  carve(0, 0);
  return maze;
}

/** Place portals in random locations, ensuring they're not at start/end */
function placePortals(maze: Cell[][], size: number, count: number, hasOneWay: boolean): Portal[] {
  const portals: Portal[] = [];
  const used = new Set(['0-0', `${size - 1}-${size - 1}`]);

  for (let i = 0; i < count; i++) {
    let r1: number, c1: number, r2: number, c2: number;
    do { r1 = Math.floor(Math.random() * size); c1 = Math.floor(Math.random() * size); } while (used.has(`${r1}-${c1}`));
    used.add(`${r1}-${c1}`);
    do { r2 = Math.floor(Math.random() * size); c2 = Math.floor(Math.random() * size); } while (used.has(`${r2}-${c2}`));
    used.add(`${r2}-${c2}`);

    const isOneWay = hasOneWay && i === count - 1;
    portals.push({ r: r1, c: c1, color: PORTAL_COLORS[i], pairR: r2, pairC: c2, oneWay: isOneWay });
    if (!isOneWay) {
      portals.push({ r: r2, c: c2, color: PORTAL_COLORS[i], pairR: r1, pairC: c1 });
    } else {
      // One-way: only entry portal, exit has no portal back
      portals.push({ r: r2, c: c2, color: PORTAL_COLORS[i], pairR: -1, pairC: -1 });
    }
  }
  return portals;
}

function placeKeys(size: number, count: number, usedPositions: Set<string>): { keys: Key[]; doors: Door[] } {
  const keys: Key[] = [];
  const doors: Door[] = [];
  const colors = ['#fbbf24', '#06b6d4', '#ec4899'];

  for (let i = 0; i < count; i++) {
    let kr: number, kc: number, dr: number, dc: number;
    do { kr = Math.floor(Math.random() * size); kc = Math.floor(Math.random() * size); } while (usedPositions.has(`${kr}-${kc}`));
    usedPositions.add(`${kr}-${kc}`);
    // Place door closer to exit
    do { dr = Math.floor(Math.random() * (size / 2)) + Math.floor(size / 2); dc = Math.floor(Math.random() * (size / 2)) + Math.floor(size / 2); } while (usedPositions.has(`${dr}-${dc}`));
    usedPositions.add(`${dr}-${dc}`);
    keys.push({ r: kr, c: kc, color: colors[i % colors.length] });
    doors.push({ r: dr, c: dc, color: colors[i % colors.length] });
  }
  return { keys, doors };
}

function generateLevel(levelNum: number): Level {
  const sizes = [11, 13, 15, 17, 19];
  const portalCounts = [1, 2, 3, 4, 5];
  const size = sizes[levelNum - 1] || 19;
  const pCount = portalCounts[levelNum - 1] || 5;
  const maze = generateMaze(size);
  const hasOneWay = levelNum >= 4;
  const portals = placePortals(maze, size, pCount, hasOneWay);

  const usedPositions = new Set(['0-0', `${size - 1}-${size - 1}`]);
  portals.forEach(p => { usedPositions.add(`${p.r}-${p.c}`); });

  let keys: Key[] = [];
  let doors: Door[] = [];
  if (levelNum >= 3) {
    const result = placeKeys(size, Math.min(levelNum - 2, 3), usedPositions);
    keys = result.keys;
    doors = result.doors;
  }

  return {
    size,
    maze,
    portals,
    keys,
    doors,
    start: [0, 0],
    end: [size - 1, size - 1],
  };
}

export function PortalMazeGame({ accessToken, userName, slug }: PortalMazeGameProps) {
  const [gameState, setGameState] = useState<GameState>('idle');
  const [level, setLevel] = useState<Level | null>(null);
  const [levelNum, setLevelNum] = useState(1);
  const [playerPos, setPlayerPos] = useState<[number, number]>([0, 0]);
  const [moves, setMoves] = useState(0);
  const [timer, setTimer] = useState(0);
  const [totalScore, setTotalScore] = useState(0);
  const [highScore, setHighScore] = useState(0);
  const [collectedKeys, setCollectedKeys] = useState<Set<string>>(new Set());
  const [openedDoors, setOpenedDoors] = useState<Set<string>>(new Set());
  const [visitedCells, setVisitedCells] = useState<Set<string>>(new Set());
  const [teleporting, setTeleporting] = useState(false);
  const [message, setMessage] = useState('');

  const [gameId, setGameId] = useState<string | null>(null);
  const sessionRef = useRef<{ session_id: string; hmac_key: string } | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    try { const s = localStorage.getItem(LS_KEY); if (s) setHighScore(Number(s)); } catch {}
  }, []);

  useEffect(() => {
    resolveGameId(slug).then(id => { if (id) setGameId(id); });
  }, [slug]);

  // Timer
  useEffect(() => {
    if (gameState === 'playing') {
      timerRef.current = setInterval(() => setTimer(t => t + 1), 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [gameState]);

  const canMove = useCallback((r: number, c: number, dir: 'N' | 'E' | 'S' | 'W'): boolean => {
    if (!level) return false;
    const wall = dir === 'N' ? WALL_N : dir === 'E' ? WALL_E : dir === 'S' ? WALL_S : WALL_W;
    return (level.maze[r][c] & wall) === 0;
  }, [level]);

  const move = useCallback((dir: 'N' | 'E' | 'S' | 'W') => {
    if (gameState !== 'playing' || !level || teleporting) return;
    const [r, c] = playerPos;
    if (!canMove(r, c, dir)) return;

    const dr = dir === 'N' ? -1 : dir === 'S' ? 1 : 0;
    const dc = dir === 'W' ? -1 : dir === 'E' ? 1 : 0;
    let nr = r + dr, nc = c + dc;

    // Check door
    const doorKey = `${nr}-${nc}`;
    const door = level.doors.find(d => d.r === nr && d.c === nc);
    if (door && !openedDoors.has(doorKey)) {
      if (collectedKeys.has(door.color)) {
        setOpenedDoors(prev => new Set([...prev, doorKey]));
        setMessage(`Opened ${door.color === '#fbbf24' ? 'Gold' : door.color === '#06b6d4' ? 'Cyan' : 'Pink'} door!`);
        setTimeout(() => setMessage(''), 1500);
      } else {
        setMessage('Need a key to open this door!');
        setTimeout(() => setMessage(''), 1500);
        return;
      }
    }

    setPlayerPos([nr, nc]);
    setMoves(m => m + 1);
    setVisitedCells(prev => new Set([...prev, `${nr}-${nc}`]));

    // Check key pickup
    const key = level.keys.find(k => k.r === nr && k.c === nc);
    if (key && !collectedKeys.has(key.color)) {
      setCollectedKeys(prev => new Set([...prev, key.color]));
      setMessage(`Picked up ${key.color === '#fbbf24' ? 'Gold' : key.color === '#06b6d4' ? 'Cyan' : 'Pink'} key!`);
      setTimeout(() => setMessage(''), 1500);
    }

    // Check portal
    const portal = level.portals.find(p => p.r === nr && p.c === nc && p.pairR >= 0);
    if (portal) {
      setTeleporting(true);
      setTimeout(() => {
        setPlayerPos([portal.pairR, portal.pairC]);
        setVisitedCells(prev => new Set([...prev, `${portal.pairR}-${portal.pairC}`]));
        setTeleporting(false);
      }, 400);
    }

    // Check end
    if (nr === level.end[0] && nc === level.end[1]) {
      const levelScore = Math.max(0, 10000 - timer * 20 - moves * 5);
      setTotalScore(prev => prev + levelScore);
      if (levelNum < 5) {
        setGameState('level-complete');
        setMessage(`Level ${levelNum} complete! +${levelScore} points`);
      } else {
        const finalTotal = totalScore + levelScore;
        if (finalTotal > highScore) {
          setHighScore(finalTotal);
          try { localStorage.setItem(LS_KEY, String(finalTotal)); } catch {}
        }
        if (sessionRef.current) {
          submitScore(accessToken, sessionRef.current.session_id, sessionRef.current.hmac_key, finalTotal, { levels: 5 }).catch(() => {});
        }
        setGameState('game-over');
      }
    }
  }, [gameState, level, playerPos, teleporting, canMove, collectedKeys, openedDoors, timer, moves, levelNum, totalScore, highScore, accessToken]);

  // Keyboard controls
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      switch (e.key) {
        case 'ArrowUp': case 'w': case 'W': e.preventDefault(); move('N'); break;
        case 'ArrowRight': case 'd': case 'D': e.preventDefault(); move('E'); break;
        case 'ArrowDown': case 's': case 'S': e.preventDefault(); move('S'); break;
        case 'ArrowLeft': case 'a': case 'A': e.preventDefault(); move('W'); break;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [move]);

  const startLevel = useCallback((num: number) => {
    const lvl = generateLevel(num);
    setLevel(lvl);
    setLevelNum(num);
    setPlayerPos(lvl.start);
    setMoves(0);
    setTimer(0);
    setCollectedKeys(new Set());
    setOpenedDoors(new Set());
    setVisitedCells(new Set([`${lvl.start[0]}-${lvl.start[1]}`]));
    setMessage('');
    setTeleporting(false);
    setGameState('playing');
  }, []);

  const startNewGame = useCallback(async () => {
    setTotalScore(0);
    startLevel(1);
    if (gameId) {
      try { const s = await startGameSession(accessToken, gameId); sessionRef.current = s; } catch {}
    }
  }, [gameId, accessToken, startLevel]);

  const nextLevel = useCallback(() => {
    startLevel(levelNum + 1);
  }, [levelNum, startLevel]);

  const avatar = userName?.[0]?.toUpperCase() ?? '?';

  // Render mini-map and main view
  const renderMaze = (isMinimal: boolean) => {
    if (!level) return null;
    const cellPx = isMinimal ? Math.max(4, Math.min(8, 160 / level.size)) : Math.max(16, Math.min(32, 360 / level.size));
    const wallPx = isMinimal ? 1 : 2;

    return (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${level.size}, ${cellPx}px)`,
          gridTemplateRows: `repeat(${level.size}, ${cellPx}px)`,
          gap: 0,
          margin: '0 auto',
          position: 'relative',
        }}
      >
        {level.maze.map((row, r) =>
          row.map((cell, c) => {
            const key = `${r}-${c}`;
            const isPlayer = playerPos[0] === r && playerPos[1] === c;
            const isStart = r === level.start[0] && c === level.start[1];
            const isEnd = r === level.end[0] && c === level.end[1];
            const portal = level.portals.find(p => p.r === r && p.c === c);
            const keyItem = level.keys.find(k => k.r === r && k.c === c);
            const doorItem = level.doors.find(d => d.r === r && d.c === c);
            const isVisited = visitedCells.has(key);
            const isDoorLocked = doorItem && !openedDoors.has(key);
            const isKeyCollected = keyItem && collectedKeys.has(keyItem.color);

            return (
              <div
                key={key}
                style={{
                  width: cellPx,
                  height: cellPx,
                  background: isPlayer ? (teleporting ? '#fbbf24' : '#3b82f6')
                    : isEnd ? 'rgba(52,211,153,0.3)'
                    : isStart ? 'rgba(59,130,246,0.15)'
                    : isVisited ? 'rgba(255,255,255,0.05)'
                    : 'rgba(0,0,0,0.3)',
                  borderTop: (cell & WALL_N) ? `${wallPx}px solid #555` : `${wallPx}px solid transparent`,
                  borderRight: (cell & WALL_E) ? `${wallPx}px solid #555` : `${wallPx}px solid transparent`,
                  borderBottom: (cell & WALL_S) ? `${wallPx}px solid #555` : `${wallPx}px solid transparent`,
                  borderLeft: (cell & WALL_W) ? `${wallPx}px solid #555` : `${wallPx}px solid transparent`,
                  boxSizing: 'border-box',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: isMinimal ? '4px' : `${Math.max(8, cellPx * 0.5)}px`,
                  position: 'relative',
                  transition: 'background 0.2s',
                }}
              >
                {!isMinimal && isPlayer && (
                  <div style={{
                    width: '60%', height: '60%', borderRadius: '50%',
                    background: teleporting ? '#fbbf24' : '#3b82f6',
                    boxShadow: teleporting ? '0 0 12px #fbbf24' : '0 0 8px rgba(59,130,246,0.6)',
                    animation: teleporting ? 'pm-teleport 0.4s ease-in-out' : undefined,
                  }} />
                )}
                {!isMinimal && !isPlayer && portal && (
                  <div style={{
                    width: '50%', height: '50%', borderRadius: '50%',
                    background: portal.color, opacity: 0.7,
                    boxShadow: `0 0 6px ${portal.color}`,
                    animation: 'pm-portal-pulse 2s ease-in-out infinite',
                  }} />
                )}
                {!isMinimal && !isPlayer && keyItem && !isKeyCollected && (
                  <span style={{ fontSize: `${cellPx * 0.45}px` }}>{'\uD83D\uDD11'}</span>
                )}
                {!isMinimal && !isPlayer && isDoorLocked && (
                  <div style={{
                    width: '70%', height: '70%', borderRadius: '3px',
                    background: doorItem!.color, opacity: 0.5,
                    border: `2px solid ${doorItem!.color}`,
                  }} />
                )}
                {!isMinimal && isEnd && !isPlayer && (
                  <span style={{ fontSize: `${cellPx * 0.5}px` }}>{'\u2B50'}</span>
                )}
                {isMinimal && isPlayer && (
                  <div style={{ width: '100%', height: '100%', background: '#3b82f6', borderRadius: '50%' }} />
                )}
                {isMinimal && isEnd && !isPlayer && (
                  <div style={{ width: '100%', height: '100%', background: '#34d399', borderRadius: '50%' }} />
                )}
              </div>
            );
          })
        )}
      </div>
    );
  };

  // Touch D-pad
  const renderDPad = () => (
    <div className="pm-dpad">
      <button className="pm-dpad-btn pm-dpad-up" onClick={() => move('N')}>{'\u25B2'}</button>
      <div className="pm-dpad-row">
        <button className="pm-dpad-btn pm-dpad-left" onClick={() => move('W')}>{'\u25C0'}</button>
        <div className="pm-dpad-center" />
        <button className="pm-dpad-btn pm-dpad-right" onClick={() => move('E')}>{'\u25B6'}</button>
      </div>
      <button className="pm-dpad-btn pm-dpad-down" onClick={() => move('S')}>{'\u25BC'}</button>
    </div>
  );

  return (
    <div className="pm-game">
      <style>{styles}</style>
      <div className="pm-container">
        <div className="pm-header">
          <div className="pm-badge">GAMVIO</div>
          <h1 className="pm-title"><span className="pm-accent">Portal</span> Maze</h1>
        </div>
        <div className="pm-player-bar">
          <div className="pm-avatar">{avatar}</div>
          <div className="pm-player-info">
            <strong>{userName}</strong>
            <small>Maze Explorer</small>
          </div>
          <div className="pm-high-score">
            <span className="pm-hs-label">BEST</span>
            <span className="pm-hs-value">{highScore}</span>
          </div>
        </div>

        {gameState === 'idle' && (
          <div className="pm-panel pm-idle">
            <div className="pm-idle-icon">{'\uD83D\uDD73\uFE0F'}</div>
            <h2 className="pm-idle-title">Portal Maze</h2>
            <p className="pm-idle-desc">
              Navigate through mazes with colored portal pairs! Enter one portal, exit its pair.
              Collect keys to unlock doors. 5 increasingly difficult levels await!
            </p>
            <button className="pm-btn pm-btn-primary" onClick={startNewGame}>Enter the Maze</button>
          </div>
        )}

        {(gameState === 'playing' || gameState === 'level-complete') && level && (
          <>
            <div className="pm-info-bar">
              <div className="pm-info-item">
                <span className="pm-info-label">LEVEL</span>
                <span className="pm-info-value">{levelNum}/5</span>
              </div>
              <div className="pm-info-item">
                <span className="pm-info-label">TIME</span>
                <span className="pm-info-value">{timer}s</span>
              </div>
              <div className="pm-info-item">
                <span className="pm-info-label">MOVES</span>
                <span className="pm-info-value">{moves}</span>
              </div>
              <div className="pm-info-item">
                <span className="pm-info-label">SCORE</span>
                <span className="pm-info-value">{totalScore}</span>
              </div>
            </div>

            {collectedKeys.size > 0 && (
              <div className="pm-keys-bar">
                {Array.from(collectedKeys).map(color => (
                  <span key={color} style={{ fontSize: '16px' }}>{'\uD83D\uDD11'}</span>
                ))}
              </div>
            )}

            {message && <div className="pm-message">{message}</div>}

            <div className="pm-maze-wrapper">
              <div className="pm-maze-main">
                {renderMaze(false)}
              </div>
              <div className="pm-minimap">
                <div className="pm-minimap-label">MAP</div>
                {renderMaze(true)}
              </div>
            </div>

            {renderDPad()}

            {gameState === 'level-complete' && (
              <div className="pm-panel pm-level-done">
                <div className="pm-go-label">LEVEL {levelNum} COMPLETE!</div>
                <div className="pm-go-final">
                  <span className="pm-go-final-label">Level Score</span>
                  <span className="pm-go-final-value">{Math.max(0, 10000 - timer * 20 - moves * 5)}</span>
                </div>
                <button className="pm-btn pm-btn-primary" onClick={nextLevel}>Next Level</button>
              </div>
            )}
          </>
        )}

        {gameState === 'game-over' && (
          <div className="pm-panel pm-game-over">
            <div className="pm-go-label">ALL LEVELS COMPLETE!</div>
            <div className="pm-go-final">
              <span className="pm-go-final-label">Total Score</span>
              <span className="pm-go-final-value">{totalScore}</span>
            </div>
            {totalScore >= highScore && totalScore > 0 && <div className="pm-new-best">NEW HIGH SCORE!</div>}
            <button className="pm-btn pm-btn-primary" onClick={startNewGame}>Play Again</button>
          </div>
        )}
      </div>
    </div>
  );
}

const styles = `
  .pm-game {
    --pm-bg: #0f0f23;
    --pm-surface: #111133;
    --pm-border: rgba(255,255,255,0.06);
    --pm-accent: #3b82f6;
    --pm-accent-glow: rgba(59,130,246,0.3);
    --pm-green: #34d399;
    --pm-red: #ef4444;
    --pm-yellow: #eab308;
    --pm-text: #e4e4e7;
    --pm-text-dim: #71717a;
    font-family: 'Inter', system-ui, -apple-system, sans-serif;
    background: var(--pm-bg); color: var(--pm-text);
    min-height: 100%; position: relative;
  }
  .pm-game::before {
    content: ''; position: fixed; inset: 0;
    background-image:
      linear-gradient(rgba(59,130,246,0.02) 1px, transparent 1px),
      linear-gradient(90deg, rgba(59,130,246,0.02) 1px, transparent 1px);
    background-size: 40px 40px; pointer-events: none; z-index: 0;
  }
  .pm-container { max-width: 100%; margin: 0 auto; padding: 16px; position: relative; z-index: 1; }
  .pm-header { text-align: center; padding: 20px 0 16px; }
  .pm-badge {
    display: inline-block; font-size: 10px; letter-spacing: 2px; text-transform: uppercase;
    color: var(--pm-accent); background: rgba(59,130,246,0.1);
    border: 1px solid rgba(59,130,246,0.2); padding: 4px 12px; border-radius: 20px; margin-bottom: 10px;
  }
  .pm-title { font-family: 'Space Mono', monospace; font-size: 26px; font-weight: 700; margin: 0; }
  .pm-accent { color: var(--pm-accent); }
  .pm-player-bar {
    display: flex; align-items: center; gap: 12px;
    background: var(--pm-surface); border: 1px solid var(--pm-border);
    border-radius: 12px; padding: 12px 16px; margin-bottom: 12px;
  }
  .pm-avatar {
    width: 36px; height: 36px; border-radius: 50%;
    background: linear-gradient(135deg, #1d4ed8, var(--pm-accent));
    display: flex; align-items: center; justify-content: center;
    font-weight: 700; font-size: 14px; color: #0A0A1A; flex-shrink: 0;
  }
  .pm-player-info { flex: 1; }
  .pm-player-info strong { display: block; font-size: 14px; }
  .pm-player-info small { color: var(--pm-text-dim); font-size: 12px; }
  .pm-high-score { display: flex; flex-direction: column; align-items: flex-end; }
  .pm-hs-label { font-size: 9px; color: var(--pm-text-dim); text-transform: uppercase; letter-spacing: 1px; }
  .pm-hs-value { font-family: 'Space Mono', monospace; font-size: 18px; font-weight: 700; color: var(--pm-accent); }
  .pm-panel { background: var(--pm-surface); border: 1px solid var(--pm-border); border-radius: 16px; padding: 24px; margin-bottom: 12px; }
  .pm-idle { text-align: center; }
  .pm-idle-icon { font-size: 56px; margin-bottom: 12px; }
  .pm-idle-title { font-family: 'Space Mono', monospace; font-size: 20px; font-weight: 700; margin: 0 0 8px; }
  .pm-idle-desc { color: var(--pm-text-dim); font-size: 14px; margin: 0 0 24px; line-height: 1.6; }

  .pm-info-bar {
    display: flex; align-items: center; justify-content: center; gap: 16px; margin-bottom: 12px;
    background: var(--pm-surface); border: 1px solid var(--pm-border); border-radius: 12px; padding: 10px 16px;
    flex-wrap: wrap;
  }
  .pm-info-item { display: flex; flex-direction: column; align-items: center; min-width: 50px; }
  .pm-info-label { font-size: 9px; color: var(--pm-text-dim); text-transform: uppercase; letter-spacing: 1px; }
  .pm-info-value { font-family: 'Space Mono', monospace; font-size: 16px; font-weight: 700; color: var(--pm-accent); }

  .pm-keys-bar { display: flex; gap: 8px; justify-content: center; margin-bottom: 8px; }

  .pm-message {
    text-align: center; font-size: 13px; font-weight: 600;
    color: var(--pm-accent); margin-bottom: 8px; min-height: 20px;
  }

  .pm-maze-wrapper { position: relative; margin-bottom: 12px; }
  .pm-maze-main {
    display: flex; justify-content: center;
    overflow: auto; max-height: 50vh;
    background: #0a0a1e; border-radius: 8px; padding: 8px;
    border: 2px solid #1a1a3e;
  }
  .pm-minimap {
    position: absolute; top: 8px; right: 8px;
    background: rgba(10,10,30,0.9); border: 1px solid #333;
    border-radius: 6px; padding: 4px;
  }
  .pm-minimap-label { font-size: 8px; text-align: center; color: var(--pm-text-dim); margin-bottom: 2px; }

  @keyframes pm-teleport { 0% { transform: scale(1); } 50% { transform: scale(0); } 100% { transform: scale(1); } }
  @keyframes pm-portal-pulse { 0%, 100% { opacity: 0.5; transform: scale(1); } 50% { opacity: 0.9; transform: scale(1.2); } }

  .pm-dpad {
    display: flex; flex-direction: column; align-items: center; gap: 4px;
    margin: 0 auto 12px; width: fit-content;
  }
  .pm-dpad-row { display: flex; gap: 4px; align-items: center; }
  .pm-dpad-btn {
    width: 48px; height: 48px; border-radius: 10px;
    background: var(--pm-surface); border: 1px solid var(--pm-border);
    color: var(--pm-text); font-size: 16px; cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    transition: all 0.1s; -webkit-tap-highlight-color: transparent;
  }
  .pm-dpad-btn:active { background: var(--pm-accent); color: #0a0a1a; transform: scale(0.95); }
  .pm-dpad-center { width: 48px; height: 48px; }

  .pm-level-done, .pm-game-over { text-align: center; }
  .pm-go-label { font-size: 12px; letter-spacing: 2px; color: var(--pm-text-dim); text-transform: uppercase; margin-bottom: 8px; }
  .pm-go-final { display: flex; flex-direction: column; align-items: center; margin-bottom: 16px; }
  .pm-go-final-label { font-size: 11px; color: var(--pm-text-dim); text-transform: uppercase; letter-spacing: 1px; }
  .pm-go-final-value { font-family: 'Space Mono', monospace; font-size: 36px; font-weight: 700; color: var(--pm-accent); }
  .pm-new-best { font-family: 'Space Mono', monospace; font-size: 14px; font-weight: 700; color: var(--pm-accent); margin-bottom: 16px; animation: pm-pulse 1s ease-in-out infinite; }
  @keyframes pm-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }

  .pm-btn { padding: 12px 32px; border-radius: 10px; font-size: 14px; font-weight: 700; cursor: pointer; border: none; transition: all 0.15s; }
  .pm-btn-primary { background: linear-gradient(135deg, #1d4ed8, var(--pm-accent)); color: white; }
  .pm-btn-primary:hover { transform: translateY(-2px); box-shadow: 0 4px 16px var(--pm-accent-glow); }

  @media (max-width: 400px) { .pm-container { padding: 10px; } .pm-title { font-size: 22px; } }
`;
