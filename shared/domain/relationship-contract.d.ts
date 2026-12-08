export interface RelationshipPreset {
  key: string;
  stage: string;
  affinity: number;
  trust: number;
  defaultMood: string;
  label: string;
}

export declare const RELATIONSHIP_PRESETS: RelationshipPreset[];
export declare const RELATIONSHIP_MOODS: string[];
export declare function normalizeRelationshipStage(stage: string): string;
