'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { resolveGameId, startGameSession, submitScore } from './actions';

interface InfectionGameProps {
  accessToken: string;
  userName: string;
  slug: string;
}

type Cell = 0 | 1 | 2; // 0=empty, 1=player(green), 2=AI(red)
type GameState = 'idle' | 'playing' | 'game-over';
type Phase = 'select' | 'move';

const SIZE = 8;
const LS_KEY = 'infection-highscore';

function initBoard(): Cell[][] {
  const board: Cell[][] = Array.from({ length: SIZE }, () => Array(SIZE).fill(0) as Cell[]);
  board[0][0] = 1; board[0][1] = 1;
  board[SIZE - 1][SIZE - 1] = 2; board[SIZE - 1][SIZE - 2] = 2;
  return board;
}

function cloneBoard(b: Cell[][]): Cell[][] {
  return b.map(row => [...row]);
}

/** Get all valid destinations for a cell at (r, c) */
function getMoves(board: Cell[][], r: number, c: number): { clones: [number, number][]; jumps: [number, number][] } {
  const clones: [number, number][] = [];
  const jumps: [number, number][] = [];
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nr >= SIZE || nc < 0 || nc >= SIZE) continue;
      if (board[nr][nc] !== 0) continue;
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      if (dist === 1) clones.push([nr, nc]);
      else if (dist === 2) jumps.push([nr, nc]);
    }
  }
  return { clones, jumps };
}

/** Apply infection: all adjacent enemy cells convert */
function infect(board: Cell[][], r: number, c: number, player: Cell): Cell[][] {
  const newBoard = cloneBoard(board);
  const opp: Cell = player === 1 ? 2 : 1;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && newBoard[nr][nc] === opp) {
        newBoard[nr][nc] = player;
      }
    }
  }
  return newBoard;
}

/** Count cells */
function countCells(board: Cell[][]): { player: number; ai: number; empty: number } {
  let player = 0, ai = 0, empty = 0;
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (board[r][c] === 1) player++;
      else if (board[r][c] === 2) ai++;
      else empty++;
    }
  }
  return { player, ai, empty };
}

/** Check if a player has any moves */
function hasAnyMoves(board: Cell[][], player: Cell): boolean {
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (board[r][c] === player) {
        const { clones, jumps } = getMoves(board, r, c);
        if (clones.length > 0 || jumps.length > 0) return true;
      }
    }
  }
  return false;
}

/** AI: evaluate each move by number of infections, pick best */
function aiPickMove(board: Cell[][]): { from: [number, number]; to: [number, number]; isClone: boolean } | null {
  let bestScore = -Infinity;
  let bestMove: { from: [number, number]; to: [number, number]; isClone: boolean } | null = null;

  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (board[r][c] !== 2) continue;
      const { clones, jumps } = getMoves(board, r, c);

      for (const [nr, nc] of clones) {
        const testBoard = cloneBoard(board);
        testBoard[nr][nc] = 2;
        const infected = infect(testBoard, nr, nc, 2);
        const { ai } = countCells(infected);
        const score = ai + Math.random() * 0.5; // Small random factor
        if (score > bestScore) { bestScore = score; bestMove = { from: [r, c], to: [nr, nc], isClone: true }; }
      }

      for (const [nr, nc] of jumps) {
        const testBoard = cloneBoard(board);
        testBoard[r][c] = 0;
        testBoard[nr][nc] = 2;
        const infected = infect(testBoard, nr, nc, 2);
        const { ai } = countCells(infected);
        const score = ai + Math.random() * 0.5;
        if (score > bestScore) { bestScore = score; bestMove = { from: [r, c], to: [nr, nc], isClone: false }; }
      }
    }
  }
  return bestMove;
}

export function InfectionGame({ accessToken, userName, slug }: InfectionGameProps) {
  const [board, setBoard] = useState<Cell[][]>(initBoard());
  const [gameState, setGameState] = useState<GameState>('idle');
  const [phase, setPhase] = useState<Phase>('select');
  const [selected, setSelected] = useState<[number, number] | null>(null);
  const [validClones, setValidClones] = useState<Set<string>>(new Set());
  const [validJumps, setValidJumps] = useState<Set<string>>(new Set());
  const [highScore, setHighScore] = useState(0);
  const [finalScore, setFinalScore] = useState(0);
  const [turn, setTurn] = useState<Cell>(1);
  const [aiThinking, setAiThinking] = useState(false);
  const [lastInfected, setLastInfected] = useState<Set<string>>(new Set());
  const [lastMoveTo, setLastMoveTo] = useState<string | null>(null);
  const [result, setResult] = useState<'win' | 'lose' | 'draw' | ''>('');
  const [animatingCells, setAnimatingCells] = useState<Set<string>>(new Set());

  const [gameId, setGameId] = useState<string | null>(null);
  const sessionRef = useRef<{ session_id: string; hmac_key: string } | null>(null);

  useEffect(() => {
    try { const s = localStorage.getItem(LS_KEY); if (s) setHighScore(Number(s)); } catch {}
  }, []);

  useEffect(() => {
    resolveGameId(slug).then(id => { if (id) setGameId(id); });
  }, [slug]);

  const endGame = useCallback((finalBoard: Cell[][]) => {
    const { player, ai } = countCells(finalBoard);
    const score = player * 50;
    setFinalScore(score);
    const res = player > ai ? 'win' : player < ai ? 'lose' : 'draw';
    setResult(res);
    setGameState('game-over');
    if (score > highScore) {
      setHighScore(score);
      try { localStorage.setItem(LS_KEY, String(score)); } catch {}
    }
    if (sessionRef.current) {
      submitScore(accessToken, sessionRef.current.session_id, sessionRef.current.hmac_key, score, { player, ai, result: res }).catch(() => {});
    }
  }, [highScore, accessToken]);

  const checkGameEnd = useCallback((b: Cell[][], nextTurn: Cell) => {
    const { empty } = countCells(b);
    const playerHasMoves = hasAnyMoves(b, 1);
    const aiHasMoves = hasAnyMoves(b, 2);

    if (empty === 0 || (!playerHasMoves && !aiHasMoves)) {
      endGame(b);
      return true;
    }

    // If next turn has no moves, skip to other
    if (nextTurn === 1 && !playerHasMoves) {
      setTurn(2);
      return false;
    }
    if (nextTurn === 2 && !aiHasMoves) {
      setTurn(1);
      return false;
    }
    return false;
  }, [endGame]);

  // AI turn
  useEffect(() => {
    if (gameState !== 'playing' || turn !== 2) return;
    setAiThinking(true);
    const timer = setTimeout(() => {
      const move = aiPickMove(board);
      if (move) {
        const newBoard = cloneBoard(board);
        if (!move.isClone) newBoard[move.from[0]][move.from[1]] = 0;
        newBoard[move.to[0]][move.to[1]] = 2;
        const infected = infect(newBoard, move.to[0], move.to[1], 2);

        // Track infected cells
        const newInfected = new Set<string>();
        for (let r = 0; r < SIZE; r++) {
          for (let c = 0; c < SIZE; c++) {
            if (infected[r][c] !== board[r][c] && infected[r][c] === 2 && board[r][c] === 1) {
              newInfected.add(`${r}-${c}`);
            }
          }
        }

        setBoard(infected);
        setLastMoveTo(`${move.to[0]}-${move.to[1]}`);
        setLastInfected(newInfected);
        setAnimatingCells(new Set([`${move.to[0]}-${move.to[1]}`, ...newInfected]));

        setTimeout(() => setAnimatingCells(new Set()), 500);

        if (!checkGameEnd(infected, 1)) {
          setTurn(1);
        }
      }
      setAiThinking(false);
    }, 600);
    return () => clearTimeout(timer);
  }, [board, turn, gameState, checkGameEnd]);

  const handleCellClick = useCallback((r: number, c: number) => {
    if (gameState !== 'playing' || turn !== 1 || aiThinking) return;

    if (phase === 'select') {
      if (board[r][c] === 1) {
        const { clones, jumps } = getMoves(board, r, c);
        if (clones.length === 0 && jumps.length === 0) return;
        setSelected([r, c]);
        setValidClones(new Set(clones.map(([cr, cc]) => `${cr}-${cc}`)));
        setValidJumps(new Set(jumps.map(([jr, jc]) => `${jr}-${jc}`)));
        setPhase('move');
      }
    } else {
      const key = `${r}-${c}`;
      const isClone = validClones.has(key);
      const isJump = validJumps.has(key);

      if (!isClone && !isJump) {
        // Deselect or reselect
        if (board[r][c] === 1) {
          const { clones, jumps } = getMoves(board, r, c);
          if (clones.length === 0 && jumps.length === 0) { setPhase('select'); setSelected(null); return; }
          setSelected([r, c]);
          setValidClones(new Set(clones.map(([cr, cc]) => `${cr}-${cc}`)));
          setValidJumps(new Set(jumps.map(([jr, jc]) => `${jr}-${jc}`)));
        } else {
          setPhase('select');
          setSelected(null);
          setValidClones(new Set());
          setValidJumps(new Set());
        }
        return;
      }

      const newBoard = cloneBoard(board);
      if (isJump && selected) newBoard[selected[0]][selected[1]] = 0;
      newBoard[r][c] = 1;
      const infected = infect(newBoard, r, c, 1);

      const newInfected = new Set<string>();
      for (let ir = 0; ir < SIZE; ir++) {
        for (let ic = 0; ic < SIZE; ic++) {
          if (infected[ir][ic] !== board[ir][ic] && infected[ir][ic] === 1 && board[ir][ic] === 2) {
            newInfected.add(`${ir}-${ic}`);
          }
        }
      }

      setBoard(infected);
      setLastMoveTo(key);
      setLastInfected(newInfected);
      setAnimatingCells(new Set([key, ...newInfected]));
      setTimeout(() => setAnimatingCells(new Set()), 500);

      setPhase('select');
      setSelected(null);
      setValidClones(new Set());
      setValidJumps(new Set());

      if (!checkGameEnd(infected, 2)) {
        setTurn(2);
      }
    }
  }, [gameState, turn, aiThinking, phase, board, selected, validClones, validJumps, checkGameEnd]);

  const startNewGame = useCallback(async () => {
    setBoard(initBoard());
    setTurn(1);
    setPhase('select');
    setSelected(null);
    setValidClones(new Set());
    setValidJumps(new Set());
    setLastInfected(new Set());
    setLastMoveTo(null);
    setResult('');
    setAiThinking(false);
    setAnimatingCells(new Set());
    setGameState('playing');
    if (gameId) {
      try { const s = await startGameSession(accessToken, gameId); sessionRef.current = s; } catch {}
    }
  }, [gameId, accessToken]);

  const { player, ai } = countCells(board);
  const avatar = userName?.[0]?.toUpperCase() ?? '?';

  return (
    <div className="inf-game">
      <style>{styles}</style>
      <div className="inf-container">
        <div className="inf-header">
          <div className="inf-badge">GAMVIO</div>
          <h1 className="inf-title"><span className="inf-accent">Infection</span></h1>
        </div>
        <div className="inf-player-bar">
          <div className="inf-avatar">{avatar}</div>
          <div className="inf-player-info">
            <strong>{userName}</strong>
            <small>vs AI</small>
          </div>
          <div className="inf-high-score">
            <span className="inf-hs-label">BEST</span>
            <span className="inf-hs-value">{highScore}</span>
          </div>
        </div>

        {gameState === 'idle' && (
          <div className="inf-panel inf-idle">
            <div className="inf-idle-icon">
              <div className="inf-preview-grid">
                <div className="inf-preview-cell inf-p-green" />
                <div className="inf-preview-cell" />
                <div className="inf-preview-cell inf-p-red" />
                <div className="inf-preview-cell inf-p-green" />
                <div className="inf-preview-cell inf-p-green" />
                <div className="inf-preview-cell" />
                <div className="inf-preview-cell" />
                <div className="inf-preview-cell" />
                <div className="inf-preview-cell inf-p-red" />
              </div>
            </div>
            <h2 className="inf-idle-title">Infection</h2>
            <p className="inf-idle-desc">
              Clone or jump your cells to infect the enemy! Move 1 square to clone, 2 squares to jump.
              Adjacent enemy cells convert to your color.
            </p>
            <button className="inf-btn inf-btn-primary" onClick={startNewGame}>Start Game</button>
          </div>
        )}

        {gameState !== 'idle' && (
          <>
            <div className="inf-score-bar">
              <div className={`inf-score-item ${turn === 1 && gameState === 'playing' ? 'inf-active' : ''}`}>
                <div className="inf-cell-indicator inf-ci-green" />
                <span className="inf-score-name">You</span>
                <span className="inf-score-count">{player}</span>
              </div>
              <div className="inf-score-vs">vs</div>
              <div className={`inf-score-item ${turn === 2 && gameState === 'playing' ? 'inf-active' : ''}`}>
                <div className="inf-cell-indicator inf-ci-red" />
                <span className="inf-score-name">AI</span>
                <span className="inf-score-count">{ai}</span>
              </div>
            </div>

            <div className="inf-status">
              {aiThinking ? 'AI is thinking...' :
                gameState === 'playing' ? (phase === 'select' ? 'Select one of your cells' : 'Choose where to move') : ''}
            </div>

            <div className="inf-board">
              {board.map((row, r) =>
                row.map((cell, c) => {
                  const key = `${r}-${c}`;
                  const isSelected = selected && selected[0] === r && selected[1] === c;
                  const isClone = validClones.has(key);
                  const isJump = validJumps.has(key);
                  const isAnimating = animatingCells.has(key);
                  const isLastTo = lastMoveTo === key;

                  return (
                    <div
                      key={key}
                      className={[
                        'inf-cell',
                        isSelected ? 'inf-cell-selected' : '',
                        isClone ? 'inf-cell-clone' : '',
                        isJump ? 'inf-cell-jump' : '',
                      ].join(' ')}
                      onClick={() => handleCellClick(r, c)}
                    >
                      {cell !== 0 && (
                        <div className={[
                          'inf-piece',
                          cell === 1 ? 'inf-piece-green' : 'inf-piece-red',
                          cell === 1 && gameState === 'playing' && turn === 1 ? 'inf-piece-pulse' : '',
                          isAnimating ? 'inf-piece-pop' : '',
                          isLastTo ? 'inf-piece-glow' : '',
                        ].join(' ')} />
                      )}
                      {(isClone || isJump) && cell === 0 && (
                        <div className={`inf-hint ${isClone ? 'inf-hint-clone' : 'inf-hint-jump'}`} />
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="inf-legend">
              <span className="inf-legend-item"><span className="inf-hint inf-hint-clone inf-hint-inline" /> Clone (1 sq)</span>
              <span className="inf-legend-item"><span className="inf-hint inf-hint-jump inf-hint-inline" /> Jump (2 sq)</span>
            </div>

            {gameState === 'game-over' && (
              <div className="inf-panel inf-game-over">
                <div className="inf-go-label">GAME OVER</div>
                <div className={`inf-go-result ${result === 'win' ? 'inf-win' : result === 'lose' ? 'inf-lose' : 'inf-draw'}`}>
                  {result === 'win' ? 'YOU WIN!' : result === 'lose' ? 'YOU LOSE' : 'DRAW'}
                </div>
                <div className="inf-go-pieces">
                  <div className="inf-cell-indicator inf-ci-green" /> {player}
                  <span className="inf-go-dash">-</span>
                  <div className="inf-cell-indicator inf-ci-red" /> {ai}
                </div>
                <div className="inf-go-final">
                  <span className="inf-go-final-label">Score</span>
                  <span className="inf-go-final-value">{finalScore}</span>
                </div>
                {finalScore >= highScore && finalScore > 0 && <div className="inf-new-best">NEW HIGH SCORE!</div>}
                <button className="inf-btn inf-btn-primary" onClick={startNewGame}>Play Again</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const styles = `
  .inf-game {
    --inf-bg: #0f0f23;
    --inf-surface: #111133;
    --inf-border: rgba(255,255,255,0.06);
    --inf-accent: #34d399;
    --inf-accent-glow: rgba(52,211,153,0.3);
    --inf-green: #34d399;
    --inf-red: #ef4444;
    --inf-yellow: #eab308;
    --inf-text: #e4e4e7;
    --inf-text-dim: #71717a;
    --cell-size: clamp(36px, 10vw, 52px);
    font-family: 'Inter', system-ui, -apple-system, sans-serif;
    background: var(--inf-bg); color: var(--inf-text);
    min-height: 100%; position: relative;
  }
  .inf-game::before {
    content: ''; position: fixed; inset: 0;
    background-image:
      linear-gradient(rgba(52,211,153,0.02) 1px, transparent 1px),
      linear-gradient(90deg, rgba(52,211,153,0.02) 1px, transparent 1px);
    background-size: 40px 40px; pointer-events: none; z-index: 0;
  }
  .inf-container { max-width: 100%; margin: 0 auto; padding: 16px; position: relative; z-index: 1; }
  .inf-header { text-align: center; padding: 20px 0 16px; }
  .inf-badge {
    display: inline-block; font-size: 10px; letter-spacing: 2px; text-transform: uppercase;
    color: var(--inf-accent); background: rgba(52,211,153,0.1);
    border: 1px solid rgba(52,211,153,0.2); padding: 4px 12px; border-radius: 20px; margin-bottom: 10px;
  }
  .inf-title { font-family: 'Space Mono', monospace; font-size: 26px; font-weight: 700; margin: 0; }
  .inf-accent { color: var(--inf-accent); }
  .inf-player-bar {
    display: flex; align-items: center; gap: 12px;
    background: var(--inf-surface); border: 1px solid var(--inf-border);
    border-radius: 12px; padding: 12px 16px; margin-bottom: 12px;
  }
  .inf-avatar {
    width: 36px; height: 36px; border-radius: 50%;
    background: linear-gradient(135deg, #059669, var(--inf-accent));
    display: flex; align-items: center; justify-content: center;
    font-weight: 700; font-size: 14px; color: #0A0A1A; flex-shrink: 0;
  }
  .inf-player-info { flex: 1; }
  .inf-player-info strong { display: block; font-size: 14px; }
  .inf-player-info small { color: var(--inf-text-dim); font-size: 12px; }
  .inf-high-score { display: flex; flex-direction: column; align-items: flex-end; }
  .inf-hs-label { font-size: 9px; color: var(--inf-text-dim); text-transform: uppercase; letter-spacing: 1px; }
  .inf-hs-value { font-family: 'Space Mono', monospace; font-size: 18px; font-weight: 700; color: var(--inf-accent); }
  .inf-panel { background: var(--inf-surface); border: 1px solid var(--inf-border); border-radius: 16px; padding: 24px; margin-bottom: 12px; }
  .inf-idle { text-align: center; }
  .inf-idle-icon { margin-bottom: 16px; display: flex; justify-content: center; }
  .inf-preview-grid { display: grid; grid-template-columns: repeat(3, 32px); gap: 3px; }
  .inf-preview-cell { width: 32px; height: 32px; border-radius: 50%; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); }
  .inf-p-green { background: radial-gradient(circle, #34d399, #059669); box-shadow: 0 0 10px rgba(52,211,153,0.4); }
  .inf-p-red { background: radial-gradient(circle, #ef4444, #b91c1c); box-shadow: 0 0 10px rgba(239,68,68,0.4); }
  .inf-idle-title { font-family: 'Space Mono', monospace; font-size: 20px; font-weight: 700; margin: 0 0 8px; }
  .inf-idle-desc { color: var(--inf-text-dim); font-size: 14px; margin: 0 0 24px; line-height: 1.6; }

  .inf-score-bar {
    display: flex; align-items: center; justify-content: center; gap: 16px; margin-bottom: 12px;
    background: var(--inf-surface); border: 1px solid var(--inf-border); border-radius: 12px; padding: 12px 20px;
  }
  .inf-score-item { display: flex; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 8px; transition: all 0.3s; }
  .inf-score-item.inf-active { background: rgba(52,211,153,0.1); box-shadow: 0 0 8px var(--inf-accent-glow); }
  .inf-score-vs { color: var(--inf-text-dim); font-size: 12px; }
  .inf-cell-indicator { width: 20px; height: 20px; border-radius: 50%; flex-shrink: 0; }
  .inf-ci-green { background: radial-gradient(circle, #34d399, #059669); box-shadow: 0 0 6px rgba(52,211,153,0.4); }
  .inf-ci-red { background: radial-gradient(circle, #ef4444, #b91c1c); box-shadow: 0 0 6px rgba(239,68,68,0.4); }
  .inf-score-name { font-size: 13px; font-weight: 600; }
  .inf-score-count { font-family: 'Space Mono', monospace; font-size: 18px; font-weight: 700; }

  .inf-status { text-align: center; font-size: 13px; color: var(--inf-text-dim); margin-bottom: 10px; min-height: 20px; }

  .inf-board {
    display: grid; grid-template-columns: repeat(8, var(--cell-size));
    grid-template-rows: repeat(8, var(--cell-size)); gap: 3px;
    background: #0a0a2e; border: 3px solid #1a1a4e; border-radius: 8px; padding: 4px;
    justify-content: center; margin: 0 auto 12px;
    box-shadow: 0 4px 24px rgba(0,0,0,0.4);
  }
  .inf-cell {
    width: var(--cell-size); height: var(--cell-size);
    background: #1a1a3e; border-radius: 6px;
    display: flex; align-items: center; justify-content: center;
    cursor: pointer; transition: all 0.15s; position: relative;
  }
  .inf-cell:hover { background: #252555; }
  .inf-cell-selected { box-shadow: inset 0 0 0 2px var(--inf-accent); background: rgba(52,211,153,0.1); }
  .inf-cell-clone { background: rgba(52,211,153,0.08); }
  .inf-cell-clone:hover { background: rgba(52,211,153,0.2); }
  .inf-cell-jump { background: rgba(59,130,246,0.08); }
  .inf-cell-jump:hover { background: rgba(59,130,246,0.2); }

  .inf-piece {
    width: 75%; height: 75%; border-radius: 50%; transition: all 0.3s;
  }
  .inf-piece-green { background: radial-gradient(circle at 35% 35%, #6ee7b7, #34d399, #059669); box-shadow: 0 2px 8px rgba(52,211,153,0.4); }
  .inf-piece-red { background: radial-gradient(circle at 35% 35%, #fca5a5, #ef4444, #b91c1c); box-shadow: 0 2px 8px rgba(239,68,68,0.4); }
  .inf-piece-pulse { animation: inf-pulse 2s ease-in-out infinite; }
  .inf-piece-pop { animation: inf-pop 0.4s ease-out; }
  .inf-piece-glow { box-shadow: 0 0 16px rgba(255,255,255,0.3); }

  @keyframes inf-pulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(0.9); opacity: 0.8; } }
  @keyframes inf-pop { 0% { transform: scale(0); } 60% { transform: scale(1.2); } 100% { transform: scale(1); } }

  .inf-hint { width: 30%; height: 30%; border-radius: 50%; }
  .inf-hint-clone { background: rgba(52,211,153,0.5); }
  .inf-hint-jump { background: rgba(59,130,246,0.5); }
  .inf-hint-inline { display: inline-block; width: 10px; height: 10px; vertical-align: middle; margin-right: 4px; }

  .inf-legend { display: flex; gap: 16px; justify-content: center; font-size: 12px; color: var(--inf-text-dim); margin-bottom: 12px; }
  .inf-legend-item { display: flex; align-items: center; gap: 4px; }

  .inf-game-over { text-align: center; }
  .inf-go-label { font-size: 12px; letter-spacing: 2px; color: var(--inf-text-dim); text-transform: uppercase; margin-bottom: 8px; }
  .inf-go-result { font-family: 'Space Mono', monospace; font-size: 28px; font-weight: 700; margin-bottom: 12px; }
  .inf-win { color: var(--inf-green); }
  .inf-lose { color: var(--inf-red); }
  .inf-draw { color: var(--inf-yellow); }
  .inf-go-pieces {
    font-family: 'Space Mono', monospace; font-size: 20px; font-weight: 700;
    display: flex; align-items: center; justify-content: center; gap: 8px; margin-bottom: 16px;
  }
  .inf-go-dash { color: var(--inf-text-dim); }
  .inf-go-final { display: flex; flex-direction: column; align-items: center; margin-bottom: 16px; }
  .inf-go-final-label { font-size: 11px; color: var(--inf-text-dim); text-transform: uppercase; letter-spacing: 1px; }
  .inf-go-final-value { font-family: 'Space Mono', monospace; font-size: 36px; font-weight: 700; color: var(--inf-accent); }
  .inf-new-best { font-family: 'Space Mono', monospace; font-size: 14px; font-weight: 700; color: var(--inf-accent); margin-bottom: 16px; animation: inf-best-pulse 1s ease-in-out infinite; }
  @keyframes inf-best-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }

  .inf-btn { padding: 12px 32px; border-radius: 10px; font-size: 14px; font-weight: 700; cursor: pointer; border: none; transition: all 0.15s; }
  .inf-btn-primary { background: linear-gradient(135deg, #059669, var(--inf-accent)); color: #0A0A1A; }
  .inf-btn-primary:hover { transform: translateY(-2px); box-shadow: 0 4px 16px var(--inf-accent-glow); }

  @media (max-width: 400px) { .inf-container { padding: 10px; } .inf-title { font-size: 22px; } }
`;
