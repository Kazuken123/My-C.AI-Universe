import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_CHARACTER_KEYS, resolveBuiltinCharacterKey } from './manyShotExemplars.js';
import {
  DynamicLorebookResolver,
  dynamicLorebookResolver,
  resolveStoryLorebook,
  matchesNormalizedText
} from './dynamic-lorebook.js';

export { DynamicLorebookResolver, dynamicLorebookResolver, resolveStoryLorebook };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadLorebookFile(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

// 1. Kana Arima (Oshi no Ko)
const kanaEntries = loadLorebookFile(path.join(__dirname, 'kanaLorebook.json'));

// 2-7. Multi-character Dynamic Lorebooks
const gojoEntries = loadLorebookFile(path.join(__dirname, 'lorebooks', 'gojoLorebook.json'));
const frierenEntries = loadLorebookFile(path.join(__dirname, 'lorebooks', 'frierenLorebook.json'));
const holmesEntries = loadLorebookFile(path.join(__dirname, 'lorebooks', 'holmesLorebook.json'));
const robinEntries = loadLorebookFile(path.join(__dirname, 'lorebooks', 'robinLorebook.json'));
const gokuEntries = loadLorebookFile(path.join(__dirname, 'lorebooks', 'gokuLorebook.json'));
const mathTeacherEntries = loadLorebookFile(path.join(__dirname, 'lorebooks', 'mathTeacherLorebook.json'));

const entriesByKey = {
  kana: kanaEntries,
  gojo: gojoEntries,
  frieren: frierenEntries,
  holmes: holmesEntries,
  robin: robinEntries,
  goku: gokuEntries,
  math_teacher: mathTeacherEntries
};

export const LOREBOOK_REGISTRY = Object.fromEntries(
  Object.entries(BUILTIN_CHARACTER_KEYS).map(([alias, key]) => [alias, entriesByKey[key]])
);

/**
 * Scan incoming user text and recent conversation context for triggered lorebook keywords.
 * Returns a clean markdown prompt block of matching entries, or empty string if no keywords match.
 *
 * @param {string|Object} characterIdentifier - Character name, ID, or object { name, id }
 * @param {string} textToScan - Combined user message and recent turn text
 * @returns {string} Formatted Lorebook markdown block or ''
 */
export function resolveLorebookEntries(characterIdentifier = '', textToScan = '') {
  if (!characterIdentifier || !textToScan) return '';

  const loreEntries = entriesByKey[resolveBuiltinCharacterKey(characterIdentifier)];
  if (!loreEntries || loreEntries.length === 0) return '';

  const lowerText = String(textToScan).toLowerCase();
  const matched = [];

  for (const item of loreEntries) {
    const hitsKeyword = item.keywords.some(kw => matchesNormalizedText(lowerText, kw));

    if (hitsKeyword) {
      matched.push(item.entry);
    }
  }

  if (matched.length === 0) return '';

  return `[ACTIVE UNIVERSE LOREBOOK (KEYWORD-TRIGGERED CONTEXT)]
${matched.map(entry => `- ${entry}`).join('\n')}
Use these universe facts naturally for grounded dialogue and situational nuance when relevant.`;
}

export const getDynamicLorebook = resolveLorebookEntries;
