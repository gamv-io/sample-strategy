'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { startGameSession, submitScore, resolveGameId } from './actions';

interface TowerDefenseGameProps {
  accessToken: string;
  userName: string;
  slug: string;
}

// --- Constants ---
const GRID_COLS = 12;
const GRID_ROWS = 8;
const TOTAL_WAVES = 15;
const START_GOLD = 150;
const START_LIVES = 20;
const MAX_UPGRADES = 2;
const SELL_REFUND = 0.5;
const AUTO_WAVE_DELAY = 5000;

// Tower definitions
const TOWERS = {
  arrow: { name: 'Arrow', cost: 40, damage: 1, rate: 400, range: 2.5, aoe: false, aoRadius: 0, slow: 0, continuous: false, hotkey: '1' },
  cannon: { name: 'Cannon', cost: 80, damage: 4, rate: 1500, range: 2, aoe: true, aoRadius: 1, slow: 0, continuous: false, hotkey: '2' },
  ice: { name: 'Ice', cost: 60, damage: 0, rate: 600, range: 2.5, aoe: false, aoRadius: 0, slow: 0.5, continuous: false, hotkey: '3' },
  laser: { name: 'Laser', cost: 120, damage: 0.5, rate: 50, range: 3, aoe: false, aoRadius: 0, slow: 0, continuous: true, hotkey: '4' },
} as const;

type TowerType = keyof typeof TOWERS;

// Color palette
const COLORS = {
  bg: '#0a0a1a',
  pathDirt: '#2a1f14',
  pathDirtLight: '#35271a',
  grass: '#0f1a0f',
  grassLight: '#121e12',
  gridLine: 'rgba(255,255,255,0.03)',
  validHover: 'rgba(50,255,80,0.12)',
  invalidHover: 'rgba(255,50,50,0.08)',
  gold: '#ffcc00',
  heart: '#ff3366',
  arrow: '#33ff66',
  cannon: '#ff8833',
  ice: '#33ccff',
  laser: '#cc44ff',
  hpHigh: '#33ff66',
  hpMid: '#ffcc33',
  hpLow: '#ff3366',
};

interface PlacedTower {
  id: number;
  type: TowerType;
  col: number;
  row: number;
  lastFire: number;
  angle: number; // rotation angle toward target
  upgrades: number;
  targetId: number | null; // for laser continuous targeting
}

interface Enemy {
  id: number;
  type: 'normal' | 'fast' | 'tank' | 'boss' | 'healer';
  hp: number;
  maxHp: number;
  speed: number;
  pathIndex: number;
  progress: number;
  slowTimer: number;
  gold: number;
  dead: boolean; // for death animation
  deathTimer: number;
  healCooldown: number;
}

interface Projectile {
  id: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  speed: number;
  damage: number;
  aoe: boolean;
  aoRadius: number;
  slow: number;
  towerType: TowerType;
  life: number;
}

interface LaserBeam {
  towerId: number;
  targetId: number;
  damage: number;
  sx: number;
  sy: number;
  ex: number;
  ey: number;
}

interface DamageNumber {
  id: number;
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
  size: number;
}

// Pre-defined path (left to right, zigzag)
const PATH: [number, number][] = [
  [0, 3], [1, 3], [2, 3], [3, 3], [3, 2], [3, 1],
  [4, 1], [5, 1], [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [7, 5], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1],
  [9, 1], [10, 1], [10, 2], [10, 3], [10, 4], [10, 5],
  [11, 5],
];

const PATH_SET = new Set(PATH.map(([c, r]) => `${c},${r}`));

function getValidPlacement(): Set<string> {
  const valid = new Set<string>();
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  PATH.forEach(([c, r]) => {
    dirs.forEach(([dc, dr]) => {
      const nc = c + dc;
      const nr = r + dr;
      if (nc >= 0 && nc < GRID_COLS && nr >= 0 && nr < GRID_ROWS && !PATH_SET.has(`${nc},${nr}`)) {
        valid.add(`${nc},${nr}`);
      }
    });
  });
  return valid;
}

const VALID_PLACEMENT = getValidPlacement();

// Wave definitions (15 waves)
function getWaveEnemies(wave: number): Array<{ type: Enemy['type']; count: number }> {
  switch (wave) {
    case 1: return [{ type: 'normal', count: 7 }];
    case 2: return [{ type: 'normal', count: 10 }];
    case 3: return [{ type: 'normal', count: 14 }];
    case 4: return [{ type: 'normal', count: 8 }, { type: 'fast', count: 5 }];
    case 5: return [{ type: 'normal', count: 6 }, { type: 'fast', count: 8 }];
    case 6: return [{ type: 'normal', count: 5 }, { type: 'fast', count: 5 }, { type: 'tank', count: 2 }];
    case 7: return [{ type: 'normal', count: 4 }, { type: 'fast', count: 6 }, { type: 'tank', count: 3 }];
    case 8: return [{ type: 'fast', count: 8 }, { type: 'tank', count: 3 }, { type: 'healer', count: 1 }];
    case 9: return [{ type: 'fast', count: 6 }, { type: 'tank', count: 4 }, { type: 'healer', count: 2 }];
    case 10: return [{ type: 'normal', count: 8 }, { type: 'boss', count: 1 }]; // MINI BOSS
    case 11: return [{ type: 'normal', count: 6 }, { type: 'fast', count: 6 }, { type: 'tank', count: 4 }, { type: 'healer', count: 1 }];
    case 12: return [{ type: 'fast', count: 8 }, { type: 'tank', count: 5 }, { type: 'healer', count: 2 }];
    case 13: return [{ type: 'normal', count: 5 }, { type: 'fast', count: 7 }, { type: 'tank', count: 5 }, { type: 'healer', count: 2 }];
    case 14: return [{ type: 'normal', count: 5 }, { type: 'fast', count: 5 }, { type: 'tank', count: 3 }, { type: 'healer', count: 2 }, { type: 'boss', count: 1 }];
    case 15: return [{ type: 'fast', count: 6 }, { type: 'tank', count: 4 }, { type: 'healer', count: 3 }, { type: 'boss', count: 2 }]; // FINAL BOSS
    default: return [{ type: 'normal', count: 5 }];
  }
}

function createEnemy(type: Enemy['type'], wave: number, id: number): Enemy {
  const hpMult = 1 + (wave - 1) * 0.5;
  const base = {
    id, type, pathIndex: 0, progress: 0, slowTimer: 0,
    dead: false, deathTimer: 1, healCooldown: 0,
  };
  switch (type) {
    case 'fast': return { ...base, hp: Math.ceil(1 * hpMult), maxHp: Math.ceil(1 * hpMult), speed: 2.0, gold: 8 };
    case 'tank': return { ...base, hp: Math.ceil(4 * hpMult), maxHp: Math.ceil(4 * hpMult), speed: 0.5, gold: 15 };
    case 'boss': return { ...base, hp: Math.ceil(12 * hpMult), maxHp: Math.ceil(12 * hpMult), speed: 0.35, gold: 75 };
    case 'healer': return { ...base, hp: Math.ceil(2 * hpMult), maxHp: Math.ceil(2 * hpMult), speed: 0.8, gold: 20 };
    default: return { ...base, hp: Math.ceil(2 * hpMult), maxHp: Math.ceil(2 * hpMult), speed: 1.0, gold: 5 };
  }
}

// Get upgrade cost for a tower
function getUpgradeCost(type: TowerType): number {
  return Math.floor(TOWERS[type].cost * 0.75);
}

// Get tower stats after upgrades
function getTowerStats(type: TowerType, upgrades: number) {
  const base = TOWERS[type];
  const mult = Math.pow(1.5, upgrades);
  return {
    damage: base.damage * mult,
    rate: Math.floor(base.rate / (1 + upgrades * 0.2)),
    range: base.range + upgrades * 0.3,
  };
}

export function TowerDefenseGame({ accessToken, userName, slug }: TowerDefenseGameProps) {
  const [gameState, setGameState] = useState<'idle' | 'playing' | 'won' | 'lost'>('idle');
  const [score, setScore] = useState(0);
  const [highScore, setHighScore] = useState(0);
  const [gold, setGold] = useState(START_GOLD);
  const [lives, setLives] = useState(START_LIVES);
  const [wave, setWave] = useState(0);
  const [selectedTower, setSelectedTower] = useState<TowerType | null>('arrow');
  const [selectedPlacedTower, setSelectedPlacedTower] = useState<PlacedTower | null>(null);
  const [hoveredCell, setHoveredCell] = useState<string | null>(null);
  const [gameId, setGameId] = useState<string | null>(null);
  const [betweenWaves, setBetweenWaves] = useState(false);

  const towersRef = useRef<PlacedTower[]>([]);
  const enemiesRef = useRef<Enemy[]>([]);
  const projectilesRef = useRef<Projectile[]>([]);
  const laserBeamsRef = useRef<LaserBeam[]>([]);
  const damageNumsRef = useRef<DamageNumber[]>([]);
  const particlesRef = useRef<Particle[]>([]);
  const goldRef = useRef(START_GOLD);
  const livesRef = useRef(START_LIVES);
  const waveRef = useRef(0);
  const scoreRef = useRef(0);
  const gameStateRef = useRef<'idle' | 'playing' | 'won' | 'lost'>('idle');
  const rafRef = useRef<number | null>(null);
  const lastTimeRef = useRef(0);
  const idCounterRef = useRef(0);
  const waveEnemiesQueue = useRef<Array<{ type: Enemy['type']; spawnTime: number }>>([]);
  const waveStartTimeRef = useRef(0);
  const waveActiveRef = useRef(false);
  const betweenWavesRef = useRef(true);
  const betweenWaveTimerRef = useRef(0);
  const sessionRef = useRef<{ session_id: string; hmac_key: string } | null>(null);
  const towerOccupied = useRef<Set<string>>(new Set());
  const selectedTowerRef = useRef<TowerType | null>('arrow');
  const selectedPlacedTowerRef = useRef<PlacedTower | null>(null);
  const mouseGridRef = useRef<{ col: number; row: number } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Sync refs
  useEffect(() => { selectedTowerRef.current = selectedTower; }, [selectedTower]);
  useEffect(() => { selectedPlacedTowerRef.current = selectedPlacedTower; }, [selectedPlacedTower]);

  const getDimensions = useCallback(() => {
    if (!containerRef.current) return { w: 400, h: 600 };
    const rect = containerRef.current.getBoundingClientRect();
    return { w: rect.width, h: rect.height };
  }, []);

  const getCellSize = useCallback(() => {
    const { w, h } = getDimensions();
    const hudHeight = 60;
    const toolbarHeight = 56;
    const availH = h - hudHeight - toolbarHeight;
    return Math.min(Math.floor(w / GRID_COLS), Math.floor(availH / GRID_ROWS));
  }, [getDimensions]);

  const getGridOrigin = useCallback(() => {
    const { w, h } = getDimensions();
    const cell = getCellSize();
    const hudHeight = 60;
    const toolbarHeight = 56;
    const gridW = cell * GRID_COLS;
    const gridH = cell * GRID_ROWS;
    return { x: (w - gridW) / 2, y: hudHeight + (h - hudHeight - toolbarHeight - gridH) / 2 };
  }, [getDimensions, getCellSize]);

  useEffect(() => {
    resolveGameId(slug).then((id) => { if (id) setGameId(id); });
    const saved = localStorage.getItem('tower-defense-highscore');
    if (saved) setHighScore(parseInt(saved, 10));
  }, [slug]);

  // Keyboard handler
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (gameStateRef.current !== 'playing') return;
      if (e.key === '1') { setSelectedTower('arrow'); setSelectedPlacedTower(null); }
      else if (e.key === '2') { setSelectedTower('cannon'); setSelectedPlacedTower(null); }
      else if (e.key === '3') { setSelectedTower('ice'); setSelectedPlacedTower(null); }
      else if (e.key === '4') { setSelectedTower('laser'); setSelectedPlacedTower(null); }
      else if (e.key === 'Escape') { setSelectedTower(null); setSelectedPlacedTower(null); }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const startSessionAsync = useCallback(async () => {
    if (!gameId) return;
    try {
      const session = await startGameSession(accessToken, gameId);
      sessionRef.current = session;
    } catch { /* non-blocking */ }
  }, [accessToken, gameId]);

  const handleSubmitScore = useCallback(async (finalScore: number) => {
    if (!sessionRef.current || finalScore === 0) return;
    try {
      await submitScore(accessToken, sessionRef.current.session_id, sessionRef.current.hmac_key, finalScore, {
        wavesCleared: waveRef.current,
        livesRemaining: livesRef.current,
        goldRemaining: goldRef.current,
      });
    } catch { /* non-blocking */ }
    sessionRef.current = null;
  }, [accessToken]);

  const updateHighScore = useCallback((s: number) => {
    if (s > highScore) {
      setHighScore(s);
      localStorage.setItem('tower-defense-highscore', String(s));
    }
  }, [highScore]);

  // Get enemy world position
  const getEnemyPos = useCallback((enemy: Enemy) => {
    const cell = getCellSize();
    const origin = getGridOrigin();
    const idx = enemy.pathIndex;
    const next = Math.min(idx + 1, PATH.length - 1);
    const [c1, r1] = PATH[idx];
    const [c2, r2] = PATH[next];
    const x = origin.x + (c1 + (c2 - c1) * enemy.progress + 0.5) * cell;
    const y = origin.y + (r1 + (r2 - r1) * enemy.progress + 0.5) * cell;
    return { x, y };
  }, [getCellSize, getGridOrigin]);

  // --- Drawing helpers ---
  function drawGoblin(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number) {
    ctx.globalAlpha = alpha;
    // Body (green circle)
    ctx.fillStyle = '#44aa44';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    // Ears (triangles)
    ctx.fillStyle = '#338833';
    ctx.beginPath();
    ctx.moveTo(x - r * 0.8, y - r * 0.5);
    ctx.lineTo(x - r * 1.4, y - r * 1.2);
    ctx.lineTo(x - r * 0.3, y - r * 0.9);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + r * 0.8, y - r * 0.5);
    ctx.lineTo(x + r * 1.4, y - r * 1.2);
    ctx.lineTo(x + r * 0.3, y - r * 0.9);
    ctx.closePath();
    ctx.fill();
    // Eyes
    ctx.fillStyle = '#ff4444';
    ctx.beginPath();
    ctx.arc(x - r * 0.3, y - r * 0.15, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + r * 0.3, y - r * 0.15, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawWasp(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number, time: number) {
    ctx.globalAlpha = alpha;
    // Body (yellow oval)
    ctx.fillStyle = '#ddcc22';
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.2, r * 0.7, 0, 0, Math.PI * 2);
    ctx.fill();
    // Stripes
    ctx.fillStyle = '#332200';
    ctx.fillRect(x - r * 0.2, y - r * 0.7, r * 0.15, r * 1.4);
    ctx.fillRect(x + r * 0.3, y - r * 0.7, r * 0.15, r * 1.4);
    // Wings (animate)
    const wingFlap = Math.sin(time * 0.02) * 0.3;
    ctx.strokeStyle = 'rgba(200,220,255,0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - r * 0.3, y);
    ctx.lineTo(x - r * 1.3, y - r * (1.0 + wingFlap));
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + r * 0.3, y);
    ctx.lineTo(x + r * 1.3, y - r * (1.0 + wingFlap));
    ctx.stroke();
    // Eyes
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.arc(x - r * 0.4, y - r * 0.1, r * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + r * 0.4, y - r * 0.1, r * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawGolem(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number) {
    ctx.globalAlpha = alpha;
    // Body (purple square)
    ctx.fillStyle = '#6644aa';
    const s = r * 1.6;
    ctx.fillRect(x - s / 2, y - s / 2, s, s);
    // Cracks
    ctx.strokeStyle = '#4422aa';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.3, y - s * 0.5);
    ctx.lineTo(x - s * 0.1, y);
    ctx.lineTo(x - s * 0.3, y + s * 0.3);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + s * 0.2, y - s * 0.5);
    ctx.lineTo(x + s * 0.3, y + s * 0.1);
    ctx.stroke();
    // Glowing eyes
    ctx.shadowBlur = 6;
    ctx.shadowColor = '#ff88ff';
    ctx.fillStyle = '#ff88ff';
    ctx.beginPath();
    ctx.arc(x - r * 0.3, y - r * 0.15, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + r * 0.3, y - r * 0.15, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  function drawDragon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number, time: number) {
    ctx.globalAlpha = alpha;
    // Body (large red circle)
    ctx.fillStyle = '#cc2233';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#aa1122';
    ctx.beginPath();
    ctx.arc(x, y + r * 0.15, r * 0.7, 0, Math.PI * 2);
    ctx.fill();
    // Horns
    ctx.fillStyle = '#ffaa33';
    ctx.beginPath();
    ctx.moveTo(x - r * 0.4, y - r * 0.7);
    ctx.lineTo(x - r * 0.7, y - r * 1.6);
    ctx.lineTo(x - r * 0.1, y - r * 0.8);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + r * 0.4, y - r * 0.7);
    ctx.lineTo(x + r * 0.7, y - r * 1.6);
    ctx.lineTo(x + r * 0.1, y - r * 0.8);
    ctx.closePath();
    ctx.fill();
    // Glowing eyes
    ctx.shadowBlur = 8;
    ctx.shadowColor = '#ffcc00';
    ctx.fillStyle = '#ffcc00';
    ctx.beginPath();
    ctx.arc(x - r * 0.3, y - r * 0.2, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + r * 0.3, y - r * 0.2, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    // Tail
    const tailWag = Math.sin(time * 0.008) * r * 0.3;
    ctx.strokeStyle = '#cc2233';
    ctx.lineWidth = r * 0.3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y + r * 0.8);
    ctx.quadraticCurveTo(x + tailWag, y + r * 1.8, x + tailWag * 1.5, y + r * 2.2);
    ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.globalAlpha = 1;
  }

  function drawFairy(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number, time: number) {
    ctx.globalAlpha = alpha;
    // Glow aura
    const glowR = r * 1.5 + Math.sin(time * 0.005) * r * 0.2;
    ctx.fillStyle = `rgba(80,160,255,${0.1 * alpha})`;
    ctx.beginPath();
    ctx.arc(x, y, glowR, 0, Math.PI * 2);
    ctx.fill();
    // Body (blue circle)
    ctx.fillStyle = '#4488ff';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    // Inner glow
    ctx.fillStyle = '#88ccff';
    ctx.beginPath();
    ctx.arc(x, y - r * 0.1, r * 0.5, 0, Math.PI * 2);
    ctx.fill();
    // Sparkle particles
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 4; i++) {
      const angle = (time * 0.003 + i * Math.PI / 2) % (Math.PI * 2);
      const dist = r * 1.2 + Math.sin(time * 0.01 + i) * r * 0.3;
      const sx = x + Math.cos(angle) * dist;
      const sy = y + Math.sin(angle) * dist;
      const sparkleSize = r * 0.12 + Math.sin(time * 0.015 + i * 2) * r * 0.06;
      ctx.beginPath();
      ctx.arc(sx, sy, sparkleSize, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Draw tower structures
  function drawArrowTower(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, angle: number, upgrades: number) {
    // Green circle base
    ctx.fillStyle = upgrades >= 2 ? '#22dd55' : upgrades >= 1 ? '#29cc4a' : '#228833';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#33ff66';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Triangle turret (rotates)
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = '#33ff66';
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.9);
    ctx.lineTo(r * 0.5, r * 0.3);
    ctx.lineTo(-r * 0.5, r * 0.3);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    // Upgrade stars
    drawUpgradeStars(ctx, x, y + r + 4, upgrades);
  }

  function drawCannonTower(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, angle: number, upgrades: number) {
    // Orange square base
    ctx.fillStyle = upgrades >= 2 ? '#cc5500' : upgrades >= 1 ? '#aa4400' : '#884422';
    const s = r * 1.6;
    ctx.fillRect(x - s / 2, y - s / 2, s, s);
    ctx.strokeStyle = '#ff8833';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x - s / 2, y - s / 2, s, s);
    // Barrel (rotates)
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = '#ff8833';
    ctx.fillRect(-r * 0.2, -r * 1.1, r * 0.4, r * 0.7);
    // Barrel tip (circle)
    ctx.beginPath();
    ctx.arc(0, -r * 1.1, r * 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    drawUpgradeStars(ctx, x, y + r + 4, upgrades);
  }

  function drawIceTower(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, upgrades: number, time: number) {
    // Blue hexagon base
    ctx.fillStyle = upgrades >= 2 ? '#2288cc' : upgrades >= 1 ? '#226699' : '#1a4466';
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 6;
      const hx = x + Math.cos(a) * r;
      const hy = y + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#33ccff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Snowflake icon (rotating slowly)
    const rot = time * 0.001;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.strokeStyle = '#aaeeff';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) {
      const a = (Math.PI / 3) * i;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6);
      ctx.lineTo(-Math.cos(a) * r * 0.6, -Math.sin(a) * r * 0.6);
      ctx.stroke();
    }
    ctx.restore();
    drawUpgradeStars(ctx, x, y + r + 4, upgrades);
  }

  function drawLaserTower(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, upgrades: number, time: number) {
    // Purple diamond base
    ctx.fillStyle = upgrades >= 2 ? '#9944dd' : upgrades >= 1 ? '#7733aa' : '#552288';
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#cc44ff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Center orb (pulsing)
    const pulse = 0.3 + Math.sin(time * 0.005) * 0.15;
    ctx.fillStyle = `rgba(200,100,255,${pulse + 0.3})`;
    ctx.shadowBlur = 6;
    ctx.shadowColor = '#cc44ff';
    ctx.beginPath();
    ctx.arc(x, y, r * 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    drawUpgradeStars(ctx, x, y + r + 4, upgrades);
  }

  function drawUpgradeStars(ctx: CanvasRenderingContext2D, x: number, y: number, upgrades: number) {
    if (upgrades === 0) return;
    ctx.fillStyle = '#ffcc00';
    for (let i = 0; i < upgrades; i++) {
      const sx = x + (i - (upgrades - 1) / 2) * 6;
      ctx.beginPath();
      ctx.arc(sx, y, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Render
  const render = useCallback((timestamp: number = 0) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { w, h } = getDimensions();

    if (canvas.width !== w * 2 || canvas.height !== h * 2) {
      canvas.width = w * 2;
      canvas.height = h * 2;
      ctx.scale(2, 2);
    }
    ctx.clearRect(0, 0, w, h);

    // Background
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, w, h);

    const cell = getCellSize();
    const origin = getGridOrigin();
    const mouse = mouseGridRef.current;

    // --- Grid ---
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const x = origin.x + c * cell;
        const y = origin.y + r * cell;
        const key = `${c},${r}`;

        if (PATH_SET.has(key)) {
          // Dirt path with texture
          ctx.fillStyle = (c + r) % 2 === 0 ? COLORS.pathDirt : COLORS.pathDirtLight;
          ctx.fillRect(x, y, cell, cell);
          // Subtle path marks
          ctx.fillStyle = 'rgba(60,45,25,0.3)';
          ctx.fillRect(x + cell * 0.2, y + cell * 0.4, cell * 0.15, cell * 0.15);
          ctx.fillRect(x + cell * 0.6, y + cell * 0.7, cell * 0.1, cell * 0.1);
        } else {
          // Grass with variation
          ctx.fillStyle = (c + r) % 2 === 0 ? COLORS.grass : COLORS.grassLight;
          ctx.fillRect(x, y, cell, cell);

          // Hover effect for valid placement
          if (mouse && mouse.col === c && mouse.row === r && gameStateRef.current === 'playing') {
            if (VALID_PLACEMENT.has(key) && !towerOccupied.current.has(key) && selectedTowerRef.current) {
              ctx.fillStyle = COLORS.validHover;
              ctx.fillRect(x, y, cell, cell);
              ctx.strokeStyle = 'rgba(50,255,80,0.3)';
              ctx.lineWidth = 1;
              ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
            }
          }
        }
        // Very subtle grid lines
        ctx.strokeStyle = COLORS.gridLine;
        ctx.lineWidth = 0.5;
        ctx.strokeRect(x, y, cell, cell);
      }
    }

    // --- Ghost tower preview ---
    if (mouse && selectedTowerRef.current && gameStateRef.current === 'playing') {
      const key = `${mouse.col},${mouse.row}`;
      if (VALID_PLACEMENT.has(key) && !towerOccupied.current.has(key)) {
        const tx = origin.x + (mouse.col + 0.5) * cell;
        const ty = origin.y + (mouse.row + 0.5) * cell;
        const towerR = cell * 0.35;
        ctx.globalAlpha = 0.4;
        const tType = selectedTowerRef.current;
        if (tType === 'arrow') drawArrowTower(ctx, tx, ty, towerR, -Math.PI / 2, 0);
        else if (tType === 'cannon') drawCannonTower(ctx, tx, ty, towerR, -Math.PI / 2, 0);
        else if (tType === 'ice') drawIceTower(ctx, tx, ty, towerR, 0, timestamp);
        else if (tType === 'laser') drawLaserTower(ctx, tx, ty, towerR, 0, timestamp);
        ctx.globalAlpha = 1;

        // Range preview
        const def = TOWERS[tType];
        ctx.strokeStyle = 'rgba(255,255,255,0.15)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(tx, ty, def.range * cell, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // --- Draw towers ---
    towersRef.current.forEach((tower) => {
      const tx = origin.x + (tower.col + 0.5) * cell;
      const ty = origin.y + (tower.row + 0.5) * cell;
      const towerR = cell * 0.35;

      // Selected tower range
      const isSelected = selectedPlacedTowerRef.current?.id === tower.id;
      if (isSelected) {
        const stats = getTowerStats(tower.type, tower.upgrades);
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.strokeStyle = 'rgba(255,255,255,0.2)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(tx, ty, stats.range * cell, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Selection highlight
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(
          origin.x + tower.col * cell + 1,
          origin.y + tower.row * cell + 1,
          cell - 2, cell - 2
        );
        ctx.setLineDash([]);
      }

      // Hover range
      if (mouse && mouse.col === tower.col && mouse.row === tower.row && !isSelected) {
        const stats = getTowerStats(tower.type, tower.upgrades);
        ctx.fillStyle = 'rgba(255,255,255,0.04)';
        ctx.beginPath();
        ctx.arc(tx, ty, stats.range * cell, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw tower based on type
      if (tower.type === 'arrow') drawArrowTower(ctx, tx, ty, towerR, tower.angle, tower.upgrades);
      else if (tower.type === 'cannon') drawCannonTower(ctx, tx, ty, towerR, tower.angle, tower.upgrades);
      else if (tower.type === 'ice') drawIceTower(ctx, tx, ty, towerR, tower.upgrades, timestamp);
      else if (tower.type === 'laser') drawLaserTower(ctx, tx, ty, towerR, tower.upgrades, timestamp);
    });

    // --- Draw enemies ---
    const aliveEnemies = enemiesRef.current;
    aliveEnemies.forEach((enemy) => {
      const pos = getEnemyPos(enemy);
      const baseR = cell * 0.25;
      let eRadius: number;
      switch (enemy.type) {
        case 'fast': eRadius = baseR * 0.7; break;
        case 'tank': eRadius = baseR * 1.2; break;
        case 'boss': eRadius = baseR * 1.5; break;
        case 'healer': eRadius = baseR * 0.8; break;
        default: eRadius = baseR * 0.85;
      }

      const alpha = enemy.dead ? enemy.deathTimer : 1;
      const scale = enemy.dead ? enemy.deathTimer : 1;
      const drawR = eRadius * scale;

      // Slow effect ring
      if (enemy.slowTimer > 0 && !enemy.dead) {
        ctx.strokeStyle = 'rgba(51,204,255,0.4)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, drawR + 3, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Draw creature based on type
      switch (enemy.type) {
        case 'normal': drawGoblin(ctx, pos.x, pos.y, drawR, alpha); break;
        case 'fast': drawWasp(ctx, pos.x, pos.y, drawR, alpha, timestamp); break;
        case 'tank': drawGolem(ctx, pos.x, pos.y, drawR, alpha); break;
        case 'boss': drawDragon(ctx, pos.x, pos.y, drawR, alpha, timestamp); break;
        case 'healer': drawFairy(ctx, pos.x, pos.y, drawR, alpha, timestamp); break;
      }

      // HP bar above each enemy (always show)
      if (!enemy.dead) {
        const barW = drawR * 2.5;
        const barH = 3;
        const barY = pos.y - drawR - 8;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(pos.x - barW / 2 - 0.5, barY - 0.5, barW + 1, barH + 1);
        const hpRatio = enemy.hp / enemy.maxHp;
        ctx.fillStyle = hpRatio > 0.5 ? COLORS.hpHigh : hpRatio > 0.25 ? COLORS.hpMid : COLORS.hpLow;
        ctx.fillRect(pos.x - barW / 2, barY, barW * hpRatio, barH);
      }
    });

    // --- Draw laser beams ---
    laserBeamsRef.current.forEach((beam) => {
      ctx.strokeStyle = 'rgba(200,100,255,0.6)';
      ctx.lineWidth = 2;
      ctx.shadowBlur = 8;
      ctx.shadowColor = '#cc44ff';
      ctx.beginPath();
      ctx.moveTo(beam.sx, beam.sy);
      ctx.lineTo(beam.ex, beam.ey);
      ctx.stroke();
      // Inner bright line
      ctx.strokeStyle = 'rgba(230,180,255,0.8)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(beam.sx, beam.sy);
      ctx.lineTo(beam.ex, beam.ey);
      ctx.stroke();
      ctx.shadowBlur = 0;
    });

    // --- Draw projectiles ---
    projectilesRef.current.forEach((proj) => {
      if (proj.towerType === 'arrow') {
        // Arrow: small line
        const dx = proj.tx - proj.x;
        const dy = proj.ty - proj.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const nx = dx / dist;
        const ny = dy / dist;
        ctx.strokeStyle = '#33ff66';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(proj.x - nx * 5, proj.y - ny * 5);
        ctx.lineTo(proj.x + nx * 3, proj.y + ny * 3);
        ctx.stroke();
      } else if (proj.towerType === 'cannon') {
        // Cannon: orange circle with trail
        ctx.fillStyle = 'rgba(255,136,51,0.3)';
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ff8833';
        ctx.shadowBlur = 4;
        ctx.shadowColor = '#ff6600';
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      } else if (proj.towerType === 'ice') {
        // Ice: blue sparkle
        ctx.fillStyle = '#88ddff';
        ctx.shadowBlur = 4;
        ctx.shadowColor = '#33ccff';
        const s = 3;
        ctx.save();
        ctx.translate(proj.x, proj.y);
        ctx.rotate(timestamp * 0.01);
        ctx.fillRect(-s / 2, -s / 2, s, s);
        ctx.restore();
        ctx.shadowBlur = 0;
      }
    });

    // --- Particles ---
    particlesRef.current.forEach((p) => {
      ctx.globalAlpha = p.life;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;

    // --- Damage numbers ---
    damageNumsRef.current.forEach((dn) => {
      ctx.globalAlpha = dn.life;
      ctx.font = '700 11px system-ui';
      ctx.textAlign = 'center';
      ctx.fillStyle = dn.color;
      ctx.fillText(dn.text, dn.x, dn.y - (1 - dn.life) * 18);
    });
    ctx.globalAlpha = 1;

    // --- HUD (top bar) ---
    const hudH = 56;
    ctx.fillStyle = 'rgba(8,8,20,0.92)';
    ctx.fillRect(0, 0, w, hudH);
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, hudH);
    ctx.lineTo(w, hudH);
    ctx.stroke();

    ctx.font = '700 15px system-ui';
    ctx.textAlign = 'left';

    // Gold with coin icon
    ctx.fillStyle = COLORS.gold;
    ctx.beginPath();
    ctx.arc(16, 18, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#aa8800';
    ctx.font = '700 9px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('$', 16, 21);
    ctx.font = '700 15px system-ui';
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.gold;
    ctx.fillText(`${goldRef.current}`, 28, 22);

    // Lives with heart icon
    ctx.fillStyle = COLORS.heart;
    const heartX = 16;
    const heartY = 40;
    ctx.beginPath();
    ctx.moveTo(heartX, heartY - 2);
    ctx.bezierCurveTo(heartX - 6, heartY - 8, heartX - 12, heartY - 2, heartX, heartY + 5);
    ctx.bezierCurveTo(heartX + 12, heartY - 2, heartX + 6, heartY - 8, heartX, heartY - 2);
    ctx.fill();
    ctx.fillStyle = COLORS.heart;
    ctx.fillText(`${livesRef.current}`, 28, 44);

    // Wave display center
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 15px system-ui';
    ctx.fillText(`Wave ${waveRef.current}/${TOTAL_WAVES}`, w / 2, 22);

    // Between waves indicator
    if (betweenWavesRef.current && gameStateRef.current === 'playing') {
      const nextW = waveRef.current + 1;
      if (nextW <= TOTAL_WAVES) {
        ctx.font = '600 12px system-ui';
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        const secs = Math.ceil(betweenWaveTimerRef.current / 1000);
        ctx.fillText(`Next wave in ${secs}s...`, w / 2, 42);
      }
    } else if (gameStateRef.current === 'playing' && waveActiveRef.current) {
      ctx.font = '600 12px system-ui';
      ctx.fillStyle = 'rgba(255,100,100,0.6)';
      ctx.fillText('FIGHTING', w / 2, 42);
    }

    // Score top-right
    ctx.textAlign = 'right';
    ctx.font = '700 15px system-ui';
    ctx.fillStyle = '#33ff66';
    ctx.fillText(`Score: ${scoreRef.current}`, w - 12, 22);

    // --- Bottom toolbar ---
    const toolbarH = 52;
    const toolbarY = h - toolbarH;
    ctx.fillStyle = 'rgba(8,8,20,0.92)';
    ctx.fillRect(0, toolbarY, w, toolbarH);
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, toolbarY);
    ctx.lineTo(w, toolbarY);
    ctx.stroke();

    // Tower buttons
    const types: TowerType[] = ['arrow', 'cannon', 'ice', 'laser'];
    const btnW = 72;
    const btnH = 38;
    const gap = 8;
    const totalW = types.length * btnW + (types.length - 1) * gap;
    let btnStartX = (w - totalW) / 2;

    // If a placed tower is selected, show upgrade/sell buttons instead
    const selTower = selectedPlacedTowerRef.current;
    if (selTower) {
      // Tower info
      const tDef = TOWERS[selTower.type];
      const stats = getTowerStats(selTower.type, selTower.upgrades);
      const canUpgrade = selTower.upgrades < MAX_UPGRADES;
      const upgCost = getUpgradeCost(selTower.type);
      const canAffordUpgrade = goldRef.current >= upgCost;
      const sellValue = Math.floor(tDef.cost * SELL_REFUND * (1 + selTower.upgrades * 0.75));

      // Tower name & stats
      ctx.textAlign = 'left';
      ctx.font = '700 12px system-ui';
      const tColors: Record<TowerType, string> = { arrow: COLORS.arrow, cannon: COLORS.cannon, ice: COLORS.ice, laser: COLORS.laser };
      ctx.fillStyle = tColors[selTower.type];
      ctx.fillText(`${tDef.name} Lv.${selTower.upgrades + 1}`, 12, toolbarY + 16);
      ctx.font = '500 10px system-ui';
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.fillText(`DMG:${stats.damage.toFixed(1)} RNG:${stats.range.toFixed(1)}`, 12, toolbarY + 30);

      // Upgrade button
      if (canUpgrade) {
        const ubx = w / 2 - 50;
        ctx.fillStyle = canAffordUpgrade ? 'rgba(51,255,102,0.12)' : 'rgba(255,255,255,0.05)';
        ctx.strokeStyle = canAffordUpgrade ? 'rgba(51,255,102,0.4)' : 'rgba(255,255,255,0.1)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(ubx, toolbarY + 8, 80, 32, 6);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.font = '600 11px system-ui';
        ctx.fillStyle = canAffordUpgrade ? '#33ff66' : 'rgba(255,255,255,0.3)';
        ctx.fillText(`Upgrade $${upgCost}`, ubx + 40, toolbarY + 28);
      }

      // Sell button
      const sbx = w / 2 + (canUpgrade ? 40 : -35);
      ctx.fillStyle = 'rgba(255,51,102,0.12)';
      ctx.strokeStyle = 'rgba(255,51,102,0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(sbx, toolbarY + 8, 70, 32, 6);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.font = '600 11px system-ui';
      ctx.fillStyle = '#ff3366';
      ctx.fillText(`Sell $${sellValue}`, sbx + 35, toolbarY + 28);
    } else {
      // Normal tower selector
      types.forEach((type, i) => {
        const bx = btnStartX + i * (btnW + gap);
        const by = toolbarY + (toolbarH - btnH) / 2;
        const def = TOWERS[type];
        const isSelected = selectedTowerRef.current === type;
        const canAfford = goldRef.current >= def.cost;
        const tColors: Record<TowerType, string> = { arrow: COLORS.arrow, cannon: COLORS.cannon, ice: COLORS.ice, laser: COLORS.laser };

        ctx.fillStyle = isSelected ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.04)';
        ctx.strokeStyle = isSelected ? tColors[type] : 'rgba(255,255,255,0.08)';
        ctx.lineWidth = isSelected ? 1.5 : 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, btnW, btnH, 6);
        ctx.fill();
        ctx.stroke();

        // Mini tower icon
        const iconX = bx + 14;
        const iconY = by + btnH / 2;
        const iconR = 6;
        ctx.globalAlpha = canAfford ? 1 : 0.3;
        if (type === 'arrow') {
          ctx.fillStyle = COLORS.arrow;
          ctx.beginPath();
          ctx.moveTo(iconX, iconY - iconR);
          ctx.lineTo(iconX + iconR * 0.7, iconY + iconR * 0.5);
          ctx.lineTo(iconX - iconR * 0.7, iconY + iconR * 0.5);
          ctx.closePath();
          ctx.fill();
        } else if (type === 'cannon') {
          ctx.fillStyle = COLORS.cannon;
          ctx.fillRect(iconX - iconR * 0.7, iconY - iconR * 0.7, iconR * 1.4, iconR * 1.4);
        } else if (type === 'ice') {
          ctx.fillStyle = COLORS.ice;
          ctx.beginPath();
          for (let j = 0; j < 6; j++) {
            const a = (Math.PI / 3) * j - Math.PI / 6;
            const hx = iconX + Math.cos(a) * iconR * 0.8;
            const hy = iconY + Math.sin(a) * iconR * 0.8;
            if (j === 0) ctx.moveTo(hx, hy); else ctx.lineTo(hx, hy);
          }
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.fillStyle = COLORS.laser;
          ctx.beginPath();
          ctx.moveTo(iconX, iconY - iconR);
          ctx.lineTo(iconX + iconR, iconY);
          ctx.lineTo(iconX, iconY + iconR);
          ctx.lineTo(iconX - iconR, iconY);
          ctx.closePath();
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        // Text
        ctx.textAlign = 'left';
        ctx.font = '600 10px system-ui';
        ctx.fillStyle = canAfford ? tColors[type] : 'rgba(255,255,255,0.3)';
        ctx.fillText(def.name, bx + 26, by + 15);
        ctx.font = '500 9px system-ui';
        ctx.fillStyle = canAfford ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.2)';
        ctx.fillText(`$${def.cost}`, bx + 26, by + 27);

        // Hotkey
        ctx.textAlign = 'right';
        ctx.font = '500 8px system-ui';
        ctx.fillStyle = 'rgba(255,255,255,0.25)';
        ctx.fillText(def.hotkey, bx + btnW - 5, by + 12);
      });
    }

    // "Next Wave" button (between waves)
    if (betweenWavesRef.current && gameStateRef.current === 'playing' && waveRef.current < TOTAL_WAVES) {
      const nwBtnW = 100;
      const nwBtnH = 28;
      const nwBtnX = w - nwBtnW - 12;
      const nwBtnY = toolbarY - nwBtnH - 8;
      ctx.fillStyle = 'rgba(51,255,102,0.12)';
      ctx.strokeStyle = 'rgba(51,255,102,0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(nwBtnX, nwBtnY, nwBtnW, nwBtnH, 6);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.font = '600 12px system-ui';
      ctx.fillStyle = '#33ff66';
      ctx.fillText('Next Wave', nwBtnX + nwBtnW / 2, nwBtnY + 18);
    }

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getDimensions, getCellSize, getGridOrigin, getEnemyPos]);

  // End game
  const endGame = useCallback((won: boolean) => {
    const state = won ? 'won' : 'lost';
    gameStateRef.current = state;
    setGameState(state);
    const finalScore = waveRef.current * 100 + goldRef.current + livesRef.current * 50;
    scoreRef.current = finalScore;
    setScore(finalScore);
    updateHighScore(finalScore);
    handleSubmitScore(finalScore);
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
  }, [updateHighScore, handleSubmitScore]);

  // Start next wave
  const startNextWave = useCallback(() => {
    waveRef.current++;
    setWave(waveRef.current);
    if (waveRef.current > TOTAL_WAVES) {
      endGame(true);
      return;
    }

    const waveDefs = getWaveEnemies(waveRef.current);
    const queue: Array<{ type: Enemy['type']; spawnTime: number }> = [];
    let spawnTime = 0;
    waveDefs.forEach(({ type, count }) => {
      for (let i = 0; i < count; i++) {
        queue.push({ type, spawnTime });
        spawnTime += type === 'fast' ? 350 : type === 'boss' ? 1500 : type === 'healer' ? 800 : 600;
      }
    });
    waveEnemiesQueue.current = queue;
    waveStartTimeRef.current = performance.now();
    waveActiveRef.current = true;
    betweenWavesRef.current = false;
    setBetweenWaves(false);
  }, [endGame]);

  // Game loop
  const gameLoop = useCallback((timestamp: number) => {
    if (gameStateRef.current !== 'playing') return;

    const dt = lastTimeRef.current === 0 ? 16 : timestamp - lastTimeRef.current;
    lastTimeRef.current = timestamp;
    const cappedDt = Math.min(dt, 33);
    const factor = cappedDt / 16;
    const cell = getCellSize();
    const origin = getGridOrigin();

    // Between waves timer
    if (betweenWavesRef.current) {
      betweenWaveTimerRef.current -= cappedDt;
      if (betweenWaveTimerRef.current <= 0) {
        startNextWave();
      }
      render(timestamp);
      rafRef.current = requestAnimationFrame(gameLoop);
      return;
    }

    // Spawn enemies from queue
    const waveElapsed = timestamp - waveStartTimeRef.current;
    while (waveEnemiesQueue.current.length > 0 && waveEnemiesQueue.current[0].spawnTime <= waveElapsed) {
      const { type } = waveEnemiesQueue.current.shift()!;
      enemiesRef.current.push(createEnemy(type, waveRef.current, idCounterRef.current++));
    }

    // Move enemies
    enemiesRef.current = enemiesRef.current.filter((enemy) => {
      // Death animation
      if (enemy.dead) {
        enemy.deathTimer -= 0.06 * factor;
        if (enemy.deathTimer <= 0) return false;
        return true;
      }

      const speedMult = enemy.slowTimer > 0 ? 0.5 : 1;
      enemy.slowTimer = Math.max(0, enemy.slowTimer - cappedDt);
      const moveSpeed = enemy.speed * speedMult * 0.02 * factor;
      enemy.progress += moveSpeed;

      while (enemy.progress >= 1 && enemy.pathIndex < PATH.length - 1) {
        enemy.progress -= 1;
        enemy.pathIndex++;
      }

      // Healer logic: heal nearby enemies
      if (enemy.type === 'healer' && !enemy.dead) {
        enemy.healCooldown -= cappedDt;
        if (enemy.healCooldown <= 0) {
          enemy.healCooldown = 1500; // heal every 1.5s
          const pos = getEnemyPos(enemy);
          enemiesRef.current.forEach((other) => {
            if (other.id === enemy.id || other.dead) return;
            const otherPos = getEnemyPos(other);
            const dist = Math.sqrt((pos.x - otherPos.x) ** 2 + (pos.y - otherPos.y) ** 2);
            if (dist < cell * 2 && other.hp < other.maxHp) {
              const healAmt = Math.ceil(other.maxHp * 0.1);
              other.hp = Math.min(other.maxHp, other.hp + healAmt);
              // Heal particle
              damageNumsRef.current.push({
                id: idCounterRef.current++,
                x: otherPos.x, y: otherPos.y,
                text: `+${healAmt}`,
                color: '#44aaff',
                life: 1,
              });
            }
          });
        }
      }

      // Reached end
      if (enemy.pathIndex >= PATH.length - 1 && enemy.progress >= 1) {
        livesRef.current = Math.max(0, livesRef.current - 1);
        setLives(livesRef.current);
        if (livesRef.current <= 0) {
          endGame(false);
        }
        return false;
      }
      return true;
    });

    // Clear laser beams (recalculate each frame)
    laserBeamsRef.current = [];

    // Tower firing
    towersRef.current.forEach((tower) => {
      const def = TOWERS[tower.type];
      const stats = getTowerStats(tower.type, tower.upgrades);
      const tx = origin.x + (tower.col + 0.5) * cell;
      const ty = origin.y + (tower.row + 0.5) * cell;
      const range = stats.range * cell;

      // Find nearest alive enemy in range
      let nearest: Enemy | null = null;
      let nearestDist = Infinity;
      enemiesRef.current.forEach((enemy) => {
        if (enemy.dead) return;
        const pos = getEnemyPos(enemy);
        const dist = Math.sqrt((pos.x - tx) ** 2 + (pos.y - ty) ** 2);
        if (dist <= range && dist < nearestDist) {
          nearestDist = dist;
          nearest = enemy;
        }
      });

      if (nearest) {
        const pos = getEnemyPos(nearest);
        // Rotate toward target
        tower.angle = Math.atan2(pos.y - ty, pos.x - tx) + Math.PI / 2;
        tower.targetId = nearest.id;

        if (def.continuous) {
          // Laser: continuous beam damage
          if (timestamp - tower.lastFire >= stats.rate) {
            tower.lastFire = timestamp;
            nearest.hp -= stats.damage;
            // Show damage number occasionally
            if (Math.random() < 0.1) {
              damageNumsRef.current.push({
                id: idCounterRef.current++,
                x: pos.x + (Math.random() - 0.5) * 10,
                y: pos.y,
                text: `-${stats.damage.toFixed(1)}`,
                color: '#cc44ff',
                life: 0.8,
              });
            }
          }
          // Add beam visual
          laserBeamsRef.current.push({
            towerId: tower.id,
            targetId: nearest.id,
            damage: stats.damage,
            sx: tx, sy: ty,
            ex: pos.x, ey: pos.y,
          });
        } else {
          // Normal projectile-based tower
          if (timestamp - tower.lastFire >= stats.rate) {
            tower.lastFire = timestamp;
            projectilesRef.current.push({
              id: idCounterRef.current++,
              x: tx, y: ty,
              tx: pos.x, ty: pos.y,
              speed: tower.type === 'arrow' ? 8 : tower.type === 'cannon' ? 5 : 7,
              damage: stats.damage,
              aoe: def.aoe,
              aoRadius: def.aoRadius,
              slow: def.slow,
              towerType: tower.type,
              life: 1,
            });
          }
        }
      } else {
        tower.targetId = null;
      }
    });

    // Move projectiles
    projectilesRef.current = projectilesRef.current.filter((proj) => {
      const dx = proj.tx - proj.x;
      const dy = proj.ty - proj.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < proj.speed * factor) {
        // Hit
        if (proj.aoe) {
          // AOE damage
          enemiesRef.current.forEach((enemy) => {
            if (enemy.dead) return;
            const pos = getEnemyPos(enemy);
            const d = Math.sqrt((pos.x - proj.tx) ** 2 + (pos.y - proj.ty) ** 2);
            if (d < cell * proj.aoRadius * 1.2) {
              enemy.hp -= proj.damage;
              damageNumsRef.current.push({
                id: idCounterRef.current++,
                x: pos.x, y: pos.y,
                text: `-${proj.damage.toFixed(0)}`,
                color: COLORS.cannon,
                life: 1,
              });
            }
          });
          // AOE explosion particles
          for (let i = 0; i < 8; i++) {
            const angle = (Math.PI * 2 / 8) * i;
            particlesRef.current.push({
              x: proj.tx, y: proj.ty,
              vx: Math.cos(angle) * 2, vy: Math.sin(angle) * 2,
              life: 1, color: '#ff8833', size: 3,
            });
          }
        } else if (proj.slow > 0) {
          // Ice: slow effect in area
          enemiesRef.current.forEach((enemy) => {
            if (enemy.dead) return;
            const pos = getEnemyPos(enemy);
            const d = Math.sqrt((pos.x - proj.tx) ** 2 + (pos.y - proj.ty) ** 2);
            if (d < cell * 1.0) {
              enemy.slowTimer = 2000;
            }
          });
          // Frost particles
          for (let i = 0; i < 5; i++) {
            particlesRef.current.push({
              x: proj.tx + (Math.random() - 0.5) * 15,
              y: proj.ty + (Math.random() - 0.5) * 15,
              vx: (Math.random() - 0.5) * 1, vy: -Math.random() * 1.5,
              life: 1, color: '#88ddff', size: 2,
            });
          }
        } else {
          // Single target arrow
          let closest: Enemy | null = null;
          let closestDist = Infinity;
          enemiesRef.current.forEach((enemy) => {
            if (enemy.dead) return;
            const pos = getEnemyPos(enemy);
            const d = Math.sqrt((pos.x - proj.tx) ** 2 + (pos.y - proj.ty) ** 2);
            if (d < cell * 0.8 && d < closestDist) {
              closestDist = d;
              closest = enemy;
            }
          });
          if (closest) {
            (closest as Enemy).hp -= proj.damage;
            const pos = getEnemyPos(closest);
            damageNumsRef.current.push({
              id: idCounterRef.current++,
              x: pos.x, y: pos.y,
              text: `-${proj.damage.toFixed(0)}`,
              color: COLORS.arrow,
              life: 1,
            });
          }
        }
        return false;
      }
      proj.x += (dx / dist) * proj.speed * factor;
      proj.y += (dy / dist) * proj.speed * factor;
      return true;
    });

    // Remove dead enemies + award gold (trigger death animation)
    enemiesRef.current.forEach((enemy) => {
      if (enemy.hp <= 0 && !enemy.dead) {
        enemy.dead = true;
        enemy.deathTimer = 1;
        goldRef.current += enemy.gold;
        setGold(goldRef.current);
        // Death particles
        const pos = getEnemyPos(enemy);
        for (let i = 0; i < 6; i++) {
          particlesRef.current.push({
            x: pos.x, y: pos.y,
            vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 3,
            life: 1, color: enemy.type === 'healer' ? '#4488ff' : '#ffcc00', size: 2.5,
          });
        }
      }
    });

    // Update particles
    particlesRef.current = particlesRef.current.filter((p) => {
      p.x += p.vx * factor;
      p.y += p.vy * factor;
      p.life -= 0.04 * factor;
      return p.life > 0;
    });

    // Update damage numbers
    damageNumsRef.current = damageNumsRef.current.filter((dn) => {
      dn.life -= 0.04 * factor;
      return dn.life > 0;
    });

    // Check if wave is complete (all enemies dead or gone, no more spawns)
    const aliveEnemies = enemiesRef.current.filter(e => !e.dead);
    if (waveActiveRef.current && waveEnemiesQueue.current.length === 0 && aliveEnemies.length === 0) {
      waveActiveRef.current = false;
      betweenWavesRef.current = true;
      betweenWaveTimerRef.current = AUTO_WAVE_DELAY;
      setBetweenWaves(true);
      // Wave completion bonus
      scoreRef.current += waveRef.current * 10;
      setScore(scoreRef.current);
    }

    render(timestamp);
    rafRef.current = requestAnimationFrame(gameLoop);
  }, [getCellSize, getGridOrigin, getEnemyPos, render, startNextWave, endGame]);

  // Place tower
  const placeTower = useCallback((col: number, row: number) => {
    if (gameStateRef.current !== 'playing') return;
    if (!selectedTowerRef.current) return;
    const key = `${col},${row}`;
    if (!VALID_PLACEMENT.has(key) || towerOccupied.current.has(key)) return;
    const def = TOWERS[selectedTowerRef.current];
    if (goldRef.current < def.cost) return;

    goldRef.current -= def.cost;
    setGold(goldRef.current);
    towerOccupied.current.add(key);
    towersRef.current.push({
      id: idCounterRef.current++,
      type: selectedTowerRef.current,
      col,
      row,
      lastFire: 0,
      angle: -Math.PI / 2,
      upgrades: 0,
      targetId: null,
    });
  }, []);

  // Upgrade tower
  const upgradeTower = useCallback((tower: PlacedTower) => {
    if (tower.upgrades >= MAX_UPGRADES) return;
    const cost = getUpgradeCost(tower.type);
    if (goldRef.current < cost) return;
    goldRef.current -= cost;
    setGold(goldRef.current);
    tower.upgrades++;
    setSelectedPlacedTower({ ...tower });
  }, []);

  // Sell tower
  const sellTower = useCallback((tower: PlacedTower) => {
    const def = TOWERS[tower.type];
    const refund = Math.floor(def.cost * SELL_REFUND * (1 + tower.upgrades * 0.75));
    goldRef.current += refund;
    setGold(goldRef.current);
    towersRef.current = towersRef.current.filter(t => t.id !== tower.id);
    towerOccupied.current.delete(`${tower.col},${tower.row}`);
    setSelectedPlacedTower(null);
  }, []);

  // Handle click
  const handleClick = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    if (gameStateRef.current !== 'playing') return;

    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;

    let clientX: number, clientY: number;
    if ('touches' in e) {
      if (e.touches.length === 0) return;
      clientX = e.touches[0].clientX;
      clientY = e.touches[0].clientY;
    } else {
      clientX = e.clientX;
      clientY = e.clientY;
    }

    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const cell = getCellSize();
    const origin = getGridOrigin();
    const { w, h } = getDimensions();
    const toolbarH = 52;
    const toolbarY = h - toolbarH;

    // Check "Next Wave" button
    if (betweenWavesRef.current && waveRef.current < TOTAL_WAVES) {
      const nwBtnW = 100;
      const nwBtnH = 28;
      const nwBtnX = w - nwBtnW - 12;
      const nwBtnY = toolbarY - nwBtnH - 8;
      if (x >= nwBtnX && x <= nwBtnX + nwBtnW && y >= nwBtnY && y <= nwBtnY + nwBtnH) {
        startNextWave();
        return;
      }
    }

    // Check toolbar clicks
    if (y >= toolbarY) {
      const selTower = selectedPlacedTowerRef.current;
      if (selTower) {
        // Upgrade/sell buttons
        const canUpgrade = selTower.upgrades < MAX_UPGRADES;
        if (canUpgrade) {
          const ubx = w / 2 - 50;
          if (x >= ubx && x <= ubx + 80 && y >= toolbarY + 8 && y <= toolbarY + 40) {
            upgradeTower(selTower);
            return;
          }
        }
        const sbx = w / 2 + (canUpgrade ? 40 : -35);
        if (x >= sbx && x <= sbx + 70 && y >= toolbarY + 8 && y <= toolbarY + 40) {
          sellTower(selTower);
          return;
        }
      } else {
        // Tower type selection buttons
        const types: TowerType[] = ['arrow', 'cannon', 'ice', 'laser'];
        const btnW = 72;
        const btnH = 38;
        const gap = 8;
        const totalW = types.length * btnW + (types.length - 1) * gap;
        const btnStartX = (w - totalW) / 2;
        for (let i = 0; i < types.length; i++) {
          const bx = btnStartX + i * (btnW + gap);
          const by = toolbarY + (toolbarH - btnH) / 2;
          if (x >= bx && x <= bx + btnW && y >= by && y <= by + btnH) {
            setSelectedTower(types[i]);
            setSelectedPlacedTower(null);
            return;
          }
        }
      }
      return;
    }

    // Check grid click
    const col = Math.floor((x - origin.x) / cell);
    const row = Math.floor((y - origin.y) / cell);
    if (col >= 0 && col < GRID_COLS && row >= 0 && row < GRID_ROWS) {
      // Check if clicking an existing tower
      const existingTower = towersRef.current.find(t => t.col === col && t.row === row);
      if (existingTower) {
        setSelectedPlacedTower(existingTower);
        setSelectedTower(null);
        return;
      }

      // Place new tower
      if (selectedTowerRef.current) {
        placeTower(col, row);
        // Deselect placed tower panel if open
        setSelectedPlacedTower(null);
      } else {
        // Clicking empty cell with nothing selected -> deselect
        setSelectedPlacedTower(null);
      }
    } else {
      // Click outside grid -> deselect
      setSelectedPlacedTower(null);
    }
  }, [getCellSize, getGridOrigin, getDimensions, placeTower, upgradeTower, sellTower, startNextWave]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const cell = getCellSize();
    const origin = getGridOrigin();
    const col = Math.floor((x - origin.x) / cell);
    const row = Math.floor((y - origin.y) / cell);
    if (col >= 0 && col < GRID_COLS && row >= 0 && row < GRID_ROWS) {
      mouseGridRef.current = { col, row };
      setHoveredCell(`${col},${row}`);
    } else {
      mouseGridRef.current = null;
      setHoveredCell(null);
    }
  }, [getCellSize, getGridOrigin]);

  const startGame = useCallback(() => {
    towersRef.current = [];
    enemiesRef.current = [];
    projectilesRef.current = [];
    laserBeamsRef.current = [];
    damageNumsRef.current = [];
    particlesRef.current = [];
    goldRef.current = START_GOLD;
    livesRef.current = START_LIVES;
    waveRef.current = 0;
    scoreRef.current = 0;
    waveEnemiesQueue.current = [];
    waveActiveRef.current = false;
    betweenWavesRef.current = true;
    betweenWaveTimerRef.current = 2000;
    lastTimeRef.current = 0;
    towerOccupied.current = new Set();

    setGold(START_GOLD);
    setLives(START_LIVES);
    setWave(0);
    setScore(0);
    setSelectedTower('arrow');
    setSelectedPlacedTower(null);
    setBetweenWaves(true);
    gameStateRef.current = 'playing';
    setGameState('playing');
    startSessionAsync();
    rafRef.current = requestAnimationFrame(gameLoop);
  }, [startSessionAsync, gameLoop]);

  useEffect(() => {
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, []);

  useEffect(() => {
    if (gameState === 'idle' || gameState === 'playing') render();
  }, [gameState, render, hoveredCell, selectedTower, selectedPlacedTower, betweenWaves]);

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      onMouseMove={handleMouseMove}
      onTouchStart={(e) => { e.preventDefault(); handleClick(e); }}
      style={{
        position: 'relative', width: '100%', maxWidth: '100%',
        height: '70vh', maxHeight: '700px', margin: '0 auto',
        overflow: 'hidden', borderRadius: '12px', cursor: 'pointer',
        userSelect: 'none', WebkitUserSelect: 'none', touchAction: 'none', background: '#0a0a1a',
      }}
    >
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />

      {gameState === 'idle' && (
        <div style={{
          position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', zIndex: 30, background: 'rgba(10,10,26,0.95)',
        }}>
          <div style={{
            fontSize: '32px', fontWeight: 800, color: '#33ff66', fontFamily: 'system-ui',
            textShadow: '0 0 20px rgba(51,255,102,0.5)', letterSpacing: '2px', marginBottom: '4px',
          }}>TOWER DEFENSE</div>
          <div style={{ fontSize: '14px', color: 'rgba(255,255,255,0.5)', fontFamily: 'system-ui', marginBottom: '20px' }}>{userName}</div>
          <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.4)', fontFamily: 'system-ui', textAlign: 'center', lineHeight: '2', marginBottom: '20px' }}>
            Place towers adjacent to the path to stop enemies<br />
            <span style={{ color: COLORS.arrow }}>Arrow ($40) - Fast, single target [1]</span><br />
            <span style={{ color: COLORS.cannon }}>Cannon ($80) - Slow, area damage [2]</span><br />
            <span style={{ color: COLORS.ice }}>Ice ($60) - Slows enemies [3]</span><br />
            <span style={{ color: COLORS.laser }}>Laser ($120) - Continuous beam [4]</span><br />
            <span style={{ color: 'rgba(255,255,255,0.3)' }}>Click tower to upgrade/sell | ESC to deselect</span><br />
            Survive {TOTAL_WAVES} waves!
          </div>
          <button
            onClick={(e) => { e.stopPropagation(); startGame(); }}
            style={{
              fontSize: '18px', color: '#fff', fontFamily: 'system-ui', fontWeight: 700,
              background: 'rgba(51,255,102,0.15)', padding: '12px 32px',
              borderRadius: '12px', border: '1px solid rgba(51,255,102,0.4)',
              cursor: 'pointer',
            }}
          >Start Game</button>
          {highScore > 0 && (
            <div style={{ marginTop: '16px', fontSize: '14px', color: 'rgba(51,255,102,0.6)', fontFamily: 'system-ui' }}>Best: {highScore}</div>
          )}
        </div>
      )}

      {(gameState === 'won' || gameState === 'lost') && (
        <div style={{
          position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', zIndex: 30, background: 'rgba(10,10,26,0.95)',
        }}>
          <div style={{
            fontSize: '28px', fontWeight: 800,
            color: gameState === 'won' ? '#33ff66' : '#ff3366',
            fontFamily: 'system-ui', marginBottom: '8px',
          }}>
            {gameState === 'won' ? 'VICTORY!' : 'DEFEATED'}
          </div>
          <div style={{ fontSize: '14px', color: 'rgba(255,255,255,0.5)', fontFamily: 'system-ui', marginBottom: '8px' }}>
            Waves: {wave}/{TOTAL_WAVES} | Lives: {lives} | Gold: {gold}
          </div>
          <div style={{
            fontSize: '48px', fontWeight: 800, color: '#33ff66', fontFamily: 'system-ui',
            textShadow: '0 0 16px rgba(51,255,102,0.5)', marginBottom: '8px',
          }}>{score}</div>
          <div style={{ fontSize: '14px', color: 'rgba(255,255,255,0.4)', fontFamily: 'system-ui', marginBottom: '24px' }}>
            Best: {Math.max(score, highScore)}
          </div>
          <button
            onClick={(e) => { e.stopPropagation(); startGame(); }}
            style={{
              fontSize: '18px', color: '#33ff66', fontFamily: 'system-ui', fontWeight: 700,
              background: 'rgba(51,255,102,0.1)', padding: '12px 32px',
              borderRadius: '12px', border: '1px solid rgba(51,255,102,0.3)',
              cursor: 'pointer',
            }}
          >Play Again</button>
        </div>
      )}
    </div>
  );
}
