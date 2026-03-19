import type { ComponentType } from 'react';

export interface GameProps {
  accessToken: string;
  userName: string;
  slug: string;
}

const GAMES: Record<string, { loader: () => Promise<{ default: ComponentType<GameProps> }>; title: string }> = {
  'tower-defense': { loader: () => import('./tower-defense/tower-defense-game').then(m => ({ default: m.TowerDefenseGame as ComponentType<GameProps> })), title: 'Tower Defense' },
  'shadow-chess': { loader: () => import('./shadow-chess/shadow-chess-game').then(m => ({ default: m.ShadowChessGame as ComponentType<GameProps> })), title: 'Shadow Chess' },
  'infection': { loader: () => import('./infection/infection-game').then(m => ({ default: m.InfectionGame as ComponentType<GameProps> })), title: 'Infection' },
  'merge-lab': { loader: () => import('./merge-lab/merge-lab-game').then(m => ({ default: m.MergeLabGame as ComponentType<GameProps> })), title: 'Merge Lab' },
  'portal-maze': { loader: () => import('./portal-maze/portal-maze-game').then(m => ({ default: m.PortalMazeGame as ComponentType<GameProps> })), title: 'Portal Maze' },
};

export function getGame(slug: string) { return GAMES[slug] ?? null; }
export function getAllGames() { return Object.entries(GAMES).map(([slug, g]) => ({ slug, title: g.title })); }
