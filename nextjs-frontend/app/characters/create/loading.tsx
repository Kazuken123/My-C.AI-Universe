import { EditorSkeleton } from '@/components/ui/editor-skeleton';
import { CharacterStudioFrame } from '@/components/characters/studio/character-studio-frame';

export default function StudioLoading() {
  return <CharacterStudioFrame><EditorSkeleton label="Opening character editor" /></CharacterStudioFrame>;
}
