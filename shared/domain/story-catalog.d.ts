export function sortStoryCatalog<
  T extends { title: string; createdAt: string; updatedAt: string; interactions: number; likes: number }
>(stories: T[], sort: string): T[];
