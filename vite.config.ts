import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import pkg from './package.json' with { type: 'json' };

/** The commit the app is built from, so that two builds of the same version can be told apart. */
function commit(): string {
  const fromAction = process.env.GITHUB_SHA;
  if (fromAction) return fromAction.slice(0, 7);
  try {
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
}

/**
 * The published page loads nothing from elsewhere and may call only the data
 * store's provider and the Lichess tablebase. The policy is added to the built
 * page only: the development server needs inline scripts and a socket of its own.
 */
function contentPolicy(): Plugin {
  const policy = [
    "default-src 'self'",
    // The engine is WebAssembly, which a page may compile only when its policy says so.
    "script-src 'self' 'wasm-unsafe-eval'",
    "connect-src 'self' https://api.github.com https://tablebase.lichess.ovh",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'content-policy',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
  };
}

/**
 * The engine's files are taken from the stockfish package and served from
 * engine/, next to the app: the small single-threaded build, which needs no
 * special headers. The copy is made when the app is served or built and is
 * not kept in git.
 */
function engineFiles(): Plugin {
  const files = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm'];
  const copy = () => {
    const from = join(import.meta.dirname, 'node_modules/stockfish/bin');
    const to = join(import.meta.dirname, 'public/engine');
    mkdirSync(to, { recursive: true });
    for (const file of files) {
      const source = join(from, file);
      const target = join(to, file);
      if (!existsSync(target) || statSync(target).size !== statSync(source).size) copyFileSync(source, target);
    }
  };
  // Done while the config is read: the development server lists the public files once, when it starts.
  return {
    name: 'engine-files',
    config() {
      copy();
    },
  };
}

const build = commit();

export default defineConfig({
  // Relative paths, so that the built app works at any address GitHub Pages serves it from.
  base: './',
  plugins: [
    react(),
    contentPolicy(),
    engineFiles(),
    VitePWA({
      // A new version is taken up only when the app says so: never in the middle of a session.
      registerType: 'prompt',
      injectRegister: false,
      // The icons are found by the patterns below; naming them twice would list them twice.
      includeManifestIcons: false,
      manifest: {
        name: 'Chess Training',
        short_name: 'Training',
        description: 'Runs a daily chess training routine: drills, a record of every attempt, spaced reviews and progress.',
        display: 'standalone',
        start_url: './',
        scope: './',
        theme_color: '#262522',
        background_color: '#302e2b',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Everything the app is made of is kept on the device, so that it starts and trains without a connection.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,wasm}'],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  define: {
    __APP_VERSION__: JSON.stringify(build ? `${pkg.version}+${build}` : pkg.version),
  },
  test: {
    include: ['src/**/*.test.ts'],
  },
});
