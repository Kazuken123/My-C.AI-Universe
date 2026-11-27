// Canonical API vocabulary shared by server and both clients.
/** @type {Array<{key:string, stage:string, affinity:number, trust:number, defaultMood:string, label:string}>} */
export const RELATIONSHIP_PRESETS = [
    ['nemesis', 'Hatred / Nemesis', -85, -80, 'Quarreling / Heated'],
    ['hostile', 'Hostile / Bitter', -45, -40, 'Quarreling / Heated'],
    ['scared', 'Scared / Intimidated', -40, -65, 'Afraid'],
    ['submissive', 'Submissive / Dependent', -20, -30, 'Submissive'],
    ['cold', 'Cold / Guarded', -20, -20, 'Guarded'],
    ['stranger', 'Stranger / Neutral', 0, 0, 'Calm'],
    ['acquaintance', 'Acquaintance / Comrade', 22, 20, 'Calm'],
    ['friend', 'Close Friend / Confidant', 48, 50, 'Warm'],
    ['crush', 'Crush / Infatuated', 65, 55, 'Flustered'],
    ['lover', 'Deep Love / Devoted', 80, 80, 'Warm'],
    ['obsessed', 'Obsessed / Possessive', 95, 80, 'Possessive']
].map(([key, stage, affinity, trust, defaultMood]) => ({
    key: String(key),
    stage: String(stage),
    affinity: Number(affinity),
    trust: Number(trust),
    defaultMood: String(defaultMood),
    label: String(stage)
}));
export const RELATIONSHIP_MOODS = ['Calm', 'Warm', 'Flustered', 'Tender / Reconciled', 'Playful / Competitive', 'Possessive', 'Guarded', 'Quarreling / Heated', 'Hurt / Heartbroken', 'Softening / Reconciling', 'Afraid', 'Submissive', 'Hostile', 'Disappointed', 'Thoughtful', 'Joyful', 'Protective', 'Melancholic', 'Stern'];
const aliases = { Acquaintance: 'Acquaintance / Comrade', Allies: 'Acquaintance / Comrade', Confidant: 'Close Friend / Confidant', 'Admiration / Romance': 'Deep Love / Devoted', 'Rivalry / Tense': 'Cold / Guarded', 'Hostile / Adversary': 'Hostile / Bitter', 'Hostile / Rival': 'Hostile / Bitter' };
/** @param {string} stage */
export function normalizeRelationshipStage(stage) {
    return Object.hasOwn(aliases, stage) ? aliases[stage] : (RELATIONSHIP_PRESETS.some(p => p.stage === stage) ? stage : 'Stranger / Neutral');
}
