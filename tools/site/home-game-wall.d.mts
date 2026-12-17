interface GameWallInput {
  inventory: { liveGameCount: number; games: Array<{ appFolder: string; status: string }> };
  catalog: {
    genres: Record<string, string>;
    games: Array<{ appFolder: string; previewSlug: string; url: string; title: string; genre: string }>;
  };
}

export function renderWallFilters(input: GameWallInput): string;
export function renderGameWall(input: GameWallInput): string;
