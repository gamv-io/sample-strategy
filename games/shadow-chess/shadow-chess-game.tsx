'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { resolveGameId, startGameSession, submitScore } from './actions';

interface ShadowChessGameProps {
  accessToken: string;
  userName: string;
  slug: string;
}

type PieceType = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';
type Color = 'w' | 'b';
type GameState = 'idle' | 'playing' | 'game-over';
type Difficulty = 'easy' | 'hard';

interface Piece {
  type: PieceType;
  color: Color;
  hasMoved?: boolean;
}

type Board = (Piece | null)[][];

const SIZE = 8;
const LS_KEY = 'shadow-chess-highscore';

const UNICODE_PIECES: Record<string, string> = {
  wK: '\u2654', wQ: '\u2655', wR: '\u2656', wB: '\u2657', wN: '\u2658', wP: '\u2659',
  bK: '\u265A', bQ: '\u265B', bR: '\u265C', bB: '\u265D', bN: '\u265E', bP: '\u265F',
};

/** Initialize standard chess board */
function initBoard(): Board {
  const board: Board = Array.from({ length: 8 }, () => Array(8).fill(null));
  const backRank: PieceType[] = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
  for (let c = 0; c < 8; c++) {
    board[0][c] = { type: backRank[c], color: 'b' };
    board[1][c] = { type: 'P', color: 'b' };
    board[6][c] = { type: 'P', color: 'w' };
    board[7][c] = { type: backRank[c], color: 'w' };
  }
  return board;
}

function cloneBoard(b: Board): Board {
  return b.map(row => row.map(cell => cell ? { ...cell } : null));
}

/** Manhattan distance */
function manhattan(r1: number, c1: number, r2: number, c2: number): number {
  return Math.abs(r1 - r2) + Math.abs(c1 - c2);
}

/** Get all squares visible to a color (within manhattan distance 2 of any piece) */
function getVisibleSquares(board: Board, color: Color): Set<string> {
  const visible = new Set<string>();
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const p = board[r][c];
      if (p && p.color === color) {
        for (let vr = 0; vr < SIZE; vr++) {
          for (let vc = 0; vc < SIZE; vc++) {
            if (manhattan(r, c, vr, vc) <= 2) {
              visible.add(`${vr}-${vc}`);
            }
          }
        }
      }
    }
  }
  return visible;
}

/** Find king position */
function findKing(board: Board, color: Color): [number, number] | null {
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const p = board[r][c];
      if (p && p.type === 'K' && p.color === color) return [r, c];
    }
  }
  return null;
}

/** Check if a square is attacked by the given color */
function isAttackedBy(board: Board, r: number, c: number, byColor: Color): boolean {
  // Pawn attacks
  const pDir = byColor === 'w' ? -1 : 1;
  for (const dc of [-1, 1]) {
    const pr = r - pDir;
    const pc = c + dc;
    if (pr >= 0 && pr < 8 && pc >= 0 && pc < 8) {
      const p = board[pr][pc];
      if (p && p.color === byColor && p.type === 'P') return true;
    }
  }
  // Knight attacks
  const knightMoves = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
  for (const [dr, dc] of knightMoves) {
    const nr = r + dr, nc = c + dc;
    if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
      const p = board[nr][nc];
      if (p && p.color === byColor && p.type === 'N') return true;
    }
  }
  // King attacks
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = board[nr][nc];
        if (p && p.color === byColor && p.type === 'K') return true;
      }
    }
  }
  // Sliding pieces (rook/queen straight, bishop/queen diagonal)
  const straight = [[0,1],[0,-1],[1,0],[-1,0]];
  const diagonal = [[1,1],[1,-1],[-1,1],[-1,-1]];
  for (const [dr, dc] of straight) {
    let nr = r + dr, nc = c + dc;
    while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
      const p = board[nr][nc];
      if (p) {
        if (p.color === byColor && (p.type === 'R' || p.type === 'Q')) return true;
        break;
      }
      nr += dr; nc += dc;
    }
  }
  for (const [dr, dc] of diagonal) {
    let nr = r + dr, nc = c + dc;
    while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
      const p = board[nr][nc];
      if (p) {
        if (p.color === byColor && (p.type === 'B' || p.type === 'Q')) return true;
        break;
      }
      nr += dr; nc += dc;
    }
  }
  return false;
}

/** Check if color is in check */
function isInCheck(board: Board, color: Color): boolean {
  const king = findKing(board, color);
  if (!king) return false;
  const opp = color === 'w' ? 'b' : 'w';
  return isAttackedBy(board, king[0], king[1], opp);
}

/** Generate all pseudo-legal moves for a piece, then filter for legality */
function getLegalMoves(board: Board, r: number, c: number, enPassant: string | null): [number, number][] {
  const piece = board[r][c];
  if (!piece) return [];
  const color = piece.color;
  const opp = color === 'w' ? 'b' : 'w';
  const moves: [number, number][] = [];

  const addIfValid = (nr: number, nc: number) => {
    if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) return false;
    const target = board[nr][nc];
    if (target && target.color === color) return false;
    moves.push([nr, nc]);
    return !target; // continue sliding if empty
  };

  switch (piece.type) {
    case 'P': {
      const dir = color === 'w' ? -1 : 1;
      const startRow = color === 'w' ? 6 : 1;
      // Forward
      if (r + dir >= 0 && r + dir < 8 && !board[r + dir][c]) {
        moves.push([r + dir, c]);
        // Double move
        if (r === startRow && !board[r + 2 * dir][c]) {
          moves.push([r + 2 * dir, c]);
        }
      }
      // Captures
      for (const dc of [-1, 1]) {
        const nr = r + dir, nc = c + dc;
        if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
          const target = board[nr][nc];
          if (target && target.color === opp) moves.push([nr, nc]);
          // En passant
          if (enPassant === `${nr}-${nc}`) moves.push([nr, nc]);
        }
      }
      break;
    }
    case 'N':
      for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
        addIfValid(r + dr, c + dc);
      }
      break;
    case 'B':
      for (const [dr, dc] of [[1,1],[1,-1],[-1,1],[-1,-1]]) {
        let nr = r + dr, nc = c + dc;
        while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
          if (!addIfValid(nr, nc)) break;
          nr += dr; nc += dc;
        }
      }
      break;
    case 'R':
      for (const [dr, dc] of [[0,1],[0,-1],[1,0],[-1,0]]) {
        let nr = r + dr, nc = c + dc;
        while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
          if (!addIfValid(nr, nc)) break;
          nr += dr; nc += dc;
        }
      }
      break;
    case 'Q':
      for (const [dr, dc] of [[0,1],[0,-1],[1,0],[-1,0],[1,1],[1,-1],[-1,1],[-1,-1]]) {
        let nr = r + dr, nc = c + dc;
        while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
          if (!addIfValid(nr, nc)) break;
          nr += dr; nc += dc;
        }
      }
      break;
    case 'K':
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          addIfValid(r + dr, c + dc);
        }
      }
      // Castling
      if (!piece.hasMoved && !isInCheck(board, color)) {
        const row = color === 'w' ? 7 : 0;
        // Kingside
        const rRook = board[row][7];
        if (rRook && rRook.type === 'R' && !rRook.hasMoved &&
            !board[row][5] && !board[row][6] &&
            !isAttackedBy(board, row, 5, opp) && !isAttackedBy(board, row, 6, opp)) {
          moves.push([row, 6]);
        }
        // Queenside
        const lRook = board[row][0];
        if (lRook && lRook.type === 'R' && !lRook.hasMoved &&
            !board[row][1] && !board[row][2] && !board[row][3] &&
            !isAttackedBy(board, row, 2, opp) && !isAttackedBy(board, row, 3, opp)) {
          moves.push([row, 2]);
        }
      }
      break;
  }

  // Filter: move must not leave own king in check
  return moves.filter(([nr, nc]) => {
    const newBoard = cloneBoard(board);
    newBoard[nr][nc] = newBoard[r][c];
    newBoard[r][c] = null;
    // En passant capture
    if (piece.type === 'P' && enPassant === `${nr}-${nc}`) {
      const capturedRow = color === 'w' ? nr + 1 : nr - 1;
      newBoard[capturedRow][nc] = null;
    }
    // Castling: move rook too
    if (piece.type === 'K' && Math.abs(nc - c) === 2) {
      const row = color === 'w' ? 7 : 0;
      if (nc === 6) { newBoard[row][5] = newBoard[row][7]; newBoard[row][7] = null; }
      if (nc === 2) { newBoard[row][3] = newBoard[row][0]; newBoard[row][0] = null; }
    }
    return !isInCheck(newBoard, color);
  });
}

/** Get all legal moves for a color */
function getAllLegalMoves(board: Board, color: Color, enPassant: string | null): { from: [number, number]; to: [number, number] }[] {
  const allMoves: { from: [number, number]; to: [number, number] }[] = [];
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const p = board[r][c];
      if (p && p.color === color) {
        const moves = getLegalMoves(board, r, c, enPassant);
        for (const [nr, nc] of moves) {
          allMoves.push({ from: [r, c], to: [nr, nc] });
        }
      }
    }
  }
  return allMoves;
}

/** Apply a move to the board, return new board and en passant square */
function applyMove(board: Board, from: [number, number], to: [number, number], enPassant: string | null): { board: Board; enPassant: string | null } {
  const newBoard = cloneBoard(board);
  const [fr, fc] = from;
  const [tr, tc] = to;
  const piece = newBoard[fr][fc]!;
  let newEnPassant: string | null = null;

  // En passant capture
  if (piece.type === 'P' && enPassant === `${tr}-${tc}`) {
    const capturedRow = piece.color === 'w' ? tr + 1 : tr - 1;
    newBoard[capturedRow][tc] = null;
  }

  // Castling
  if (piece.type === 'K' && Math.abs(tc - fc) === 2) {
    const row = piece.color === 'w' ? 7 : 0;
    if (tc === 6) { newBoard[row][5] = newBoard[row][7]; newBoard[row][7] = null; if (newBoard[row][5]) newBoard[row][5]!.hasMoved = true; }
    if (tc === 2) { newBoard[row][3] = newBoard[row][0]; newBoard[row][0] = null; if (newBoard[row][3]) newBoard[row][3]!.hasMoved = true; }
  }

  // Pawn double move: set en passant
  if (piece.type === 'P' && Math.abs(tr - fr) === 2) {
    const epRow = (fr + tr) / 2;
    newEnPassant = `${epRow}-${fc}`;
  }

  // Pawn promotion
  if (piece.type === 'P' && (tr === 0 || tr === 7)) {
    newBoard[tr][tc] = { type: 'Q', color: piece.color, hasMoved: true };
  } else {
    newBoard[tr][tc] = { ...piece, hasMoved: true };
  }
  newBoard[fr][fc] = null;

  return { board: newBoard, enPassant: newEnPassant };
}

/** Piece value for AI evaluation */
const PIECE_VALUES: Record<PieceType, number> = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };

/** AI: pick a move */
function aiPickMove(board: Board, enPassant: string | null, difficulty: Difficulty): { from: [number, number]; to: [number, number] } | null {
  const moves = getAllLegalMoves(board, 'b', enPassant);
  if (moves.length === 0) return null;

  if (difficulty === 'easy') {
    // Random legal move
    return moves[Math.floor(Math.random() * moves.length)];
  }

  // Hard: prefer captures by value, then center control
  let bestScore = -Infinity;
  let bestMove = moves[0];
  for (const move of moves) {
    let score = 0;
    const target = board[move.to[0]][move.to[1]];
    if (target) score += PIECE_VALUES[target.type] * 10;
    // Center bonus
    const centerDist = Math.abs(move.to[0] - 3.5) + Math.abs(move.to[1] - 3.5);
    score += (7 - centerDist);
    // Check bonus
    const result = applyMove(board, move.from, move.to, enPassant);
    if (isInCheck(result.board, 'w')) score += 5;
    // Small random factor
    score += Math.random() * 2;
    if (score > bestScore) {
      bestScore = score;
      bestMove = move;
    }
  }
  return bestMove;
}

export function ShadowChessGame({ accessToken, userName, slug }: ShadowChessGameProps) {
  const [board, setBoard] = useState<Board>(initBoard());
  const [gameState, setGameState] = useState<GameState>('idle');
  const [difficulty, setDifficulty] = useState<Difficulty>('easy');
  const [selected, setSelected] = useState<[number, number] | null>(null);
  const [legalMoves, setLegalMoves] = useState<Set<string>>(new Set());
  const [enPassant, setEnPassant] = useState<string | null>(null);
  const [highScore, setHighScore] = useState(0);
  const [finalScore, setFinalScore] = useState(0);
  const [message, setMessage] = useState('');
  const [aiThinking, setAiThinking] = useState(false);
  const [turn, setTurn] = useState<Color>('w');
  const [result, setResult] = useState<'win' | 'lose' | 'draw' | ''>('');
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [revealedSquares, setRevealedSquares] = useState<Set<string>>(new Set());

  const [gameId, setGameId] = useState<string | null>(null);
  const sessionRef = useRef<{ session_id: string; hmac_key: string } | null>(null);

  useEffect(() => {
    try { const s = localStorage.getItem(LS_KEY); if (s) setHighScore(Number(s)); } catch {}
  }, []);

  useEffect(() => {
    resolveGameId(slug).then(id => { if (id) setGameId(id); });
  }, [slug]);

  // Compute visibility
  const visible = gameState !== 'idle' ? getVisibleSquares(board, 'w') : new Set<string>();

  // Track revealed squares for animation
  useEffect(() => {
    if (gameState !== 'playing') return;
    const newRevealed = new Set<string>();
    visible.forEach(sq => {
      if (!revealedSquares.has(sq)) newRevealed.add(sq);
    });
    if (newRevealed.size > 0) {
      setRevealedSquares(new Set(visible));
    }
  }, [visible, gameState]);

  // Handle AI turn
  useEffect(() => {
    if (gameState !== 'playing' || turn !== 'b') return;

    // Check if AI has no legal moves
    const aiMoves = getAllLegalMoves(board, 'b', enPassant);
    if (aiMoves.length === 0) {
      if (isInCheck(board, 'b')) {
        endGame('win');
      } else {
        endGame('draw');
      }
      return;
    }

    setAiThinking(true);
    const timer = setTimeout(() => {
      const move = aiPickMove(board, enPassant, difficulty);
      if (move) {
        const result = applyMove(board, move.from, move.to, enPassant);
        setBoard(result.board);
        setEnPassant(result.enPassant);
        setLastMove({ from: `${move.from[0]}-${move.from[1]}`, to: `${move.to[0]}-${move.to[1]}` });
        setTurn('w');
        setMessage('');

        // Check if player has no legal moves after AI move
        const playerMoves = getAllLegalMoves(result.board, 'w', result.enPassant);
        if (playerMoves.length === 0) {
          if (isInCheck(result.board, 'w')) {
            setTimeout(() => endGame('lose'), 300);
          } else {
            setTimeout(() => endGame('draw'), 300);
          }
        } else if (isInCheck(result.board, 'w')) {
          setMessage('Check!');
        }
      }
      setAiThinking(false);
    }, 600);
    return () => clearTimeout(timer);
  }, [board, turn, gameState, enPassant, difficulty]);

  const endGame = useCallback((res: 'win' | 'lose' | 'draw') => {
    const score = res === 'win' ? 1000 : res === 'draw' ? 300 : 0;
    setFinalScore(score);
    setResult(res);
    setGameState('game-over');
    if (score > highScore) {
      setHighScore(score);
      try { localStorage.setItem(LS_KEY, String(score)); } catch {}
    }
    if (sessionRef.current) {
      submitScore(accessToken, sessionRef.current.session_id, sessionRef.current.hmac_key, score, { result: res, difficulty }).catch(() => {});
    }
  }, [highScore, accessToken, difficulty]);

  const handleCellClick = useCallback((r: number, c: number) => {
    if (gameState !== 'playing' || turn !== 'w' || aiThinking) return;
    const piece = board[r][c];

    if (selected) {
      const key = `${r}-${c}`;
      if (legalMoves.has(key)) {
        // Make move
        const result = applyMove(board, selected, [r, c], enPassant);
        setBoard(result.board);
        setEnPassant(result.enPassant);
        setLastMove({ from: `${selected[0]}-${selected[1]}`, to: key });
        setSelected(null);
        setLegalMoves(new Set());
        setTurn('b');
        setMessage('');
        return;
      }
    }

    // Select a piece
    if (piece && piece.color === 'w') {
      setSelected([r, c]);
      const moves = getLegalMoves(board, r, c, enPassant);
      setLegalMoves(new Set(moves.map(([mr, mc]) => `${mr}-${mc}`)));
    } else {
      setSelected(null);
      setLegalMoves(new Set());
    }
  }, [gameState, turn, aiThinking, board, selected, legalMoves, enPassant]);

  const startNewGame = useCallback(async (diff: Difficulty) => {
    setDifficulty(diff);
    setBoard(initBoard());
    setTurn('w');
    setSelected(null);
    setLegalMoves(new Set());
    setEnPassant(null);
    setMessage('');
    setResult('');
    setLastMove(null);
    setRevealedSquares(new Set());
    setAiThinking(false);
    setGameState('playing');
    if (gameId) {
      try { const s = await startGameSession(accessToken, gameId); sessionRef.current = s; } catch {}
    }
  }, [gameId, accessToken]);

  const avatar = userName?.[0]?.toUpperCase() ?? '?';

  return (
    <div className="sc-game">
      <style>{styles}</style>
      <div className="sc-container">
        <div className="sc-header">
          <div className="sc-badge">GAMVIO</div>
          <h1 className="sc-title"><span className="sc-accent">Shadow</span> Chess</h1>
        </div>
        <div className="sc-player-bar">
          <div className="sc-avatar">{avatar}</div>
          <div className="sc-player-info">
            <strong>{userName}</strong>
            <small>Fog of War Chess</small>
          </div>
          <div className="sc-high-score">
            <span className="sc-hs-label">BEST</span>
            <span className="sc-hs-value">{highScore}</span>
          </div>
        </div>

        {gameState === 'idle' && (
          <div className="sc-panel sc-idle">
            <div className="sc-idle-icon">{'\u265A'}</div>
            <h2 className="sc-idle-title">Shadow Chess</h2>
            <p className="sc-idle-desc">
              Play chess with fog of war! You can only see squares within 2 squares of your pieces.
              Enemy pieces hide in the shadows...
            </p>
            <div className="sc-diff-buttons">
              <button className="sc-btn sc-btn-primary" onClick={() => startNewGame('easy')}>
                Easy Mode
              </button>
              <button className="sc-btn sc-btn-secondary" onClick={() => startNewGame('hard')}>
                Hard Mode
              </button>
            </div>
          </div>
        )}

        {gameState !== 'idle' && (
          <>
            <div className="sc-status">
              {aiThinking ? 'AI is thinking...' : message || (turn === 'w' ? 'Your turn - select a piece' : '')}
            </div>
            <div className="sc-board">
              {board.map((row, r) =>
                row.map((cell, c) => {
                  const key = `${r}-${c}`;
                  const isVisible = visible.has(key);
                  const isSelected = selected && selected[0] === r && selected[1] === c;
                  const isLegal = legalMoves.has(key);
                  const isLastFrom = lastMove?.from === key;
                  const isLastTo = lastMove?.to === key;
                  const isDark = (r + c) % 2 === 1;
                  const showPiece = cell && (cell.color === 'w' || isVisible);

                  return (
                    <div
                      key={key}
                      className={[
                        'sc-cell',
                        isDark ? 'sc-cell-dark' : 'sc-cell-light',
                        !isVisible ? 'sc-cell-fog' : '',
                        isSelected ? 'sc-cell-selected' : '',
                        isLegal ? 'sc-cell-legal' : '',
                        isLastFrom || isLastTo ? 'sc-cell-last' : '',
                      ].join(' ')}
                      onClick={() => handleCellClick(r, c)}
                    >
                      {showPiece && (
                        <span className={`sc-piece ${cell!.color === 'w' ? 'sc-piece-white' : 'sc-piece-black'}`}>
                          {UNICODE_PIECES[`${cell!.color}${cell!.type}`]}
                        </span>
                      )}
                      {isLegal && !cell && <div className="sc-dot" />}
                      {isLegal && cell && <div className="sc-capture-ring" />}
                    </div>
                  );
                })
              )}
            </div>

            {gameState === 'game-over' && (
              <div className="sc-panel sc-game-over">
                <div className="sc-go-label">GAME OVER</div>
                <div className={`sc-go-result ${result === 'win' ? 'sc-win' : result === 'lose' ? 'sc-lose' : 'sc-draw'}`}>
                  {result === 'win' ? 'CHECKMATE! YOU WIN!' : result === 'lose' ? 'CHECKMATE! YOU LOSE' : 'STALEMATE - DRAW'}
                </div>
                <div className="sc-go-final">
                  <span className="sc-go-final-label">Score</span>
                  <span className="sc-go-final-value">{finalScore}</span>
                </div>
                {finalScore >= highScore && finalScore > 0 && <div className="sc-new-best">NEW HIGH SCORE!</div>}
                <div className="sc-diff-buttons">
                  <button className="sc-btn sc-btn-primary" onClick={() => startNewGame('easy')}>Easy</button>
                  <button className="sc-btn sc-btn-secondary" onClick={() => startNewGame('hard')}>Hard</button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const styles = `
  .sc-game {
    --sc-bg: #0f0f23;
    --sc-surface: #111133;
    --sc-border: rgba(255,255,255,0.06);
    --sc-accent: #a78bfa;
    --sc-accent-glow: rgba(167,139,250,0.3);
    --sc-green: #34d399;
    --sc-red: #ef4444;
    --sc-yellow: #eab308;
    --sc-text: #e4e4e7;
    --sc-text-dim: #71717a;
    --cell-size: clamp(36px, 10vw, 56px);
    font-family: 'Inter', system-ui, -apple-system, sans-serif;
    background: var(--sc-bg); color: var(--sc-text);
    min-height: 100%; position: relative;
  }
  .sc-game::before {
    content: ''; position: fixed; inset: 0;
    background-image:
      linear-gradient(rgba(167,139,250,0.02) 1px, transparent 1px),
      linear-gradient(90deg, rgba(167,139,250,0.02) 1px, transparent 1px);
    background-size: 40px 40px; pointer-events: none; z-index: 0;
  }
  .sc-container { max-width: 100%; margin: 0 auto; padding: 16px; position: relative; z-index: 1; }
  .sc-header { text-align: center; padding: 20px 0 16px; }
  .sc-badge {
    display: inline-block; font-size: 10px; letter-spacing: 2px; text-transform: uppercase;
    color: var(--sc-accent); background: rgba(167,139,250,0.1);
    border: 1px solid rgba(167,139,250,0.2); padding: 4px 12px; border-radius: 20px; margin-bottom: 10px;
  }
  .sc-title { font-family: 'Space Mono', 'Courier New', monospace; font-size: 26px; font-weight: 700; margin: 0; }
  .sc-accent { color: var(--sc-accent); }
  .sc-player-bar {
    display: flex; align-items: center; gap: 12px;
    background: var(--sc-surface); border: 1px solid var(--sc-border);
    border-radius: 12px; padding: 12px 16px; margin-bottom: 12px;
  }
  .sc-avatar {
    width: 36px; height: 36px; border-radius: 50%;
    background: linear-gradient(135deg, #7c3aed, var(--sc-accent));
    display: flex; align-items: center; justify-content: center;
    font-weight: 700; font-size: 14px; color: #0A0A1A; flex-shrink: 0;
  }
  .sc-player-info { flex: 1; }
  .sc-player-info strong { display: block; font-size: 14px; }
  .sc-player-info small { color: var(--sc-text-dim); font-size: 12px; }
  .sc-high-score { display: flex; flex-direction: column; align-items: flex-end; }
  .sc-hs-label { font-size: 9px; color: var(--sc-text-dim); text-transform: uppercase; letter-spacing: 1px; }
  .sc-hs-value { font-family: 'Space Mono', monospace; font-size: 18px; font-weight: 700; color: var(--sc-accent); }
  .sc-panel { background: var(--sc-surface); border: 1px solid var(--sc-border); border-radius: 16px; padding: 24px; margin-bottom: 12px; }
  .sc-idle { text-align: center; }
  .sc-idle-icon { font-size: 64px; margin-bottom: 12px; filter: drop-shadow(0 0 20px var(--sc-accent-glow)); }
  .sc-idle-title { font-family: 'Space Mono', monospace; font-size: 20px; font-weight: 700; margin: 0 0 8px; }
  .sc-idle-desc { color: var(--sc-text-dim); font-size: 14px; margin: 0 0 24px; line-height: 1.6; }
  .sc-diff-buttons { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
  .sc-status { text-align: center; font-size: 13px; color: var(--sc-text-dim); margin-bottom: 10px; min-height: 20px; }

  .sc-board {
    display: grid; grid-template-columns: repeat(8, var(--cell-size));
    grid-template-rows: repeat(8, var(--cell-size)); gap: 0;
    border: 3px solid #333; border-radius: 4px;
    justify-content: center; margin: 0 auto 12px;
    box-shadow: 0 4px 24px rgba(0,0,0,0.6);
    overflow: hidden;
  }

  .sc-cell {
    width: var(--cell-size); height: var(--cell-size);
    display: flex; align-items: center; justify-content: center;
    position: relative; cursor: default; transition: all 0.2s;
  }
  .sc-cell-light { background: #b58863; }
  .sc-cell-dark { background: #6d4c2a; }
  .sc-cell-fog { background: #1a1a2e !important; }
  .sc-cell-fog.sc-cell-dark { background: #151528 !important; }
  .sc-cell-selected { box-shadow: inset 0 0 0 3px var(--sc-accent) !important; z-index: 1; }
  .sc-cell-legal { cursor: pointer; }
  .sc-cell-legal:hover { background: rgba(167,139,250,0.3) !important; }
  .sc-cell-last { background: rgba(167,139,250,0.15) !important; }

  .sc-piece { font-size: calc(var(--cell-size) * 0.7); line-height: 1; user-select: none; }
  .sc-piece-white { filter: drop-shadow(0 0 4px rgba(255,255,255,0.4)); }
  .sc-piece-black { filter: drop-shadow(0 1px 2px rgba(0,0,0,0.6)); }

  .sc-dot {
    width: 25%; height: 25%; border-radius: 50%;
    background: rgba(167,139,250,0.5);
  }
  .sc-capture-ring {
    position: absolute; inset: 4px; border-radius: 50%;
    border: 3px solid rgba(167,139,250,0.6);
  }

  .sc-game-over { text-align: center; }
  .sc-go-label { font-size: 12px; letter-spacing: 2px; color: var(--sc-text-dim); text-transform: uppercase; margin-bottom: 8px; }
  .sc-go-result { font-family: 'Space Mono', monospace; font-size: 24px; font-weight: 700; margin-bottom: 16px; }
  .sc-win { color: var(--sc-green); }
  .sc-lose { color: var(--sc-red); }
  .sc-draw { color: var(--sc-yellow); }
  .sc-go-final { display: flex; flex-direction: column; align-items: center; margin-bottom: 16px; }
  .sc-go-final-label { font-size: 11px; color: var(--sc-text-dim); text-transform: uppercase; letter-spacing: 1px; }
  .sc-go-final-value { font-family: 'Space Mono', monospace; font-size: 36px; font-weight: 700; color: var(--sc-accent); }
  .sc-new-best { font-family: 'Space Mono', monospace; font-size: 14px; font-weight: 700; color: var(--sc-accent); margin-bottom: 16px; animation: sc-pulse 1s ease-in-out infinite; }
  @keyframes sc-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }

  .sc-btn { padding: 12px 28px; border-radius: 10px; font-size: 14px; font-weight: 700; cursor: pointer; border: none; transition: all 0.15s; }
  .sc-btn-primary { background: linear-gradient(135deg, #7c3aed, var(--sc-accent)); color: #0A0A1A; }
  .sc-btn-primary:hover { transform: translateY(-2px); box-shadow: 0 4px 16px var(--sc-accent-glow); }
  .sc-btn-secondary { background: var(--sc-surface); border: 1px solid var(--sc-accent); color: var(--sc-accent); }
  .sc-btn-secondary:hover { background: rgba(167,139,250,0.1); }

  @media (max-width: 400px) { .sc-container { padding: 10px; } .sc-title { font-size: 22px; } }
`;
