import { textFingerprint } from '../models/ChatSession.js';
/**
 * RelationshipService Class
 * Implements Psychological Appraisal + Dual-Timescale Emotional Inertia & Stage Hysteresis:
 * 1. Subtext Intent Appraisal: Distinguishes friendly sparring/training ('spar_or_play'),
 *    lovers' quarrels ('lovers_quarrel'), and heartfelt reconciliation ('rupture_repair') from real malice.
 * 2. Rupture-and-Repair Catharsis: Making up after high conflict strain converts resolved tension
 *    into deeper Trust and Affinity ('Tender / Reconciled') rather than resetting to neutral.
 * 3. Stage Hysteresis: Prevents established Lovers or Close Friends from being demoted to lower stages
 *    during temporary arguments unless sustained strain or betrayal occurs.
 */
// Persona receptivity profiles:
// pacing:
// - 'slow_burn' (Mưa dầm thấm lâu): Affinity bị khóa theo Trust. Hành động cơ bản chỉ tích lũy Trust trước.
// - 'guarded' (Lạnh lùng / Khó gần): Tăng cực chậm ở đầu, đòi hỏi Trust rất cao mới mở lòng.
// - 'spark_prone' (Dễ trúng tiếng sét ái tình): Tử tế cơ bản vẫn không ăn thua, nhưng nếu chạm đúng khoảnh khắc cao trào (high_stakes) sẽ bùng nổ cảm xúc.
export const PERSONA_RECEPTIVITY = {
  // Kana: Mưa dầm thấm lâu điển hình — ngoài miệng sắc sảo, cần sự đồng hành và tin tưởng bền bỉ mới dám yêu
  '1766394139616': {
    pacing: 'slow_burn',
    flatteryMultiplier: 0.4,
    actionMultiplier: 1.2,
    earlyStageArmor: 0.85,
    deepIntimacyArmor: 0.6,
    minTrustForCrush: 50,      // Phải tích lũy đủ Trust >= 50 qua thời gian mới lên được Crush
    maxAffinityLeadOverTrust: 12 // Affinity không bao giờ vượt quá Trust + 12 điểm
  },
  // Gojo: Dễ thân lúc đầu (bạn bè), nhưng cực kỳ khó chạm tới trái tim thật (cần thời gian + biến cố lớn)
  '1766160797313': {
    pacing: 'guarded',
    flatteryMultiplier: 0.25,
    actionMultiplier: 0.9,
    earlyStageArmor: 1.3,
    deepIntimacyArmor: 0.35,
    minTrustForCrush: 60,      // Đòi hỏi sự tin tưởng tuyệt đối mới mở lòng yêu
    maxAffinityLeadOverTrust: 15
  },
  // Mẫu nhân vật "Tiếng sét ái tình" (có thể gán ID nhân vật lãng mạn vào đây)
  spark_archetype: {
    pacing: 'spark_prone',
    flatteryMultiplier: 0.6,
    actionMultiplier: 1.15,
    earlyStageArmor: 1.0,
    deepIntimacyArmor: 0.8,
    minTrustForCrush: 25,      // Có thể rung động (Crush) ngay cả khi Trust còn thấp
    maxAffinityLeadOverTrust: 35 // Cho phép Affinity vượt xa Trust khi trúng "tiếng sét ái tình"
  },
  default: {
    pacing: 'slow_burn',
    flatteryMultiplier: 0.5,
    actionMultiplier: 1.0,
    earlyStageArmor: 0.9,
    deepIntimacyArmor: 0.7,
    minTrustForCrush: 45,
    maxAffinityLeadOverTrust: 15
  }
};

const EFFORT_RANK = { none: 0, low: 1, meaningful: 2, milestone: 3 };

export const STAGE_GATES = [
  { name: 'Stranger / Neutral',        min: 0,  max: 14, ceilingCap: 14, breakthroughEffort: 'low',        requireMilestoneIntent: false, minTrust: 0  },
  { name: 'Acquaintance / Comrade',    min: 15, max: 39, ceilingCap: 39, breakthroughEffort: 'low',        requireMilestoneIntent: false, minTrust: 12 },
  { name: 'Close Friend / Confidant',  min: 40, max: 59, ceilingCap: 58, breakthroughEffort: 'meaningful', requireMilestoneIntent: false, minTrust: 30 },
  { name: 'Crush / Infatuated',        min: 60, max: 74, ceilingCap: 73, breakthroughEffort: 'milestone',  requireMilestoneIntent: true,  minTrust: 50 },
  { name: 'Deep Love / Devoted',       min: 75, max: 89, ceilingCap: 88, breakthroughEffort: 'milestone',  requireMilestoneIntent: true,  minTrust: 70 },
  { name: 'Obsessed / Possessive',     min: 90, max: 100, ceilingCap: 100, breakthroughEffort: 'milestone', requireMilestoneIntent: true,  minTrust: 80 }
];

export function isPassiveOrMaintenanceTurn(relState = {}, userMessageText = '') {
  const effort = relState.userEffort || 'low';
  const intent = relState.intent || 'stage_maintenance';
  const userText = String(userMessageText || '').trim();
  const wordCount = userText.split(/\s+/).filter(Boolean).length;
  const hasAsteriskAction = /\*[^*]+\*/.test(userText);

  if (intent === 'stage_maintenance' || effort === 'none') return true;
  if (wordCount <= 4 && !hasAsteriskAction && effort !== 'milestone') return true;
  return false;
}

/**
 * Deterministic Multi-Factor Evaluation:
 * Returns { affinityDelta, trustBonus, sparkTriggered } so basic actions can build Trust over time ("Mưa dầm thấm lâu")
 * when Affinity is capped by time/stage limits.
 */
export function computeContextualProgression({
  characterId = '',
  currentAffinity = 0,
  currentTrust,
  relState = {},
  userMessageText = ''
}) {
  let rawDelta = Number(relState.affinityDelta) || 0;
  if (rawDelta <= 0) {
    return { affinityDelta: rawDelta, trustBonus: 0, sparkTriggered: false };
  }

  const effectiveTrust = (currentTrust !== undefined && currentTrust !== null)
    ? Number(currentTrust)
    : currentAffinity;

  const profile = PERSONA_RECEPTIVITY[characterId] || PERSONA_RECEPTIVITY.default;
  const effort = relState.userEffort || 'low';
  const stakes = relState.contextStakes || 'mundane';
  const intent = relState.intent || 'stage_maintenance';

  // 1. User-Agency & Passive Turn Guard
  if (isPassiveOrMaintenanceTurn(relState, userMessageText)) {
    return { affinityDelta: 0, trustBonus: 0, sparkTriggered: false };
  }

  // 2. BASIC ACTION SATURATION (Chống cày điểm bằng hành động tử tế cơ bản):
  // Khi đã là Bạn thân (Affinity >= 45), những hành động đời thường (mundane) hoặc lời nói xã giao (low)
  // KHÔNG làm tăng tình yêu (Affinity = 0), mà chỉ bồi đắp niềm tin (Trust +1) -> Đúng chất "Mưa dầm thấm lâu"!
  if (currentAffinity >= 45 && stakes === 'mundane' && effort !== 'milestone') {
    return {
      affinityDelta: 0,
      trustBonus: effort === 'meaningful' ? 1 : 0,
      sparkTriggered: false
    };
  }

  // 3. CƠ CHẾ "TIẾNG SÉT ÁI TÌNH" (Coup de Foudre / Rare Spark):
  // Chỉ kích hoạt khi: Đang ở giai đoạn đầu (< 55), nhưng User tạo ra một khoảnh khắc Đột phá (milestone)
  // trong bối cảnh Cao trào (high_stakes).
  const isLoveAtFirstSightSpark =
    currentAffinity < 55 &&
    effort === 'milestone' &&
    stakes === 'high_stakes' &&
    (intent === 'milestone_breakthrough' || intent === 'rupture_repair' || intent === 'affection_or_support');

  if (isLoveAtFirstSightSpark) {
    if (profile.pacing === 'spark_prone') {
      // Nhân vật dễ trúng tiếng sét ái tình: Bùng nổ rung động (+8), nhảy thẳng vào vùng chớm Crush
      return { affinityDelta: 8, trustBonus: 2, sparkTriggered: true };
    }
    if (profile.pacing === 'slow_burn') {
      // Nhân vật mưa dầm thấm lâu: Bị chấn động tâm lý (+4 Affinity, +4 Trust), ấn tượng sâu sắc nhưng chưa yêu ngay
      return { affinityDelta: 4, trustBonus: 4, sparkTriggered: true };
    }
    // Nhân vật lạnh lùng / phòng thủ cao (guarded): Chỉ mở khóa sự chú ý (+2 Affinity, +3 Trust)
    return { affinityDelta: 2, trustBonus: 3, sparkTriggered: false };
  }

  // 4. Effort Base Cap cho các lượt tương tác bình thường
  const effortCaps = { none: 0, low: 1.0, meaningful: 2.2, milestone: 4.0 };
  rawDelta = Math.min(rawDelta, effortCaps[effort] ?? 1.0);

  // 5. Context Stakes Multiplier
  const stakesMultiplier = stakes === 'high_stakes' ? 1.35 : stakes === 'shared_moment' ? 1.0 : 0.5;

  // 6. Persona Armor Multiplier
  const stageArmor = currentAffinity >= 45 ? profile.deepIntimacyArmor : profile.earlyStageArmor;
  const actionTypeMult = effort === 'low' ? profile.flatteryMultiplier : profile.actionMultiplier;

  // 7. Crush Resonance Boost (rung động bên trong vùng Crush 60-73)
  const inCrushBand = currentAffinity >= 60 && currentAffinity <= 73;
  const crushResonance = (inCrushBand && (effort === 'meaningful' || effort === 'milestone')) ? 1.2 : 1.0;

  let scaledDelta = rawDelta * stakesMultiplier * stageArmor * actionTypeMult * crushResonance;
  let roundedDelta = Math.round(scaledDelta);
  if (roundedDelta === 0) {
    if (effort === 'milestone') {
      roundedDelta = 1;
    } else if (effort === 'meaningful' && stakes !== 'mundane') {
      roundedDelta = 1;
    } else if (effort === 'low' && currentAffinity < 60 && stakes !== 'mundane') {
      roundedDelta = 1;
    }
  }

  let trustBonus = 0;

  // 8. RÀNG BUỘC "MƯA DẦM THẤM LÂU" (Trust-Gated Affinity):
  // Affinity không được phép bỏ xa Trust quá mức cho phép của từng tính cách.
  // Nếu Affinity chạm trần của Trust, điểm dư sẽ chuyển thành Trust Bonus (bồi đắp niềm tin trước!).
  const maxAllowedByTrust = effectiveTrust + (profile.maxAffinityLeadOverTrust ?? 15);
  if (currentAffinity + roundedDelta > maxAllowedByTrust) {
    const allowedAff = Math.max(0, maxAllowedByTrust - currentAffinity);
    if (roundedDelta > allowedAff) {
      trustBonus = 1;
    }
    roundedDelta = allowedAff;
    if (roundedDelta === 0) {
      return { affinityDelta: 0, trustBonus, sparkTriggered: false };
    }
  }

  // 9. Stage Equilibrium & Hard Ceiling Gate (Kiểm tra cả Effort, Intent VÀ MinTrust để qua màn)
  const currentGate = STAGE_GATES.find(g => currentAffinity >= g.min && currentAffinity <= g.max);
  if (currentGate) {
    if (currentAffinity >= 60 && effort === 'low') {
      return { affinityDelta: 0, trustBonus: 0, sparkTriggered: false };
    }

    const projected = currentAffinity + roundedDelta;
    const requiredTrustForNextStage =
      currentGate.name === 'Close Friend / Confidant'
        ? Math.max(currentGate.minTrust, profile.minTrustForCrush ?? 50)
        : currentGate.minTrust;

    const meetsEffort = (EFFORT_RANK[effort] ?? 0) >= (EFFORT_RANK[currentGate.breakthroughEffort] ?? 1);
    const meetsIntent = !currentGate.requireMilestoneIntent || intent === 'milestone_breakthrough';
    const meetsTrust = effectiveTrust >= requiredTrustForNextStage;
    const isBreakthrough = meetsEffort && meetsIntent && meetsTrust;

    if (projected > currentGate.ceilingCap) {
      if (!isBreakthrough) {
        // Nếu bị chặn lại ở cổng (ví dụ: ở 58 Close Friend vì chưa đủ Trust = 50 để lên Crush),
        // khóa Affinity ở 58 nhưng cộng +1 Trust để "mưa dầm thấm lâu" dần dần mở cổng!
        const clampedAff = Math.max(0, currentGate.ceilingCap - currentAffinity);
        return {
          affinityDelta: clampedAff,
          trustBonus: !meetsTrust ? 1 : trustBonus,
          sparkTriggered: false
        };
      }
      const targetMax = Math.min(100, currentGate.max + 1);
      const minToCrossStage = targetMax - currentAffinity;
      if (roundedDelta < minToCrossStage) {
        return { affinityDelta: minToCrossStage, trustBonus: 1, sparkTriggered: false };
      }
    }
  }

  return { affinityDelta: roundedDelta, trustBonus, sparkTriggered: false };
}

export class RelationshipService {
  // Production scoring uses a validated appraisal created BEFORE response generation.
  evaluateAppraisal({ userText = '', session = {}, character = {}, appraisal = null }) {
    const current = {
      affinity: Number(session.affinity ?? 0), trust: Number(session.trust ?? 0),
      strain: Number(session.strain ?? 0), relationshipStage: session.relationshipStage || 'Stranger / Neutral',
      relationshipMood: session.relationshipMood || 'Calm'
    };
    if (!appraisal) return current;
    const repeated = (session.narrativeState?.recentActions || []).includes(textFingerprint(userText));
    const passive = repeated || isPassiveOrMaintenanceTurn(appraisal, userText);
    const progression = computeContextualProgression({
      characterId: character.id, currentAffinity: current.affinity, currentTrust: current.trust,
      relState: appraisal, userMessageText: userText
    });
    const clamp = (n,min,max) => Math.max(min,Math.min(max,Math.round(n)));
    let delta = passive ? Math.min(0,appraisal.affinityDelta) : progression.affinityDelta;
    // Repair restores safety; conflict is not a shortcut to romance.
    if (appraisal.intent === 'rupture_repair') delta = Math.min(0,delta);
    const trustDelta = passive ? Math.min(0,appraisal.trustDelta) : clamp(appraisal.trustDelta + progression.trustBonus,-8,6);
    current.affinity = clamp(current.affinity + delta,-100,100);
    current.trust = clamp(current.trust + trustDelta,-100,100);
    current.strain = clamp(current.strain + appraisal.strainDelta,0,100);
    current.relationshipMood = appraisal.mood;
    current.relationshipStage = this.resolveStage({
      affinity:current.affinity,trust:current.trust,strain:current.strain,
      mood:appraisal.mood,character,currentStage:session.relationshipStage
    });
    return current;
  }

  /**
   * Infer whether a character's persona leans timid/vulnerable/submissive vs proud/dominant
   */
  detectPersonaVulnerability(character = {}) {
    const text = `${character.personality || ''} ${character.speaking_style || character.speakingStyle || ''} ${character.tagline || ''}`.toLowerCase();
    const submissiveSignals = /\b(timid|shy|submissive|meek|obedient|fragile|insecure|anxious|cowardly|servant|dependent|helpless|vulnerable)\b/i;
    const dominantSignals = /\b(strongest|arrogant|confident|dominant|cold|ruthless|stoic|unyielding|detective|special grade)\b/i;
    if (submissiveSignals.test(text) && !dominantSignals.test(text)) return 'vulnerable';
    return 'resilient';
  }

  /**
   * Resolve the human-readable Relationship Stage with Hysteresis (Anti-Demotion Buffer)
   * so temporary arguments don't demote Lovers to Crush or Friends to Strangers.
   */
  resolveStage(optionsOrAffinity = {}, characterIfPositional = {}) {
    let affinity = 0;
    let trust = 0;
    let strain = 0;
    let mood = 'Calm';
    let character = {};
    let currentStage = '';

    if (typeof optionsOrAffinity === 'number') {
      affinity = optionsOrAffinity;
      trust = optionsOrAffinity;
      character = characterIfPositional || {};
    } else if (optionsOrAffinity && typeof optionsOrAffinity === 'object') {
      affinity = optionsOrAffinity.affinity ?? 0;
      trust = optionsOrAffinity.trust ?? affinity;
      strain = optionsOrAffinity.strain ?? 0;
      mood = optionsOrAffinity.mood || 'Calm';
      character = optionsOrAffinity.character || {};
      currentStage = optionsOrAffinity.currentStage || '';
    }

    const personaType = this.detectPersonaVulnerability(character);
    const lowerStage = String(currentStage || '').toLowerCase();

    if (affinity < 15 && trust <= -25) {
      if (mood === 'Afraid' || lowerStage.includes('scared') || (personaType === 'vulnerable' && trust <= -45)) {
        return 'Scared / Intimidated';
      }
      if (mood === 'Submissive' || lowerStage.includes('submissive') || (personaType === 'vulnerable' && strain >= 40)) {
        return 'Submissive / Dependent';
      }
    }

    // STAGE HYSTERESIS: Once a high relationship milestone is reached, require a significant drop
    // (or extreme strain >= 85) before demoting the relationship stage.
    if (currentStage === 'Obsessed / Possessive' && affinity >= 84 && strain < 85) {
      return 'Obsessed / Possessive';
    }
    if (currentStage === 'Deep Love / Devoted' && affinity >= 64 && affinity < 90 && strain < 85) {
      return 'Deep Love / Devoted';
    }
    if (currentStage === 'Crush / Infatuated' && affinity >= 52 && affinity < 75 && strain < 80) {
      return 'Crush / Infatuated';
    }
    if (currentStage === 'Close Friend / Confidant' && affinity >= 32 && affinity < 60 && strain < 80) {
      return 'Close Friend / Confidant';
    }

    if (affinity <= -75) return personaType === 'vulnerable' && trust < -50 ? 'Scared / Intimidated' : 'Hatred / Nemesis';
    if (affinity <= -40) return 'Hostile / Bitter';
    if (affinity <= -15) return 'Cold / Guarded';
    if (affinity < 15) return 'Stranger / Neutral';
    if (affinity < 40) return 'Acquaintance / Comrade';
    if (affinity < 60) return 'Close Friend / Confidant';
    if (affinity < 75) return 'Crush / Infatuated';
    if (affinity < 90) return 'Deep Love / Devoted';
    return 'Obsessed / Possessive';
  }
}

export const relationshipService = new RelationshipService();
