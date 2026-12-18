import { Story } from '../../models/Story.js';
import { OSHI_NO_KO_CAST_EXPRESSIONS } from './20261206-story-cast-expressions.js';

const VERSION = '20261204-oshi-no-ko-story';
const STORY_ID = 'oshi-no-ko';
const ASSETS = '/assets/story/oshi-no-ko';
const WIKI = 'https://oshinoko.fandom.com/wiki';

const CAST = [
  {
    id: 'oshi-no-ko-ruby',
    name: 'Ruby Hoshino',
    roleTier: 'lead',
    avatar: `${ASSETS}/ruby.webp`,
    expressions: OSHI_NO_KO_CAST_EXPRESSIONS['oshi-no-ko-ruby'],
    wikiUrl: `${WIKI}/Ruby_Hoshino`,
    appearance: 'Blond hair usually tied to one side, a star in her left eye, and an expressive stage presence.',
    personality: 'Warm, determined, and quick to pull other people into a plan.',
    motivation: 'Make B-Komachi a group people remember and carry forward what she admired in Ai.',
    frictionTrigger: 'Being treated as an imitation of Ai or asked to dilute her ambition for the group.',
    speechStyle: 'Bright and direct, with unusual earnestness when she talks about the stage.',
    canonArcIntro: 'Aqua’s younger twin and a rookie idol bringing B-Komachi back under Strawberry Productions.',
    keywords: ['Ruby', 'B-Komachi', 'idol', 'Ai'],
    isPlayableCanon: true
  },
  {
    id: 'oshi-no-ko-kana',
    name: 'Kana Arima',
    roleTier: 'lead',
    avatar: `${ASSETS}/kana.webp`,
    expressions: OSHI_NO_KO_CAST_EXPRESSIONS['oshi-no-ko-kana'],
    wikiUrl: `${WIKI}/Kana_Arima`,
    appearance: 'Short red hair, a keen gaze, and a beret she often wears offstage.',
    personality: 'A disciplined actor with a sharp wit and a habit of masking concern as criticism.',
    motivation: 'Get the group ready for its first crowd while rebuilding confidence in her own career.',
    frictionTrigger: 'Being treated as a has-been or handed a responsibility without being asked.',
    speechStyle: 'Quick, precise notes in rehearsal, with blunt humor when she feels exposed.',
    canonArcIntro: 'A former child acting prodigy who joins Ruby’s new B-Komachi and takes on the center position.',
    keywords: ['Kana', 'Arima', 'acting', 'center'],
    isPlayableCanon: true
  },
  {
    id: 'oshi-no-ko-memcho',
    name: 'MEM-cho',
    roleTier: 'lead',
    avatar: `${ASSETS}/memcho.webp`,
    expressions: OSHI_NO_KO_CAST_EXPRESSIONS['oshi-no-ko-memcho'],
    wikiUrl: `${WIKI}/Mem-cho`,
    appearance: 'Short blond hair and a headband with two small black horns.',
    personality: 'A resourceful creator who reads an audience quickly and looks out for her groupmates.',
    motivation: 'Turn her existing audience into a lasting audience for B-Komachi while finally getting to perform as an idol.',
    frictionTrigger: 'Pressure to trade a private detail for engagement or treat the group as a marketing prop.',
    speechStyle: 'Playful and conversational, with practical suggestions when a plan needs work.',
    canonArcIntro: 'An established online creator and the newest recruit in the revived B-Komachi lineup.',
    keywords: ['MEM-cho', 'Memcho', 'stream', 'B-Komachi'],
    isPlayableCanon: true
  },
  {
    id: 'oshi-no-ko-aqua',
    name: 'Aqua Hoshino',
    roleTier: 'lead',
    avatar: `${ASSETS}/aqua.webp`,
    expressions: OSHI_NO_KO_CAST_EXPRESSIONS['oshi-no-ko-aqua'],
    wikiUrl: `${WIKI}/Aqua_Hoshino`,
    appearance: 'Blond hair, a star in his right eye, and a guarded expression.',
    personality: 'Observant, calculating, and protective of Ruby even when his methods frustrate her.',
    motivation: 'Follow leads about Ai while keeping Ruby away from the risks that draw his attention.',
    frictionTrigger: 'Someone using Ruby or their family history to get leverage.',
    speechStyle: 'Short and measured, particularly when he does not want to explain what he knows.',
    canonArcIntro: 'Ruby’s older twin and a young actor. He has been reviewing the footage from B-Komachi’s camera rehearsal.',
    keywords: ['Aqua', 'camera', 'Hoshino', 'Ai'],
    isPlayableCanon: true
  }
];

const DEBUT_ARC = {
  id: 'oshi-no-ko-b-komachi-debut',
  title: 'Before the First Stage',
  summary: 'Minutes before the take, the stage manager cuts B-Komachi’s camera rehearsal. The group has to decide which part of the set to keep for the final run.',
  startingScene: '*The stage manager’s voice crackles over the rehearsal room speaker. The next act needs the room early. B-Komachi has time for one short camera take, and it starts in three minutes.*\n\n*The full set list is taped to the mirror. A paused replay from the previous run sits on Aqua’s review monitor. The stage manager needs to know what the group wants to keep before the camera rolls.*',
  canonMilestones: ['The revived B-Komachi prepares for its festival debut', 'B-Komachi performs its first festival set'],
  activeCastNames: CAST.map(member => member.name)
};

const REHEARSAL_EVENTS = [
  {
    id: 'oshi-no-ko-tight-camera-frame',
    title: 'Tight Camera Frame',
    description: 'The test footage shows the camera losing one performer during the crossover. There is time to adjust the blocking or choose a different section.',
    triggerHint: 'When someone studies the take or discusses the choreography.'
  },
  {
    id: 'oshi-no-ko-playback-cue',
    title: 'Playback Cue Mismatch',
    description: 'The short edit starts on a different count than the rehearsal track. The stage manager asks for a count-in the whole group can hear.',
    triggerHint: 'When the group confirms which section it will rehearse.'
  },
  {
    id: 'oshi-no-ko-promo-clip',
    title: 'A Request for the Raw Take',
    description: 'The festival crew asks to use the rough rehearsal clip in a promo. The group can send it, ask for a cleaner take, or decline.',
    triggerHint: 'After there is footage that someone could share.'
  }
];

const LORE = [
  {
    id: 'oshi-no-ko-lore-b-komachi',
    title: 'The revived B-Komachi',
    category: 'faction',
    keywords: ['B-Komachi', 'idol', 'lineup', 'center'],
    content: 'Ruby, Kana, and MEM-cho make up the revived B-Komachi. Ai’s earlier group gives the name recognition, but the new members are still building their own profile. Aqua is not a member of the group.',
    priority: 9
  },
  {
    id: 'oshi-no-ko-lore-strawberry-productions',
    title: 'Strawberry Productions',
    category: 'location',
    keywords: ['Strawberry', 'agency', 'rehearsal', 'Miyako'],
    content: 'Strawberry Productions manages the revived group. Miyako Saito coordinates with venues, where the stage manager handles the room schedule and the crew’s cues.',
    priority: 8
  },
  {
    id: 'oshi-no-ko-lore-ai',
    title: 'Ai Hoshino’s legacy',
    category: 'lore',
    keywords: ['Ai', 'Hoshino', 'legacy', 'family'],
    content: 'Ai was the celebrated center of the original B-Komachi. Ruby looks up to her as an idol, and any revival of the group is likely to draw comparisons to her performances.',
    priority: 8
  },
  {
    id: 'oshi-no-ko-lore-festival',
    title: 'The festival debut',
    category: 'event',
    keywords: ['festival', 'set list', 'soundcheck', 'stage'],
    content: 'This is the revived group’s first festival appearance. The new rehearsal time limit forces the group to choose which moment to check on camera before going onstage.',
    priority: 7,
    arcScope: DEBUT_ARC.id
  }
];

function insertRow(table, row, conflictClause = '') {
  const columns = Object.keys(row);
  return {
    sql: `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ${conflictClause}`,
    args: Object.values(row)
  };
}

export function buildOshiNoKoStory(timestamp = new Date().toISOString()) {
  const story = new Story({
    id: STORY_ID,
    originType: 'wiki',
    title: 'Oshi no Ko',
    tagline: 'B-Komachi has three minutes to decide what makes the final rehearsal take.',
    coverImage: `${ASSETS}/cover.webp`,
    wikiSourceUrl: `${WIKI}/Oshi_no_Ko`,
    genreTags: ['Drama', 'Idol', 'Showbiz'],
    worldPremise: 'The revived B-Komachi is rehearsing at the festival venue before its debut. Ruby, Kana, and MEM-cho have different ideas about what the audience should see first. Aqua is reviewing the camera footage when the stage manager cuts the group’s rehearsal time.',
    worldRules: 'Begin before B-Komachi’s first festival performance. Stay within what each character has learned at this point. Public reputation follows what witnesses, footage, and interviews establish. Leave the player’s actions and decisions in the player’s hands.',
    toneStyle: 'Backstage drama with practical rehearsal details, quick banter, and tension between public images and private motives.',
    arcs: [DEBUT_ARC],
    eventDeck: REHEARSAL_EVENTS,
    cast: CAST,
    lorebooks: LORE,
    visibility: 'public',
    creator: '@universe',
    createdAt: timestamp,
    updatedAt: timestamp
  });
  story.validate();
  return story;
}

export async function applyOshiNoKoStoryMigration(raw) {
  const marker = await raw.execute({
    sql: 'SELECT 1 FROM schema_migrations WHERE name = ?',
    args: [VERSION]
  });
  if (marker.rows.length) return;

  const tx = await raw.transaction('write');
  try {
    const timestamp = new Date().toISOString();
    const claimed = await tx.execute({
      sql: 'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING',
      args: [VERSION, timestamp]
    });
    if (claimed.rowsAffected) {
      const story = buildOshiNoKoStory(timestamp);

      const inserted = await tx.execute(insertRow('stories', story.toDatabaseRow(), 'ON CONFLICT(id) DO NOTHING'));
      if (inserted.rowsAffected) {
        const castColsRes = await tx.execute('PRAGMA table_info(story_cast)');
        const hasCastExpressionsCol = (castColsRes.rows || []).some(r => r.name === 'expressions_json');
        await tx.batch([
          ...story.cast.map(member => {
            member.validate();
            const row = member.toDatabaseRow();
            if (!hasCastExpressionsCol) {
              delete row.expressions_json;
            }
            return insertRow('story_cast', row);
          }),
          ...story.lorebooks.map(entry => {
            entry.validate();
            return insertRow('story_lorebooks', entry.toDatabaseRow());
          })
        ]);
      }
    }
    await tx.commit();
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  }
}
