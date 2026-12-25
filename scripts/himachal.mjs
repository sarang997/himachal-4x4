// Serves the journey through Himachal while it is still being built, apart from the finished game.
process.env.BUILD_DIR = 'dist-himachal';
process.env.PORT ??= '4175';
await import('./preview.mjs');
