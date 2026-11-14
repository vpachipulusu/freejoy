import { afterEach, vi } from 'vitest';

// DOM helpers (jest-dom matchers, React Testing Library cleanup) are loaded only where a DOM exists. A test file
// marked `// @vitest-environment node` skips them: importing React Testing Library costs every file about
// 0.1 s, and a node file never renders (FREEJ-69).
if (typeof document !== 'undefined') {
  await import('@testing-library/jest-dom/vitest');
  const { cleanup } = await import('@testing-library/react');
  // Cleanup after each test
  afterEach(() => {
    cleanup();
  });
}

// server-only throws outside a Server Component; unit tests import its guarded modules directly.
vi.mock('server-only', () => ({}));

// Mock Next.js navigation
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
  }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  redirect: vi.fn(),
}));

// Mock Firebase
vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(),
  getApps: vi.fn(() => []),
  getApp: vi.fn(),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChanged: vi.fn(),
  GoogleAuthProvider: vi.fn(),
  GithubAuthProvider: vi.fn(),
  signInWithPopup: vi.fn(),
}));
