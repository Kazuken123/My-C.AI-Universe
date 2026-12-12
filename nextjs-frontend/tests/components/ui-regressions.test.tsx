import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character } from '@/types/character';
import type { ChatMessage } from '@/types/chat';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  searchParamsGet: vi.fn(),
  getCharacters: vi.fn(),
  uploadAvatar: vi.fn(),
  useAuth: vi.fn(),
}));

vi.mock('next/link', () => ({
  default: React.forwardRef<
    HTMLAnchorElement,
    React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }
  >(function MockLink({ href, children, ...rest }, ref) {
    return (
      <a ref={ref} href={href} {...rest}>
        {children}
      </a>
    );
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => ({ get: mocks.searchParamsGet }),
  usePathname: () => '/',
}));

vi.mock('@/lib/api', () => ({
  api: {
    getCharacters: (...args: unknown[]) => mocks.getCharacters(...args),
    uploadAvatar: (...args: unknown[]) => mocks.uploadAvatar(...args),
  },
}));

vi.mock('@/context/auth-context', () => ({
  useAuth: () => mocks.useAuth(),
}));

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => mocks.useAuth(),
}));

vi.mock('@/components/characters/orbit-hero', () => ({
  OrbitHero: () => <section className="orbit-hero universe-hero" data-testid="orbit-hero" />,
}));

vi.mock('@/components/profile/profile-editor', () => ({
  ProfileEditor: () => <div data-testid="profile-editor" />,
}));

import { CharacterCatalog } from '@/components/characters/character-catalog';
import { ChatMessages } from '@/components/chat/chat-messages';
import { ChatSkeleton } from '@/components/chat/chat-skeleton';
import { SavedChatsSkeleton } from '@/components/chat/saved-chats-skeleton';
import { EditorSkeleton } from '@/components/ui/editor-skeleton';
import { AvatarUploader } from '@/components/profile/avatar-uploader';
import ProfilePage from '@/app/profile/page';

const SAMPLE_CHARACTER: Character = {
  id: 'char_1',
  name: 'Kana Arima',
  tagline: 'Actress',
  greeting: 'Hello!',
  avatar: '/assets/avatars/kana-arima.png',
  categories: ['Anime'],
  personality: 'Driven perfectionist',
  creator: 'creator',
  interactions: 10,
  likes: 5,
  createdAt: new Date().toISOString(),
};

describe('UI and security component regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.searchParamsGet.mockReturnValue(null);
    mocks.getCharacters.mockResolvedValue([SAMPLE_CHARACTER]);
    mocks.useAuth.mockReturnValue({
      user: {
        id: 'u1',
        username: 'pilot',
        displayName: 'Nova Pilot',
        avatar: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
        createdAt: new Date().toISOString(),
      },
      isAuthenticated: true,
      loading: false,
      logout: vi.fn(),
      refreshUser: vi.fn(),
      updateProfile: vi.fn(),
    });
  });

  it('CharacterCatalog renders loading skeletons, rail-next control, and omits removed playback/atmosphere toggles', async () => {
    const { container } = render(<CharacterCatalog />);

    // Initially loading: aria-busy="true" and orbit-skeleton placeholders
    const grid = container.querySelector('#discover-grid');
    expect(grid).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelectorAll('.orbit-skeleton').length).toBeGreaterThan(0);
    expect(container.querySelector('[data-rail-next]')).toBeInTheDocument();

    // Removed scene playback & atmosphere toggles must not exist in DOM
    expect(container.querySelector('[data-scene-playback-toggle]')).not.toBeInTheDocument();
    expect(container.querySelector('[data-atmosphere-toggle]')).not.toBeInTheDocument();

    // After fetch resolves, character card renders and aria-busy becomes false
    expect(await screen.findByText('Kana Arima')).toBeInTheDocument();
    expect(grid).toHaveAttribute('aria-busy', 'false');
  });

  it('ChatMessages windows long histories to 28 turns initially and loads older turns on demand', async () => {
    const user = userEvent.setup();
    const messages: ChatMessage[] = Array.from({ length: 35 }, (_, idx) => ({
      id: `msg_${idx + 1}`,
      role: idx % 2 === 0 ? 'user' : 'model',
      content: `Turn number ${idx + 1}`,
      selectedVariantIndex: 0,
      variants: [{ id: `v_${idx + 1}`, text: `Turn number ${idx + 1}`, createdAt: new Date().toISOString() }],
      isPinned: false,
      rating: 0,
      createdAt: new Date().toISOString(),
    }));

    render(
      <ChatMessages
        character={SAMPLE_CHARACTER}
        messages={messages}
        isStreaming={false}
        streamingBuffer=""
        onSelectVariant={vi.fn()}
        onRegenerate={vi.fn()}
        onPinMessage={vi.fn()}
        onEditMessage={vi.fn()}
        onRewindMessage={vi.fn()}
        onSpeakText={vi.fn()}
      />
    );

    // Latest turn is visible, oldest turn is windowed behind "load older" button
    expect(screen.getByText('Turn number 35')).toBeInTheDocument();
    expect(screen.queryByText('Turn number 1')).not.toBeInTheDocument();

    const loadOlderBtn = screen.getByRole('button', { name: /earlier messages/i });
    await user.click(loadOlderBtn);

    expect(screen.getByText('Turn number 1')).toBeInTheDocument();
  });

  it('renders accessible loading skeletons for Chat, Saved Chats, and Editors', () => {
    const { container: chatContainer } = render(<ChatSkeleton />);
    expect(chatContainer.querySelector('.atlas-chat-loading')).toBeInTheDocument();
    expect(chatContainer.querySelector('.atlas-chat-load-header')).toBeInTheDocument();
    expect(chatContainer.querySelector('.atlas-chat-load-composer')).toBeInTheDocument();

    const { container: savedContainer } = render(<SavedChatsSkeleton />);
    expect(savedContainer.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    expect(savedContainer.querySelector('.atlas-saved-placeholder')).toBeInTheDocument();

    const { container: editorContainer } = render(<EditorSkeleton label="Loading studio" />);
    expect(editorContainer.querySelector('.atlas-editor-placeholder')).toBeInTheDocument();
    expect(editorContainer.querySelector('.atlas-columns')).toBeInTheDocument();
  });

  it('ProfilePage refuses unsafe SVG data URIs in avatar rendering', () => {
    const { container } = render(<ProfilePage />);
    // SVG data URI must NOT be rendered as an <img> src
    const imgs = Array.from(container.querySelectorAll('img'));
    expect(imgs.some((img) => img.getAttribute('src')?.startsWith('data:image/svg'))).toBe(false);
  });

  it('AvatarUploader exports a 400x400 JPEG at 0.92 quality, uploads via api.uploadAvatar, and emits onAvatarChange', async () => {
    const onAvatarChange = vi.fn();
    mocks.uploadAvatar.mockResolvedValueOnce({ url: '/assets/avatars/avatar_cropped.jpg', size: 1024 });

    // Mock Image so onload fires immediately in jsdom
    class MockImage {
      crossOrigin = '';
      width = 800;
      height = 600;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', MockImage);

    // Mock 2d canvas context and toDataURL
    const toDataURLSpy = vi.fn(() => 'data:image/jpeg;base64,/9j/4AAQSkZJRg==');
    const mockCtx = {
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
    };
    const origCreateElement = document.createElement.bind(document);
    let createdOffscreen: HTMLCanvasElement | null = null;
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === 'canvas') {
        const canvas = el as HTMLCanvasElement;
        canvas.getContext = vi.fn(() => mockCtx) as unknown as HTMLCanvasElement['getContext'];
        canvas.toDataURL = toDataURLSpy;
        createdOffscreen = canvas;
      }
      return el;
    });

    render(
      <AvatarUploader
        currentAvatar="/assets/avatars/initial.jpg"
        onAvatarChange={onAvatarChange}
      />
    );

    // Open cropper modal
    fireEvent.click(screen.getByRole('button', { name: /Upload & Crop Portrait/i }));

    // Wait for Save & Crop Avatar button to be enabled once MockImage loads
    const saveBtn = await screen.findByRole('button', { name: /Save & Crop Avatar/i });
    await waitFor(() => {
      expect(saveBtn).not.toBeDisabled();
    });

    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(toDataURLSpy).toHaveBeenCalledWith('image/jpeg', 0.92);
      expect(createdOffscreen?.width).toBe(400);
      expect(createdOffscreen?.height).toBe(400);
      expect(mocks.uploadAvatar).toHaveBeenCalledWith('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
      expect(onAvatarChange).toHaveBeenCalledWith('/assets/avatars/avatar_cropped.jpg');
    });
  });
});
