'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { resolveGameId, startGameSession, submitScore } from './actions';

interface MergeLabGameProps {
  accessToken: string;
  userName: string;
  slug: string;
}

type GameState = 'idle' | 'playing' | 'game-over';

interface Element {
  id: string;
  name: string;
  emoji: string;
  tier: number;
}

const ELEMENTS: Record<string, Element> = {
  water:     { id: 'water',     name: 'Water',     emoji: '\uD83D\uDCA7', tier: 1 },
  fire:      { id: 'fire',      name: 'Fire',      emoji: '\uD83D\uDD25', tier: 1 },
  earth:     { id: 'earth',     name: 'Earth',     emoji: '\uD83C\uDF0D', tier: 1 },
  air:       { id: 'air',       name: 'Air',       emoji: '\uD83D\uDCA8', tier: 1 },
  steam:     { id: 'steam',     name: 'Steam',     emoji: '\u2601\uFE0F', tier: 2 },
  plant:     { id: 'plant',     name: 'Plant',     emoji: '\uD83C\uDF31', tier: 2 },
  lightning: { id: 'lightning',  name: 'Lightning', emoji: '\u26A1',       tier: 2 },
  stone:     { id: 'stone',     name: 'Stone',     emoji: '\uD83E\uDEA8', tier: 2 },
  ocean:     { id: 'ocean',     name: 'Ocean',     emoji: '\uD83C\uDF0A', tier: 3 },
  volcano:   { id: 'volcano',   name: 'Volcano',   emoji: '\uD83C\uDF0B', tier: 3 },
  forest:    { id: 'forest',    name: 'Forest',    emoji: '\uD83C\uDF33', tier: 3 },
  storm:     { id: 'storm',     name: 'Storm',     emoji: '\u26C8\uFE0F', tier: 3 },
  dragon:    { id: 'dragon',    name: 'Dragon',    emoji: '\uD83D\uDC09', tier: 4 },
  unicorn:   { id: 'unicorn',   name: 'Unicorn',   emoji: '\uD83E\uDD84', tier: 4 },
  cosmic:    { id: 'cosmic',    name: 'Cosmic',    emoji: '\u2728',       tier: 5 },
};

/** Merge recipes: sorted pair → result */
const RECIPES: Record<string, string> = {
  'fire+water': 'steam',
  'earth+water': 'plant',
  'air+fire': 'lightning',
  'air+earth': 'stone',
  'steam+water': 'ocean',
  'fire+stone': 'volcano',
  'plant+plant': 'forest',
  'lightning+steam': 'storm',
  'storm+volcano': 'dragon',
  'forest+ocean': 'unicorn',
  'dragon+unicorn': 'cosmic',
};

function getMergeResult(a: string, b: string): string | null {
  const key1 = [a, b].sort().join('+');
  return RECIPES[key1] ?? null;
}

const TIER_SCORES: Record<number, number> = { 1: 10, 2: 50, 3: 200, 4: 1000, 5: 5000 };
const TIER_COLORS: Record<number, string> = {
  1: 'rgba(100,200,255,0.3)',
  2: 'rgba(100,255,150,0.3)',
  3: 'rgba(255,200,100,0.3)',
  4: 'rgba(255,100,200,0.3)',
  5: 'rgba(200,150,255,0.5)',
};
const TIER_GLOW: Record<number, string> = {
  1: '0 0 8px rgba(100,200,255,0.4)',
  2: '0 0 12px rgba(100,255,150,0.5)',
  3: '0 0 16px rgba(255,200,100,0.6)',
  4: '0 0 20px rgba(255,100,200,0.7)',
  5: '0 0 28px rgba(200,150,255,0.8)',
};

const SIZE = 5;
const LS_KEY = 'merge-lab-highscore';
const BASE_ELEMENTS = ['water', 'fire', 'earth', 'air'];

type GridCell = string | null; // element id or null

function initGrid(): GridCell[][] {
  const grid: GridCell[][] = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  // Spawn 3 random base elements
  const positions: [number, number][] = [];
  while (positions.length < 3) {
    const r = Math.floor(Math.random() * SIZE);
    const c = Math.floor(Math.random() * SIZE);
    if (!positions.some(([pr, pc]) => pr === r && pc === c)) {
      positions.push([r, c]);
    }
  }
  for (const [r, c] of positions) {
    grid[r][c] = BASE_ELEMENTS[Math.floor(Math.random() * BASE_ELEMENTS.length)];
  }
  return grid;
}

function getEmptyCells(grid: GridCell[][]): [number, number][] {
  const empty: [number, number][] = [];
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (!grid[r][c]) empty.push([r, c]);
    }
  }
  return empty;
}

function canMergeAnywhere(grid: GridCell[][]): boolean {
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (!grid[r][c]) return true; // empty cell means not full
      // Check if this cell can merge with any neighbor
      for (let r2 = 0; r2 < SIZE; r2++) {
        for (let c2 = 0; c2 < SIZE; c2++) {
          if (r === r2 && c === c2) continue;
          if (!grid[r2][c2]) continue;
          if (getMergeResult(grid[r][c]!, grid[r2][c2]!)) return true;
        }
      }
    }
  }
  return false;
}

export function MergeLabGame({ accessToken, userName, slug }: MergeLabGameProps) {
  const [grid, setGrid] = useState<GridCell[][]>(initGrid());
  const [gameState, setGameState] = useState<GameState>('idle');
  const [score, setScore] = useState(0);
  const [highScore, setHighScore] = useState(0);
  const [discovered, setDiscovered] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState<[number, number] | null>(null);
  const [dragOver, setDragOver] = useState<[number, number] | null>(null);
  const [mergeAnim, setMergeAnim] = useState<string | null>(null);
  const [newSpawn, setNewSpawn] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  const [gameId, setGameId] = useState<string | null>(null);
  const sessionRef = useRef<{ session_id: string; hmac_key: string } | null>(null);
  const spawnTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    try { const s = localStorage.getItem(LS_KEY); if (s) setHighScore(Number(s)); } catch {}
  }, []);

  useEffect(() => {
    resolveGameId(slug).then(id => { if (id) setGameId(id); });
  }, [slug]);

  // Spawn timer
  useEffect(() => {
    if (gameState !== 'playing') {
      if (spawnTimerRef.current) clearInterval(spawnTimerRef.current);
      return;
    }
    spawnTimerRef.current = setInterval(() => {
      setGrid(prev => {
        const empty = getEmptyCells(prev);
        if (empty.length === 0) return prev;
        const [r, c] = empty[Math.floor(Math.random() * empty.length)];
        const newGrid = prev.map(row => [...row]);
        const elem = BASE_ELEMENTS[Math.floor(Math.random() * BASE_ELEMENTS.length)];
        newGrid[r][c] = elem;
        setNewSpawn(`${r}-${c}`);
        setTimeout(() => setNewSpawn(null), 500);

        // Check game over
        if (getEmptyCells(newGrid).length === 0 && !canMergeAnywhere(newGrid)) {
          setTimeout(() => setGameState('game-over'), 200);
        }
        return newGrid;
      });
    }, 3000);
    return () => { if (spawnTimerRef.current) clearInterval(spawnTimerRef.current); };
  }, [gameState]);

  const endGame = useCallback((finalScore: number) => {
    setGameState('game-over');
    if (finalScore > highScore) {
      setHighScore(finalScore);
      try { localStorage.setItem(LS_KEY, String(finalScore)); } catch {}
    }
    if (sessionRef.current) {
      submitScore(accessToken, sessionRef.current.session_id, sessionRef.current.hmac_key, finalScore, { discovered: Array.from(discovered) }).catch(() => {});
    }
  }, [highScore, accessToken, discovered]);

  // Check game over when grid changes
  useEffect(() => {
    if (gameState !== 'playing') return;
    const empty = getEmptyCells(grid);
    if (empty.length === 0 && !canMergeAnywhere(grid)) {
      endGame(score);
    }
  }, [grid, gameState, score, endGame]);

  const handleDragStart = useCallback((r: number, c: number) => {
    if (gameState !== 'playing' || !grid[r][c]) return;
    setDragging([r, c]);
  }, [gameState, grid]);

  const handleDragOverCell = useCallback((r: number, c: number) => {
    if (!dragging) return;
    setDragOver([r, c]);
  }, [dragging]);

  const handleDrop = useCallback((r: number, c: number) => {
    if (!dragging || gameState !== 'playing') return;
    const [dr, dc] = dragging;
    if (dr === r && dc === c) { setDragging(null); setDragOver(null); return; }

    const srcElem = grid[dr][dc];
    const dstElem = grid[r][c];

    if (srcElem && dstElem) {
      const result = getMergeResult(srcElem, dstElem);
      if (result) {
        const newGrid = grid.map(row => [...row]);
        newGrid[dr][dc] = null;
        newGrid[r][c] = result;
        setGrid(newGrid);
        const elem = ELEMENTS[result];
        const points = TIER_SCORES[elem.tier] || 10;
        setScore(prev => prev + points);
        setMergeAnim(`${r}-${c}`);
        setTimeout(() => setMergeAnim(null), 600);
        setDiscovered(prev => new Set([...prev, result]));
        setMessage(`${elem.emoji} ${elem.name} discovered! +${points}`);
        setTimeout(() => setMessage(''), 2000);
      } else {
        setMessage('Cannot merge these elements');
        setTimeout(() => setMessage(''), 1500);
      }
    } else if (srcElem && !dstElem) {
      // Move to empty cell
      const newGrid = grid.map(row => [...row]);
      newGrid[r][c] = srcElem;
      newGrid[dr][dc] = null;
      setGrid(newGrid);
    }

    setDragging(null);
    setDragOver(null);
  }, [dragging, gameState, grid]);

  // Touch handling for mobile drag
  const touchStartRef = useRef<{ r: number; c: number; x: number; y: number } | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  const getCellFromTouch = useCallback((touch: { clientX: number; clientY: number }): [number, number] | null => {
    if (!boardRef.current) return null;
    const rect = boardRef.current.getBoundingClientRect();
    const gap = 4;
    const padding = 6;
    const totalW = rect.width - padding * 2;
    const cellW = (totalW - gap * (SIZE - 1)) / SIZE;
    const x = touch.clientX - rect.left - padding;
    const y = touch.clientY - rect.top - padding;
    const c = Math.floor(x / (cellW + gap));
    const r = Math.floor(y / (cellW + gap));
    if (r >= 0 && r < SIZE && c >= 0 && c < SIZE) return [r, c];
    return null;
  }, []);

  const handleTouchStart = useCallback((e: React.TouchEvent, r: number, c: number) => {
    if (gameState !== 'playing' || !grid[r][c]) return;
    const touch = e.touches[0];
    touchStartRef.current = { r, c, x: touch.clientX, y: touch.clientY };
    setDragging([r, c]);
  }, [gameState, grid]);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    const touch = e.touches[0];
    const cell = getCellFromTouch(touch);
    if (cell) setDragOver(cell);
  }, [getCellFromTouch]);

  const handleTouchEnd = useCallback(() => {
    if (dragOver && dragging) {
      handleDrop(dragOver[0], dragOver[1]);
    }
    touchStartRef.current = null;
    setDragging(null);
    setDragOver(null);
  }, [dragOver, dragging, handleDrop]);

  const startNewGame = useCallback(async () => {
    setGrid(initGrid());
    setScore(0);
    setDiscovered(new Set(BASE_ELEMENTS));
    setMessage('');
    setDragging(null);
    setDragOver(null);
    setGameState('playing');
    if (gameId) {
      try { const s = await startGameSession(accessToken, gameId); sessionRef.current = s; } catch {}
    }
  }, [gameId, accessToken]);

  const avatar = userName?.[0]?.toUpperCase() ?? '?';
  const allElements = Object.values(ELEMENTS);
  const discoveredCount = discovered.size;
  const totalElements = allElements.length;

  return (
    <div className="ml-game">
      <style>{styles}</style>
      <div className="ml-container">
        <div className="ml-header">
          <div className="ml-badge">GAMVIO</div>
          <h1 className="ml-title"><span className="ml-accent">Merge</span> Lab</h1>
        </div>
        <div className="ml-player-bar">
          <div className="ml-avatar">{avatar}</div>
          <div className="ml-player-info">
            <strong>{userName}</strong>
            <small>Element Alchemist</small>
          </div>
          <div className="ml-high-score">
            <span className="ml-hs-label">BEST</span>
            <span className="ml-hs-value">{highScore}</span>
          </div>
        </div>

        {gameState === 'idle' && (
          <div className="ml-panel ml-idle">
            <div className="ml-idle-icon">{'\uD83E\uDDEA'}</div>
            <h2 className="ml-idle-title">Merge Lab</h2>
            <p className="ml-idle-desc">
              Drag elements together to discover new ones! Combine Water + Fire = Steam, and much more.
              New elements spawn every 3 seconds. How far can you go?
            </p>
            <button className="ml-btn ml-btn-primary" onClick={startNewGame}>Start Experiment</button>
          </div>
        )}

        {gameState !== 'idle' && (
          <>
            <div className="ml-score-bar">
              <div className="ml-score-item">
                <span className="ml-score-label">SCORE</span>
                <span className="ml-score-value">{score}</span>
              </div>
              <div className="ml-score-item">
                <span className="ml-score-label">DISCOVERED</span>
                <span className="ml-score-value">{discoveredCount}/{totalElements}</span>
              </div>
            </div>

            {message && <div className="ml-message">{message}</div>}

            <div
              className="ml-board"
              ref={boardRef}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
            >
              {grid.map((row, r) =>
                row.map((cell, c) => {
                  const key = `${r}-${c}`;
                  const elem = cell ? ELEMENTS[cell] : null;
                  const isDragSource = dragging && dragging[0] === r && dragging[1] === c;
                  const isDragTarget = dragOver && dragOver[0] === r && dragOver[1] === c && dragging && !(dragging[0] === r && dragging[1] === c);
                  const isMerging = mergeAnim === key;
                  const isSpawning = newSpawn === key;

                  // Check if dropping here would create a merge
                  let canMerge = false;
                  if (isDragTarget && dragging && grid[dragging[0]][dragging[1]] && cell) {
                    canMerge = !!getMergeResult(grid[dragging[0]][dragging[1]]!, cell);
                  }

                  return (
                    <div
                      key={key}
                      className={[
                        'ml-cell',
                        isDragSource ? 'ml-cell-dragging' : '',
                        isDragTarget ? (canMerge ? 'ml-cell-merge-target' : 'ml-cell-drop-target') : '',
                        isMerging ? 'ml-cell-merged' : '',
                        isSpawning ? 'ml-cell-spawned' : '',
                      ].join(' ')}
                      draggable={!!elem}
                      onDragStart={() => handleDragStart(r, c)}
                      onDragOver={(e) => { e.preventDefault(); handleDragOverCell(r, c); }}
                      onDrop={() => handleDrop(r, c)}
                      onTouchStart={(e) => handleTouchStart(e, r, c)}
                      style={elem ? {
                        background: TIER_COLORS[elem.tier],
                        boxShadow: isDragSource ? 'none' : TIER_GLOW[elem.tier],
                      } : {}}
                    >
                      {elem && (
                        <div className={`ml-element ${isDragSource ? 'ml-element-ghost' : ''}`}>
                          <span className="ml-emoji">{elem.emoji}</span>
                          <span className="ml-elem-name">{elem.name}</span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Discovery Log */}
            <div className="ml-discovery">
              <div className="ml-disc-title">Discovery Log</div>
              <div className="ml-disc-grid">
                {allElements.map(elem => (
                  <div
                    key={elem.id}
                    className={`ml-disc-item ${discovered.has(elem.id) ? 'ml-disc-found' : 'ml-disc-hidden'}`}
                    title={discovered.has(elem.id) ? elem.name : '???'}
                  >
                    {discovered.has(elem.id) ? elem.emoji : '?'}
                  </div>
                ))}
              </div>
            </div>

            {gameState === 'game-over' && (
              <div className="ml-panel ml-game-over">
                <div className="ml-go-label">EXPERIMENT COMPLETE</div>
                <div className="ml-go-final">
                  <span className="ml-go-final-label">Final Score</span>
                  <span className="ml-go-final-value">{score}</span>
                </div>
                <div className="ml-go-disc">
                  Discovered {discoveredCount} of {totalElements} elements
                </div>
                {score >= highScore && score > 0 && <div className="ml-new-best">NEW HIGH SCORE!</div>}
                <button className="ml-btn ml-btn-primary" onClick={startNewGame}>Try Again</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const styles = `
  .ml-game {
    --ml-bg: #0f0f23;
    --ml-surface: #111133;
    --ml-border: rgba(255,255,255,0.06);
    --ml-accent: #f59e0b;
    --ml-accent-glow: rgba(245,158,11,0.3);
    --ml-green: #34d399;
    --ml-text: #e4e4e7;
    --ml-text-dim: #71717a;
    --cell-size: clamp(56px, 16vw, 80px);
    font-family: 'Inter', system-ui, -apple-system, sans-serif;
    background: var(--ml-bg); color: var(--ml-text);
    min-height: 100%; position: relative;
    -webkit-user-select: none; user-select: none;
  }
  .ml-game::before {
    content: ''; position: fixed; inset: 0;
    background-image:
      linear-gradient(rgba(245,158,11,0.02) 1px, transparent 1px),
      linear-gradient(90deg, rgba(245,158,11,0.02) 1px, transparent 1px);
    background-size: 40px 40px; pointer-events: none; z-index: 0;
  }
  .ml-container { max-width: 100%; margin: 0 auto; padding: 16px; position: relative; z-index: 1; }
  .ml-header { text-align: center; padding: 20px 0 16px; }
  .ml-badge {
    display: inline-block; font-size: 10px; letter-spacing: 2px; text-transform: uppercase;
    color: var(--ml-accent); background: rgba(245,158,11,0.1);
    border: 1px solid rgba(245,158,11,0.2); padding: 4px 12px; border-radius: 20px; margin-bottom: 10px;
  }
  .ml-title { font-family: 'Space Mono', monospace; font-size: 26px; font-weight: 700; margin: 0; }
  .ml-accent { color: var(--ml-accent); }
  .ml-player-bar {
    display: flex; align-items: center; gap: 12px;
    background: var(--ml-surface); border: 1px solid var(--ml-border);
    border-radius: 12px; padding: 12px 16px; margin-bottom: 12px;
  }
  .ml-avatar {
    width: 36px; height: 36px; border-radius: 50%;
    background: linear-gradient(135deg, #d97706, var(--ml-accent));
    display: flex; align-items: center; justify-content: center;
    font-weight: 700; font-size: 14px; color: #0A0A1A; flex-shrink: 0;
  }
  .ml-player-info { flex: 1; }
  .ml-player-info strong { display: block; font-size: 14px; }
  .ml-player-info small { color: var(--ml-text-dim); font-size: 12px; }
  .ml-high-score { display: flex; flex-direction: column; align-items: flex-end; }
  .ml-hs-label { font-size: 9px; color: var(--ml-text-dim); text-transform: uppercase; letter-spacing: 1px; }
  .ml-hs-value { font-family: 'Space Mono', monospace; font-size: 18px; font-weight: 700; color: var(--ml-accent); }
  .ml-panel { background: var(--ml-surface); border: 1px solid var(--ml-border); border-radius: 16px; padding: 24px; margin-bottom: 12px; }
  .ml-idle { text-align: center; }
  .ml-idle-icon { font-size: 56px; margin-bottom: 12px; }
  .ml-idle-title { font-family: 'Space Mono', monospace; font-size: 20px; font-weight: 700; margin: 0 0 8px; }
  .ml-idle-desc { color: var(--ml-text-dim); font-size: 14px; margin: 0 0 24px; line-height: 1.6; }

  .ml-score-bar {
    display: flex; align-items: center; justify-content: center; gap: 24px; margin-bottom: 12px;
    background: var(--ml-surface); border: 1px solid var(--ml-border); border-radius: 12px; padding: 12px 20px;
  }
  .ml-score-item { display: flex; flex-direction: column; align-items: center; }
  .ml-score-label { font-size: 9px; color: var(--ml-text-dim); text-transform: uppercase; letter-spacing: 1px; }
  .ml-score-value { font-family: 'Space Mono', monospace; font-size: 20px; font-weight: 700; color: var(--ml-accent); }

  .ml-message {
    text-align: center; font-size: 14px; font-weight: 600;
    color: var(--ml-accent); margin-bottom: 8px; min-height: 22px;
    animation: ml-msg-pop 0.3s ease-out;
  }
  @keyframes ml-msg-pop { 0% { transform: scale(0.8); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }

  .ml-board {
    display: grid; grid-template-columns: repeat(5, var(--cell-size));
    grid-template-rows: repeat(5, var(--cell-size)); gap: 4px;
    background: #0a0a2e; border: 3px solid #1a1a4e; border-radius: 12px; padding: 6px;
    justify-content: center; margin: 0 auto 12px;
    box-shadow: 0 4px 24px rgba(0,0,0,0.4);
    touch-action: none;
  }
  .ml-cell {
    width: var(--cell-size); height: var(--cell-size);
    background: rgba(255,255,255,0.03); border-radius: 10px;
    display: flex; align-items: center; justify-content: center;
    cursor: grab; transition: all 0.2s; position: relative;
    border: 1px solid rgba(255,255,255,0.05);
  }
  .ml-cell:active { cursor: grabbing; }
  .ml-cell-dragging { opacity: 0.4; transform: scale(0.9); }
  .ml-cell-drop-target { border-color: rgba(255,255,255,0.2); background: rgba(255,255,255,0.05) !important; }
  .ml-cell-merge-target { border-color: var(--ml-accent) !important; box-shadow: 0 0 16px var(--ml-accent-glow) !important; }
  .ml-cell-merged { animation: ml-merge 0.5s ease-out; }
  .ml-cell-spawned { animation: ml-spawn 0.4s ease-out; }

  @keyframes ml-merge { 0% { transform: scale(1.3); } 50% { transform: scale(0.8); } 100% { transform: scale(1); } }
  @keyframes ml-spawn { 0% { transform: scale(0); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }

  .ml-element { display: flex; flex-direction: column; align-items: center; gap: 2px; pointer-events: none; }
  .ml-element-ghost { opacity: 0.3; }
  .ml-emoji { font-size: calc(var(--cell-size) * 0.4); line-height: 1; }
  .ml-elem-name { font-size: 9px; color: var(--ml-text); font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }

  .ml-discovery {
    background: var(--ml-surface); border: 1px solid var(--ml-border);
    border-radius: 12px; padding: 12px; margin-bottom: 12px;
  }
  .ml-disc-title { font-size: 11px; color: var(--ml-text-dim); text-transform: uppercase; letter-spacing: 1px; margin-bottom: 8px; text-align: center; }
  .ml-disc-grid { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; }
  .ml-disc-item {
    width: 32px; height: 32px; border-radius: 8px;
    display: flex; align-items: center; justify-content: center;
    font-size: 18px; transition: all 0.3s;
  }
  .ml-disc-found { background: rgba(245,158,11,0.15); border: 1px solid rgba(245,158,11,0.3); }
  .ml-disc-hidden { background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.05); color: var(--ml-text-dim); font-size: 12px; }

  .ml-game-over { text-align: center; }
  .ml-go-label { font-size: 12px; letter-spacing: 2px; color: var(--ml-text-dim); text-transform: uppercase; margin-bottom: 8px; }
  .ml-go-final { display: flex; flex-direction: column; align-items: center; margin-bottom: 12px; }
  .ml-go-final-label { font-size: 11px; color: var(--ml-text-dim); text-transform: uppercase; letter-spacing: 1px; }
  .ml-go-final-value { font-family: 'Space Mono', monospace; font-size: 36px; font-weight: 700; color: var(--ml-accent); }
  .ml-go-disc { font-size: 14px; color: var(--ml-text-dim); margin-bottom: 16px; }
  .ml-new-best { font-family: 'Space Mono', monospace; font-size: 14px; font-weight: 700; color: var(--ml-accent); margin-bottom: 16px; animation: ml-pulse 1s ease-in-out infinite; }
  @keyframes ml-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }

  .ml-btn { padding: 12px 32px; border-radius: 10px; font-size: 14px; font-weight: 700; cursor: pointer; border: none; transition: all 0.15s; }
  .ml-btn-primary { background: linear-gradient(135deg, #d97706, var(--ml-accent)); color: #0A0A1A; }
  .ml-btn-primary:hover { transform: translateY(-2px); box-shadow: 0 4px 16px var(--ml-accent-glow); }

  @media (max-width: 400px) { .ml-container { padding: 10px; } .ml-title { font-size: 22px; } }
`;
